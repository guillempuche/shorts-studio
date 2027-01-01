// Records a batch from the review page, once the user confirmed it (signature.ts). Every
// item runs the same operation its terminal command runs, with a page decider that stands in for
// the terminal and records where the decision came from. Holding every post the batch touches,
// it first checks each item against what the page showed and against the item's own checks; only
// when all pass does anything run, edits first, so a batch is recorded whole or not at all.

import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fail, readText, type ShortsError, writeFileAtomic } from "@shorts-studio/kernel";
import type { Context, UserDecision } from "@shorts-studio/manifest";
import {
	attemptsOf,
	type HistoryLine,
	isScriptApproved,
	mintPageDecider,
	type PageEdit,
	type PageEditKind,
	POST_LOCK_FILES,
	type Post,
	postDir,
	readHistory,
	readPost,
	readPosts,
	refuseArchived,
	syncOutbox,
	updatePost,
	withPostFileLock,
} from "@shorts-studio/manifest";
import {
	type Batch,
	type BatchItem,
	inApplyOrder,
	type Receipt,
	type Recorded,
	type Unsigned,
} from "@shorts-studio/review-contract";
import { Effect } from "effect";
import {
	attemptPick,
	attemptReject,
	checkImagePick,
	pickMovesBeat,
} from "../operations/attempt.ts";
import { beatSet } from "../operations/beat.ts";
import { captionFix, checkCaptionEdit } from "../operations/caption.ts";
import { carouselReview, checkCarouselReview } from "../operations/carousel-review.ts";
import { postReview } from "../operations/post-review.ts";
import {
	checkScriptEdit,
	scriptApprove,
	scriptApprovedNow,
	scriptSet,
	scriptVersionOf,
} from "../operations/script.ts";
import { checkLookPick, worldPick } from "../operations/world-offer.ts";
import { contextForPage } from "../post-brand.ts";
import { appendEvent } from "./events.ts";
import { beatImageVersionOf, lookVersionOf, scriptToShow } from "./inbox.ts";
import { namesOf, promptWords } from "./prompt-words.ts";
import {
	COMPUTER,
	confirmOnComputer,
	isVerified,
	type Nonces,
	type SignedBatch,
} from "./signature.ts";

/** What a batch recorded: the page's receipt, and where to find it afterwards. */
export interface Applied extends Receipt {
	readonly batch: string;
	/** The submission's number in `review/events.jsonl`. */
	readonly seq: number;
}

const RUN = { dryRun: false, confirmed: true } as const;

/** What the page changes that isn't one of the user's decisions. */
type EditCommand = "script set" | "beat set" | "caption fix";

/** The terminal command each decision kind stands in for: what its decider is minted for. */
const COMMAND_OF = {
	"approve-script": "script approve",
	"review-draft": "post review",
	"review-carousel": "carousel review",
	"judge-attempt": "attempt pick",
	"look-pick": "world pick",
	"edit-script": "script set",
	"edit-hook": "script set",
	"edit-prompt": "beat set",
	"edit-caption": "caption fix",
} as const satisfies Readonly<Record<BatchItem["kind"], UserDecision | EditCommand>>;

const commandOf = (item: BatchItem): string =>
	item.kind === "judge-attempt" && item.verdict === "reject"
		? "attempt reject"
		: COMMAND_OF[item.kind];

const usage = (message: string) =>
	fail(
		"usage",
		`Nothing was recorded: ${message}`,
		"Change your choices on the page, then confirm again.",
	);

/** Refuses a batch that asks for two things at once: two verdicts on an attempt, two reviews of one draft. */
const refuseContradictions = (items: ReadonlyArray<BatchItem>) =>
	Effect.gen(function* () {
		const seen = new Set<string>();
		for (const item of items) {
			const keys =
				item.kind === "judge-attempt"
					? [`attempt ${item.post} ${item.attempt}`]
					: item.kind === "review-carousel"
						? [`carousel ${item.post} ${item.platform}`]
						: item.kind === "approve-script" || item.kind === "review-draft"
							? [`${item.kind} ${item.post}`]
							: item.kind === "look-pick"
								? [`look ${item.post}`]
								: [];
			for (const key of keys) {
				if (seen.has(key))
					return yield* usage(`it decides ${key.split(" ")[0]} on ${item.post} twice.`);
				seen.add(key);
			}
		}
		// The approval would record the picked world's pictures, which the script it shows never
		// listed: the look is picked first, then the script approved as it then reads.
		const both = items.find(
			(item) =>
				item.kind === "look-pick" &&
				items.some((other) => other.kind === "approve-script" && other.post === item.post),
		);
		if (both !== undefined) {
			return yield* usage(
				`it picks ${both.post}'s look and approves its script at once: confirm the look first, then approve the script as it reads with it.`,
			);
		}
	});

