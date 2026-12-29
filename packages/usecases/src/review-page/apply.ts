// Records a batch from the review page, once its signature was verified (signature.ts). Every
// item runs the same operation its terminal command runs, with a page decider that stands in for
// the terminal and records where the decision came from. Holding every post the batch touches,
// it first checks each item against what the page showed and against the item's own checks; only
// when all pass does anything run, edits first, so a batch is recorded whole or not at all.

import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { attemptsOf } from "@shorts-studio/domain/attempts";
import type { PageEdit, PageEditKind, Post } from "@shorts-studio/domain/post";
import { fail, readText, type ShortsError, writeFileAtomic } from "@shorts-studio/kernel";
import { Effect } from "effect";
import type { Context } from "../context.ts";
import { readHistory } from "../history.ts";
import { syncOutbox } from "../manifest/outbox-sync.ts";
import { attemptPick, attemptReject } from "../operations/attempt.ts";
import { beatSet } from "../operations/beat.ts";
import { captionFix } from "../operations/caption.ts";
import { carouselReview } from "../operations/carousel-review.ts";
import { postReview } from "../operations/post-review.ts";
import { scriptApprove, scriptSet } from "../operations/script.ts";
import { worldPick } from "../operations/world-offer.ts";
import {
	POST_LOCK_FILES,
	postDir,
	readPost,
	refuseArchived,
	updatePost,
	withPostFileLock,
} from "../post-store.ts";
import { type BatchItem, inApplyOrder } from "./batch.ts";
import { mintPageDecider } from "./decider.ts";
import { appendEvent } from "./events.ts";
import { beatImageVersionOf, lookVersionOf, scriptVersionOf } from "./inbox.ts";
import { isVerified, type SignedBatch } from "./signature.ts";

/** One item as recorded, for the receipt the page shows. */
export interface Recorded {
	readonly post: string;
	readonly what: string;
}

export interface Applied {
	readonly batch: string;
	readonly recorded: ReadonlyArray<Recorded>;
	/** The submission's number in `review/events.jsonl`. */
	readonly seq: number;
}

const RUN = { dryRun: false, confirmed: true } as const;

/** The terminal command each decision kind stands in for: what its decider is minted for. */
const COMMAND_OF: Readonly<Record<BatchItem["kind"], string>> = {
	"approve-script": "script approve",
	"review-draft": "post review",
	"review-carousel": "carousel review",
	"judge-attempt": "attempt pick",
	"look-pick": "world pick",
	"edit-script": "script set",
	"edit-hook": "script set",
	"edit-prompt": "beat set",
	"edit-caption": "caption fix",
};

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
					: "its script, prompts, pictures or voices changed";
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
	slug: string,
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
		: usage(`it picks two attempts for ${slug}'s beat ${twice}.`);
};

/** A look picked for the opening sets its image: another pick on the opening in the same batch is a choice to make again. */
const refusePickBesideLook = (
	slug: string,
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
		? usage(`it picks ${slug}'s look and another image for its opening at once.`)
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

/** Each item checked under the batch's locks, before anything runs; every change found is named. */
const checkAll = (ctx: Context, items: ReadonlyArray<BatchItem>, slugs: ReadonlyArray<string>) =>
	Effect.gen(function* () {
		const changes: Array<string> = [];
		for (const slug of slugs) {
			const post = yield* readPost(ctx, slug);
			yield* refuseArchived(post, "the review page");
			const lines = yield* readHistory(ctx, slug, { locked: true });
			const history = attemptsOf(lines);
			const lookVersion = lookVersionOf(post, lines);
			const beats = new Set((post.beats?.items ?? []).map((b) => b.index));
			const scriptVersion = yield* scriptVersionOf(ctx, post);
			const mine = items.filter((it) => it.post === slug);
			yield* refuseTwoPicks(slug, mine, history);
			yield* refusePickBesideLook(slug, mine, history);
			for (const item of mine) {
				const changed = changedSince(item, post, history, scriptVersion, lookVersion);
				if (changed !== undefined) changes.push(`${slug}: ${changed}`);
				const unknownBeats =
					item.kind === "edit-prompt"
						? [item.beat]
						: item.kind === "review-draft"
							? (item.beatNotes ?? []).map((n) => n.beat)
							: [];
				for (const beat of unknownBeats.filter((b) => !beats.has(b))) {
					return yield* usage(`${slug} has no beat ${beat}.`);
				}
			}
		}
		if (changes.length > 0) {
			return yield* fail(
				"stale",
				`Nothing was recorded: ${changes.join("; ")} since the page showed it.`,
				"The page shows the new version with your choices kept: look again, then confirm.",
			);
		}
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

/** A prompt edited on the page stays approved: the approval records the user's own words. */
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

/** Runs one item as its terminal command would, with a decider for it alone; what it recorded. */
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

/**
 * Records `signed`, a batch whose signature was verified, with its line in `review/events.jsonl`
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
			"Nothing was recorded: the batch wasn't signed.",
			"Confirm it on the review page with your passkey.",
		);
	}

	const items = signed.batch.items;
	// Sorted, so every batch takes the posts' locks in the same order.
	const slugs = [...new Set(items.map((item) => item.post))].sort();
	const notServed = slugs.filter((slug) => !served.includes(slug));
	if (notServed.length > 0)
		return yield* usage(`${notServed.join(", ")} isn't on this review page.`);
	yield* refuseContradictions(items);

	const { recorded, event } = yield* holdingPosts(ctx, slugs, (held) =>
		Effect.gen(function* () {
			yield* checkAll(held, items, slugs);
			// From the first write to the event, a stopping program or a closed tab waits: the batch is
			// recorded whole. An item can still fail its own command's checks once others ran, and so can
			// the event: then everything is put back.
			return yield* Effect.uninterruptible(
				Effect.gen(function* () {
					const before = yield* snapshotOf(held, slugs);
					return yield* Effect.gen(function* () {
						const done: Array<Recorded> = [];
						for (const item of inApplyOrder(items)) {
							done.push({ post: item.post, what: yield* applyItem(held, signed, item) });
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