/** What the page showed for `item` against what the post holds now: undefined when they match. */
const changedSince = (
	item: BatchItem,
	post: Post,
	history: ReadonlyArray<ReturnType<typeof attemptsOf>[number]>,
	scriptVersion: string,
	lookVersion: string,
): string | undefined => {
	switch (item.kind) {
		case "approve-script":
		case "edit-script":
		case "edit-hook":
		case "edit-prompt":
			return post.script === undefined
				? "it has no script"
				: item.version === scriptVersion
					? undefined
					: "its script, prompts, audio, pictures or voices changed";
		case "review-draft":
		case "edit-caption":
			return item.version === post.draft?.hash ? undefined : "its draft was rendered again";
		case "review-carousel":
			return item.version === post.carousel?.[item.platform]?.render?.id
				? undefined
				: `its ${item.platform} slides were rendered again`;
		case "look-pick":
			return post.lookPicked !== undefined
				? "a look was picked already"
				: item.version === lookVersion
					? undefined
					: "the looks offered for its opening changed";
		case "judge-attempt": {
			const attempt = history.find((a) => a.id === item.attempt);
			// The page offers images only. Picking a clip could wait long for a render, inside the part
			// of a batch that a stop can't interrupt.
			if (attempt?.job !== "image") return `it has no image attempt ${item.attempt}`;
			const beat = post.beats?.items.find((b) => b.index === attempt.beat);
			return item.version === beatImageVersionOf(beat)
				? undefined
				: `beat ${attempt.beat}'s image changed`;
		}
	}
};

/** A beat shows one picked attempt: two picks on one beat in a batch is a choice to make again. */
const refuseTwoPicks = (
	name: string,
	items: ReadonlyArray<BatchItem>,
	history: ReadonlyArray<ReturnType<typeof attemptsOf>[number]>,
) => {
	const picked = items.flatMap((item) =>
		item.kind === "judge-attempt" && item.verdict === "pick"
			? [history.find((a) => a.id === item.attempt)?.beat]
			: [],
	);
	const twice = picked.find((beat, i) => beat !== undefined && picked.indexOf(beat) !== i);
	return twice === undefined
		? Effect.void
		: usage(`it picks two attempts for beat ${twice} of ${name}.`);
};

/** A look picked for the opening sets its image: another pick on the opening in the same batch is a choice to make again. */
const refusePickBesideLook = (
	name: string,
	items: ReadonlyArray<BatchItem>,
	history: ReadonlyArray<ReturnType<typeof attemptsOf>[number]>,
) =>
	items.some((item) => item.kind === "look-pick") &&
	items.some(
		(item) =>
			item.kind === "judge-attempt" &&
			item.verdict === "pick" &&
			history.find((a) => a.id === item.attempt)?.beat === 0,
	)
		? usage(`it picks the look of ${name} and another image for its opening at once.`)
		: Effect.void;

/**
 * The files a batch's commands can write in a post's folder, as they are before it runs: the
 * page restores them if any item fails, so a batch is recorded whole or not at all.
 */
const POST_FILES = ["post.json", "history.jsonl", "script.md"] as const;

const snapshotOf = (ctx: Context, slugs: ReadonlyArray<string>) =>
	Effect.sync(() =>
		slugs.flatMap((slug) =>
			POST_FILES.map((name) => {
				const file = join(postDir(ctx, slug), name);
				return { file, bytes: existsSync(file) ? readFileSync(file) : undefined };
			}),
		),
	);

const restore = (
	snapshot: ReadonlyArray<{ readonly file: string; readonly bytes: Buffer | undefined }>,
) =>
	Effect.forEach(
		snapshot,
		({ file, bytes }) =>
			bytes === undefined
				? Effect.sync(() => rmSync(file, { force: true }))
				: writeFileAtomic(file, bytes),
		{ discard: true },
	).pipe(Effect.ignore);

/** `post` with the prompts `items` give its beats: how the batch's decisions, which run last, find it. */
const withPromptEdits = (post: Post, items: ReadonlyArray<BatchItem>): Post => {
	const prompts = new Map(
		items.flatMap((item) =>
			item.kind === "edit-prompt" ? [[item.beat, item.prompt.trim()] as const] : [],
		),
	);
	if (post.beats === undefined || prompts.size === 0) return post;
	const beats = post.beats.items.map((beat) => {
		const prompt = prompts.get(beat.index);
		return prompt === undefined ? beat : { ...beat, prompt };
	});
	return { ...post, beats: { ...post.beats, items: beats } };
};

/**
 * A picked image made in another world moves its beat there, which the script on the page didn't
 * show: approved before it, the script would need approving once more; after it, the user would
 * approve what they never read.
 */
const refuseMoveBesideApproval = (
	post: Post,
	name: string,
	items: ReadonlyArray<BatchItem>,
	history: ReadonlyArray<ReturnType<typeof attemptsOf>[number]>,
) => {
	const moved = items.flatMap((item) => {
		if (item.kind !== "judge-attempt" || item.verdict !== "pick") return [];
		const attempt = history.find((a) => a.id === item.attempt);
		return attempt !== undefined && pickMovesBeat(post, attempt) ? [attempt.beat] : [];
	});
	return moved.length > 0 && items.some((item) => item.kind === "approve-script")
		? usage(
				`the image you picked for beat ${moved[0]} of ${name} was made in another world, and picking it moves the beat there. Confirm the image first, then approve the script as it reads with it.`,
			)
		: Effect.void;
};

/** A post as one batch finds it. */
interface Checked {
	readonly post: Post;
	/** With the batch's prompts: how its decisions find it. */
	readonly edited: Post;
	/** `edited` with its script approved, when the batch approves it. */
	readonly approved: Post | undefined;
	/** The batch saves the script's text again, as the page shows it. */
	readonly savesScript: boolean;
	readonly name: string;
}

/**
 * `edited` with its script as the batch's approval will record it, undefined when the batch has none.
 * One that can't be recorded is refused by its own check.
 */
const withApproval = (ctx: Context, edited: Post, items: ReadonlyArray<BatchItem>) => {
	const { script } = edited;
	return script === undefined || !items.some((item) => item.kind === "approve-script")
		? Effect.undefined
		: scriptApprovedNow(ctx, edited, script).pipe(
				Effect.map((approved): Post | undefined => ({ ...edited, script: approved })),
				Effect.orElseSucceed(() => undefined),
			);
};

/** What the command behind `item` would refuse: about `post` for an edit, `edited` for a pick. */
const checkCommand = (
	ctx: Context,
	item: BatchItem,
	{ post, edited, approved, savesScript, name }: Checked,
	lines: ReadonlyArray<HistoryLine>,
	byComputer: boolean,
) => {
	const known = new Set((post.beats?.items ?? []).map((b) => b.index));
	const beatThere = (beat: number) =>
		known.has(beat) ? Effect.void : usage(`${name} has no beat ${beat}.`);
	switch (item.kind) {
		case "approve-script":
			// Its characters' and worlds' pictures must be there to approve, and its text the one shown.
			return post.script === undefined
				? Effect.void
				: Effect.andThen(
						scriptApprovedNow(ctx, post, post.script),
						savesScript
							? Effect.void
							: Effect.flatMap(scriptToShow(ctx, post, post.script), ({ problem }) =>
									problem === undefined ? Effect.void : usage(`in ${name}, ${problem}`),
								),
					);
		case "edit-script":
			return checkScriptEdit({ text: item.text });
		case "edit-hook":
			return checkScriptEdit({ hook: item.hook });
		case "edit-prompt":
			// An edited prompt counts as approved only with a passkey's signature over its words. The
			// Mac's prompt can't show them, so there it would take the script's approval back unsaid.
			if (byComputer && isScriptApproved(post))
				return usage(
					`the script of ${name} is approved already, so its image prompts can't be changed here.`,
				);
			return item.prompt.trim() === ""
				? usage(`the prompt for beat ${item.beat} of ${name} is empty.`)
				: beatThere(item.beat);
		case "edit-caption":
			return checkCaptionEdit(ctx, post, item);
		case "review-draft":
			return Effect.forEach(item.beatNotes ?? [], ({ beat }) => beatThere(beat), { discard: true });
		case "review-carousel":
			return checkCarouselReview(ctx, post, {
				platform: item.platform,
				render: item.version,
				slides: (item.slideNotes ?? []).map(({ slide }) => slide),
			});
		case "judge-attempt":
			if (item.verdict !== "pick") return Effect.void;
			return Effect.andThen(
				checkImagePick(ctx, edited, item.attempt, lines),
				// Approving takes in the pictures there are now, which can put the picked image out of date.
				approved === undefined
					? Effect.void
					: checkImagePick(ctx, approved, item.attempt, lines).pipe(
							Effect.mapError(() =>
								usage(
									`an image you picked for ${name} was made with other pictures than the ones you'd approve with its script, so it would be made again, at a new cost. Do one of the two: pick the image, or approve the script.`,
								),
							),
						),
			);
		case "look-pick":
			return checkLookPick(ctx, edited, lines, item.world);
	}
};

/**
 * Each item checked before anything runs: first against what the page showed, naming every change
 * found, then against what its command refuses. `locked` when the batch's locks are held; without
 * them it's a first look, taken again under them. Gives each post's own context, its brand's, to
 * record with: what was checked is then what's recorded.
 */
const checkAll = (
	ctx: Context,
	items: ReadonlyArray<BatchItem>,
	slugs: ReadonlyArray<string>,
	{ locked, byComputer }: { readonly locked: boolean; readonly byComputer: boolean },
) =>
	Effect.gen(function* () {
		const changes: Array<string> = [];
		const checks: Array<ReturnType<typeof checkCommand>> = [];
		const contexts = new Map<string, Context>();
		const posts = yield* Effect.forEach(slugs, (slug) => readPost(ctx, slug));
		const names = namesOf(posts.map(({ slug, brief }) => ({ slug, title: brief?.title })));
		for (const post of posts) {
			const { slug } = post;
			const name = names.get(slug) ?? slug;
			yield* refuseArchived(post, "the review page");
			// Recording isn't only showing: a brand that's gone refuses the batch.
			const postCtx = yield* contextForPage(ctx, post.brand, false);
			contexts.set(slug, postCtx);
			const lines = yield* readHistory(ctx, slug, { locked });
			const history = attemptsOf(lines);
			const lookVersion = lookVersionOf(post, lines);
			const scriptVersion = yield* scriptVersionOf(postCtx, post);
			const mine = items.filter((it) => it.post === slug);
			const edited = withPromptEdits(post, mine);
			const checked: Checked = {
				post,
				edited,
				approved: yield* withApproval(postCtx, edited, mine),
				savesScript: mine.some(({ kind }) => kind === "edit-script" || kind === "edit-hook"),
				name,
			};
			yield* refuseTwoPicks(name, mine, history);
			yield* refusePickBesideLook(name, mine, history);
			yield* refuseMoveBesideApproval(post, name, mine, history);
			for (const item of mine) {
				const changed = changedSince(item, post, history, scriptVersion, lookVersion);
				if (changed !== undefined) changes.push(`${name}: ${changed}`);
				checks.push(checkCommand(postCtx, item, checked, lines, byComputer));
			}
		}
		if (changes.length > 0) {
			return yield* fail(
				"stale",
				`Nothing was recorded: ${changes.join("; ")} since the page showed it. The page shows the new version: look at it, choose again, then confirm.`,
				"Look at the new version on the page, choose again, then confirm.",
			);
		}
		yield* Effect.all(checks, { discard: true });
		return contexts;
	});

/** Runs `use` holding each post's images lock, then its post lock, in slug order: as `attempt pick` takes them. */
const holdingPosts = <A, E, R>(
	ctx: Context,
	slugs: ReadonlyArray<string>,
	use: (held: Context) => Effect.Effect<A, E, R>,
): Effect.Effect<A, E | ShortsError, R> => {
	const files = slugs.flatMap((slug) => POST_LOCK_FILES.map((name) => ({ slug, name })));
	const held: Context = {
		...ctx,
		heldLocks: new Set(files.map(({ slug, name }) => join(postDir(ctx, slug), name))),
	};
	return files.reduceRight<Effect.Effect<A, E | ShortsError, R>>(
		(inner, { slug, name }) => withPostFileLock(ctx, slug, name, "review page", inner),
		Effect.suspend(() => use(held)),
	);
};

/** Notes a page edit in the post, so `post show` and the history of decisions can say where it came from. */
const notePageEdit = (
	ctx: Context,
	signed: SignedBatch,
	slug: string,
	what: PageEditKind,
	beat?: number,
) =>
	updatePost(ctx, slug, "review page", (post) => {
		const edit: PageEdit = {
			at: ctx.now().toISOString(),
			what,
			...(beat === undefined ? {} : { beat }),
			passkey: signed.passkey,
			batch: signed.id,
		};
		return Effect.succeed({ ...post, pageEdits: [...(post.pageEdits ?? []), edit] });
	});

/**
 * A prompt edited on the page and signed with a passkey stays approved: the approval records the
 * user's own words.
 */
const keepPromptApproved = (ctx: Context, slug: string, beat: number, prompt: string) =>
	updatePost(ctx, slug, "review page", (post) => {
		const approved = post.script?.approvedPrompts;
		const at = (post.beats?.items ?? []).findIndex((b) => b.index === beat);
		if (post.script === undefined || approved === undefined || at < 0) return Effect.succeed(post);
		return Effect.succeed({
			...post,
			script: { ...post.script, approvedPrompts: approved.map((p, i) => (i === at ? prompt : p)) },
		});
	});

/**
 * Runs one item as its terminal command would, in its post's own context (`ctx`) and with a decider
 * for it alone; what it recorded.
 */
const applyItem = (ctx: Context, signed: SignedBatch, item: BatchItem) =>
	Effect.gen(function* () {
		const signedNotes = new Set(
			item.kind === "review-draft" || item.kind === "review-carousel" ? item.notes : [],
		);
		const decided: Context = {
			...ctx,
			decider: mintPageDecider({
				passkey: signed.passkey,
				batch: signed.id,
				command: commandOf(item),
				post: item.post,
				notes: signedNotes,
			}),
		};
		const post = item.post;
		// The commands take numbered notes as one `<n>:<note>;…` flag (batch.ts forbids ";" in a note).
		const joined = <N>(numbered: ReadonlyArray<N> | undefined, line: (note: N) => string) =>
			numbered === undefined || numbered.length === 0 ? undefined : numbered.map(line).join(";");

		switch (item.kind) {
			case "approve-script":
				yield* scriptApprove.run({ post }, decided, RUN);
				return "script approved";
			case "review-draft":
				yield* postReview.run(
					{
						post,
						decision: item.decision,
						note: item.note,
						beatNotes: joined(item.beatNotes, (n) => `${n.beat}:${n.note}`),
						animate: undefined,
						noteAt: undefined,
					},
					decided,
					RUN,
				);
				return `draft: ${item.decision}`;
			case "review-carousel":
				yield* carouselReview.run(
					{
						post,
						platform: item.platform,
						render: item.version,
						decision: item.decision,
						note: item.note,
						slideNotes: joined(item.slideNotes, (n) => `${n.slide}:${n.note}`),
					},
					decided,
					RUN,
				);
				return `${item.platform} carousel: ${item.decision}`;
			case "judge-attempt":
				if (item.verdict === "pick") {
					yield* attemptPick.run({ post, attempt: item.attempt }, decided, RUN);
					return `attempt ${item.attempt} picked`;
				}
				yield* attemptReject.run(
					{ post, attempt: item.attempt, reason: item.reason },
					decided,
					RUN,
				);
				return `attempt ${item.attempt} rejected`;
			case "look-pick":
				yield* worldPick.run({ post, name: item.world }, decided, RUN);
				return `the look of ${item.world} picked`;
			case "edit-script":
				yield* scriptSet.run(
					{ post, text: item.text, file: undefined, hook: undefined },
					decided,
					RUN,
				);
				yield* notePageEdit(ctx, signed, post, "script");
				return "script edited";
			case "edit-hook": {
				// `script set` takes the hook with the script, so the script goes in as it is.
				const text = yield* readText(
					join(postDir(ctx, post), "script.md"),
					"Save the script again with script set.",
				);
				yield* scriptSet.run({ post, text, file: undefined, hook: item.hook }, decided, RUN);
				yield* notePageEdit(ctx, signed, post, "hook");
				return "hook edited";
			}
			case "edit-prompt":
				yield* beatSet.run(
					{
						post,
						beat: item.beat,
						prompt: item.prompt,
						beats: undefined,
						moment: undefined,
						motion: undefined,
						characters: undefined,
						world: undefined,
						continues: undefined,
						from: undefined,
					},
					decided,
					RUN,
				);
				if (signed.passkey !== COMPUTER)
					yield* keepPromptApproved(ctx, post, item.beat, item.prompt);
				yield* notePageEdit(ctx, signed, post, "prompt", item.beat);
				return `beat ${item.beat}'s prompt edited`;
			case "edit-caption":
				yield* captionFix.run(
					{ post, word: item.word, text: item.text, drop: item.drop === true },
					decided,
					RUN,
				);
				yield* notePageEdit(ctx, signed, post, "captions");
				return `caption word ${item.word} edited`;
		}
	});

/** The posts `items` touch, unless one isn't on the page or two items contradict each other. */
const postsOf = (items: ReadonlyArray<BatchItem>, served: ReadonlyArray<string>) =>
	Effect.gen(function* () {
		// Sorted, so every batch takes the posts' locks in the same order.
		const slugs = [...new Set(items.map((item) => item.post))].sort();
		const notServed = slugs.filter((slug) => !served.includes(slug));
		if (notServed.length > 0)
			return yield* usage(`${notServed.join(", ")} isn't on this review page.`);
		yield* refuseContradictions(items);
		return slugs;
	});

/** Everything that can be checked about `batch` before the Mac asks, and the words it asks with. */
const wordsFor = (ctx: Context, batch: Batch, served: ReadonlyArray<string>) =>
	Effect.gen(function* () {
		const slugs = yield* postsOf(batch.items, served);
		yield* checkAll(ctx, batch.items, slugs, { locked: false, byComputer: true });
		// Every post there is, on this page or not, so a name two of them share is told apart. One that
		// can't be read isn't in the batch, which was just read whole.
		const { posts } = yield* readPosts(ctx);
		return promptWords(
			batch.items,
			posts.map(({ slug, post }) => ({
				slug,
				title: post.brief?.title,
				approved: isScriptApproved(post),
			})),
		);
	});

/**
 * Asks the Mac's owner about the batch `request` carries, then records it. A closed tab or a
 * stopping server closes the prompt and records nothing; once the owner said yes, both wait.
 */
export const recordOnComputer = (
	ctx: Context,
	nonces: Nonces,
	request: Unsigned,
	served: ReadonlyArray<string>,
) =>
	confirmOnComputer(ctx, nonces, request, (batch) => wordsFor(ctx, batch, served)).pipe(
		Effect.flatMap((signed) => applyBatch(ctx, signed, served)),
		Effect.uninterruptible,
	);

/**
 * Records `signed`, a batch the user confirmed, with its line in `review/events.jsonl`
 * for `review wait`: whole, or nothing when any item changed since the page showed it or fails its
 * own checks. Outboxes are brought in step once the posts are let go.
 */
export const applyBatch = Effect.fn("review.applyBatch")(function* (
	ctx: Context,
	signed: SignedBatch,
	served: ReadonlyArray<string>,
) {
	if (!isVerified(signed)) {
		return yield* fail(
			"needs-approval",
			"Nothing was recorded: the batch wasn't confirmed.",
			"Confirm it on the review page.",
		);
	}

	const items = signed.batch.items;
	const slugs = yield* postsOf(items, served);

	const { recorded, event } = yield* holdingPosts(ctx, slugs, (held) =>
		Effect.gen(function* () {
			const contexts = yield* checkAll(held, items, slugs, {
				locked: true,
				byComputer: signed.passkey === COMPUTER,
			});
			// From the first write to the event, a stopping program or a closed tab waits: the batch is
			// recorded whole. An item can still fail its own command's checks once others ran, and so can
			// the event: then everything is put back.
			return yield* Effect.uninterruptible(
				Effect.gen(function* () {
					const before = yield* snapshotOf(held, slugs);
					return yield* Effect.gen(function* () {
						const done: Array<Recorded> = [];
						for (const item of inApplyOrder(items)) {
							const postCtx = contexts.get(item.post);
							// `slugs` comes from the items, so every post has a context. Falling back to the page's
							// would record another brand's voices.
							if (postCtx === undefined) return yield* Effect.die(`${item.post} wasn't checked`);
							done.push({ post: item.post, what: yield* applyItem(postCtx, signed, item) });
						}
						const written = yield* appendEvent(ctx, {
							batch: signed.id,
							passkey: signed.passkey,
							posts: slugs,
						});
						return { recorded: done, event: written };
					}).pipe(Effect.onError(() => restore(before)));
				}),
			);
		}),
	);

	for (const slug of slugs) yield* syncOutbox(ctx, slug, "review page");
	return { batch: signed.id, recorded, seq: event.seq } satisfies Applied;
});
