// The script: the story the user checks in the morning, before anything is spent on images.
//
// The agent writes it with `script set`. The user approves it with `script approve`, which is
// CLI-only and needs a terminal because it's the user's decision. Approval covers the script, the
// audio and every image prompt, so a change to any of them needs approving again.

import { randomUUID } from "node:crypto";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type Spoken, spokenScript, spokenSeconds, voicesOf } from "@shorts-studio/domain/spoken";
import { HOOK_LAYOUT } from "@shorts-studio/domain/story/numbers";
import {
	agentStep,
	fail,
	fileStep,
	hashOf,
	inputFile,
	type NextStep,
	RELATIVE_PATH,
	readText,
	type ShortsError,
	typed,
} from "@shorts-studio/kernel";
import type { Context, ViaRecord } from "@shorts-studio/manifest";
import {
	approvalOf,
	changedWhileAsked,
	changesSinceApproval,
	confirmByUser,
	defineOperation,
	isScriptApproved,
	namedCharacters,
	type Post,
	p,
	picturesOf,
	postDir,
	readPost,
	refuseArchived,
	requireUser,
	scriptApprovalStep,
	updatePost,
	viaOf,
	worldsInUse,
	worldsOfPost,
} from "@shorts-studio/manifest";
import { Effect, Equal, Result, Schema, Struct } from "effect";
import {
	LengthWarningsField,
	lengthWarningLines,
	lengthWarningsOf,
	shortenApprovedScript,
	shortenScript,
} from "../length-warnings.ts";
import { contextForPage } from "../post-brand.ts";
import { NextFields, nextOf, PricedNextFields, withPrice } from "./post.ts";

const SCRIPT_FILE = "script.md";

const BOTH_FORMS =
	"Pass the script inline with --text <script>, or as a Markdown file with --file <script.md>.";

const READ_FIX = "Write the script to a file first, or pass it inline with --text.";

/** The script's text, from exactly one of `text` and `file`; never empty. */
const scriptText = Effect.fn("scriptText")(function* (input: {
	readonly text: string | undefined;
	readonly file: string | undefined;
}): Effect.fn.Return<string, ShortsError> {
	const { text: given, file } = input;
	if (given !== undefined && file !== undefined) {
		return yield* fail(
			"usage",
			"--text and --file each give the script; pass only one.",
			BOTH_FORMS,
		);
	}
	let text: string;
	if (given !== undefined) text = given;
	else if (file !== undefined) text = yield* readText(yield* inputFile(file, READ_FIX), READ_FIX);
	else return yield* fail("usage", "No script given.", BOTH_FORMS);
	if (text.trim() === "") {
		return yield* fail(
			"usage",
			"The script is empty.",
			"Write the story the user approves: the hook, the beats and the call to action.",
		);
	}
	return text;
});

/** Fails when `script set` would refuse this text or hook, for a check before anything is saved. */
export const checkScriptEdit = (input: { readonly text?: string; readonly hook?: string }) =>
	Effect.gen(function* () {
		if (input.text !== undefined)
			yield* readSpoken(yield* scriptText({ text: input.text, file: undefined }));
		yield* checkHook(input.hook);
	});

/** The hook to save: undefined to keep the one there, "" to remove it, else 3 to 7 words. */
const checkHook = (hook: string | undefined): Effect.Effect<string | undefined, ShortsError> => {
	if (hook === undefined || hook.trim() === "") return Effect.succeed(hook?.trim());
	const words = hook.trim().split(/\s+/).length;
	const { minWords, maxWords } = HOOK_LAYOUT;
	return words >= minWords && words <= maxWords
		? Effect.succeed(hook.trim())
		: Effect.fail(
				fail(
					"usage",
					`The hook has ${words} word${words === 1 ? "" : "s"}; it takes ${minWords} to ${maxWords}.`,
					`Use ${minWords} to ${maxWords} words, so it reads in its first seconds; --hook "" removes it.`,
				),
			);
};

/** What the script says aloud. A tag that can't be read fails before the script is saved. */
const readSpoken = (text: string): Effect.Effect<Spoken, ShortsError> =>
	Effect.fromResult(
		Result.mapError(spokenScript(text), (why) =>
			fail(
				"usage",
				`The script can't be read aloud: ${why}`,
				"Fix that tag, then save the script again.",
			),
		),
	);

/**
 * What the script's header asks for, for next steps and `audio voice`; undefined for a script with
 * no voice-over and no music.
 */
const spokenSummary = (spoken: Spoken) => {
	if (spoken.voice === undefined && spoken.music === undefined) return undefined;
	return {
		...(spoken.voice === undefined ? {} : { voice: spoken.voice }),
		voices: [...voicesOf(spoken)],
		...(spoken.language === undefined ? {} : { language: spoken.language }),
		...(spoken.music === undefined ? {} : { music: spoken.music }),
	};
};

/**
 * A voice-over the script would read past a platform's limit, guessed from its words. The agent
 * shortens it while it waits for approval; once approved, shortening it is the user's call. A
 * script without a voice-over isn't read aloud.
 */
const scriptLengthWarnings = (post: Post, spoken: Spoken) => {
	if (spoken.voice === undefined) return {};
	const fix = isScriptApproved(post) ? shortenApprovedScript(post.slug) : shortenScript(post.slug);
	return lengthWarningsOf(post, spokenSeconds(spoken), fix, { estimated: true });
};

/**
 * Each voice the script names, as the library has it now (`provider:voiceId`), so a voice changed
 * in brand.json after approval needs approving again before it speaks.
 */
export const approvedVoicesOf = (
	ctx: Context,
	names: ReadonlyArray<string>,
): Record<string, string> =>
	Object.fromEntries(names.map((name) => [name, voiceKeyOf(ctx.brand.voices?.[name])]));

/** How a library voice is recorded in an approval; `missing` for one the library doesn't have. */
export const voiceKeyOf = (
	voice: { readonly provider: string; readonly voiceId: string } | undefined,
): string => (voice === undefined ? "missing" : `${voice.provider}:${voice.voiceId}`);

/** Whether `voice`, the library's now, isn't the one the user approved under `name` with the script. */
export const voiceChanged = (
	post: Post,
	name: string,
	voice: { readonly provider: string; readonly voiceId: string },
): boolean => post.script?.approvedVoices?.[name] !== voiceKeyOf(voice);

/**
 * Each character the beats name, with the hashes of its pictures as they are now: the pictures
 * this approval lets go out. A character with none fails: its beats would send nothing.
 */
const picturesToApprove = Effect.fn("picturesToApprove")(function* (ctx: Context, post: Post) {
	const approved: Record<string, ReadonlyArray<string>> = {};
	for (const name of namedCharacters(post)) {
		const pictures = yield* picturesOf(ctx, name);
		if (pictures.length === 0) {
			return yield* fail(
				"usage",
				`${post.slug}'s beats name ${name}, who has no reference pictures, so nothing was approved.`,
				`Add some first (character add --name ${name} --file <picture>), or take ${name} off those beats with beat set.`,
			);
		}
		approved[name] = pictures.map((picture) => picture.hash);
	}
	return approved;
});

/**
 * Each world the beats use, with the hashes of its pictures as they are now: the pictures this
 * approval lets go with its beats. A world whose file is gone or broken stops the approval.
 */
const worldPicturesToApprove = Effect.fn("worldPicturesToApprove")(function* (
	ctx: Context,
	post: Post,
) {
	const worlds = yield* worldsOfPost(ctx, post);
	const approved: Record<string, ReadonlyArray<string>> = {};
	for (const [name, world] of worlds) {
		if (world.pictures.length > 0) approved[name] = world.pictures.map((picture) => picture.hash);
	}
	return approved;
});

/**
 * `script` as approving the post now would record it: what the user reads, and the voices and
 * pictures it lets go out. `script approve` records it; a dry run before the approval plans with it
 * in memory, so its price can't differ from the one after.
 */
export const scriptApprovedNow = Effect.fn("scriptApprovedNow")(function* (
	ctx: Context,
	post: Post,
	script: NonNullable<Post["script"]>,
) {
	const voices = approvedVoicesOf(ctx, script.spoken?.voices ?? []);
	const pictures = yield* picturesToApprove(ctx, post);
	const worldPictures = yield* worldPicturesToApprove(ctx, post);
	return {
		// An earlier approval's characters and worlds go: this one records the beats as they are.
		...Struct.omit(script, [
			"approvedCharacters",
			"approvedPictures",
			"approvedWorlds",
			"approvedWorldPictures",
			"approvedContinues",
			"approvedVia",
			"approvedPasskey",
			"approvedBatch",
		]),
		...approvalOf(post),
		...(Object.keys(voices).length === 0 ? {} : { approvedVoices: voices }),
		...(Object.keys(pictures).length === 0 ? {} : { approvedPictures: pictures }),
		...(Object.keys(worldPictures).length === 0 ? {} : { approvedWorldPictures: worldPictures }),
	};
});

/** The characters' and worlds' pictures that approving `post` would let go out with its beats. */
export const picturesInApproval = Effect.fn("script.picturesInApproval")(function* (
	ctx: Context,
	post: Post,
) {
	const named = new Set((post.beats?.items ?? []).flatMap((b) => b.characters ?? []));
	const characters = yield* Effect.forEach([...named], (name) =>
		Effect.map(picturesOf(ctx, name), (pictures) => ({
			kind: "character" as const,
			name,
			pictures: pictures.map((picture) => picture.hash),
		})),
	);
	const worlds = yield* worldsOfPost(ctx, post);
	return [
		...characters,
		...[...worlds].map(([name, world]) => ({
			kind: "world" as const,
			name,
			pictures: world.pictures.map((picture) => picture.hash),
		})),
	];
});

/**
 * The version of everything the script's approval covers: what `approvalOf` records of the post,
 * so the two can't drift apart, with the hook, the characters' and worlds' pictures and the voices.
 * A change to any of them, by an edit, another audio or a picture added since, makes a choice on
 * the old one stale. `ctx` is the post's own (`contextForPage`), since the voices are its brand's.
 */
export const scriptVersionOf = (ctx: Context, post: Post): Effect.Effect<string> =>
	Effect.map(Effect.result(picturesInApproval(ctx, post)), (pictures) =>
		hashOf(
			approvalOf(post),
			post.script?.hook,
			pictures._tag === "Success" ? pictures.success : pictures.failure.message,
			approvedVoicesOf(ctx, post.script?.spoken?.voices ?? []),
		).slice(0, 16),
	);

/** The script's file, and whether it holds the saved text: an approval counts only for that one. */
export const scriptOnDisk = (ctx: Context, slug: string, script: NonNullable<Post["script"]>) =>
	readText(join(postDir(ctx, slug), script.file), "Save it again with script set.").pipe(
		Effect.map((text) => ({
			text,
			state: hashOf(text) === script.hash ? ("saved" as const) : ("changed" as const),
		})),
		Effect.orElseSucceed(() => ({ text: "", state: "unreadable" as const })),
	);

/** The step that saves the script's file as it is now; `note` says why. */
export const saveScriptFile = (
	ctx: Context,
	slug: string,
	script: NonNullable<Post["script"]>,
	note: string,
): NextStep =>
	agentStep("script_set", { post: slug, file: join(postDir(ctx, slug), script.file) }, { note });

export const scriptSet = defineOperation({
	name: "script_set",
	description:
		"Save the post's script (story, hook, beats, CTA), passed inline as text or read from a Markdown file. Use one of the two. Replacing an approved script clears the approval; a new hook alone doesn't, since the draft review shows it. Warns (lengthWarnings) when its voice-over would run past a platform's limit, estimated from its words.",
	params: {
		post: p.string("Post slug"),
		text: p.optional(p.string("The script, in Markdown")),
		file: p.optional(p.string(`Markdown file to save as the post's script.md; ${RELATIVE_PATH}`)),
		hook: p.optional(
			p.string(
				`On-screen title for the draft's first seconds (${HOOK_LAYOUT.minWords}–${HOOK_LAYOUT.maxWords} words); "" removes it`,
			),
		),
	},
	output: Schema.Struct({
		file: Schema.String,
		approved: Schema.Boolean,
		...LengthWarningsField,
		...PricedNextFields,
	}),
	surface: "cli-and-mcp",
	spends: false,
	perPost: ["text", "file", "hook"],
	hints: { readonly: false, destructive: false, idempotent: true, openWorld: false },
	needsFullSlug: (_, post) => (post.script === undefined ? undefined : "it already has a script"),
	run: Effect.fn("script_set")(function* (input, ctx) {
		const text = yield* scriptText(input);
		const hook = yield* checkHook(input.hook);
		const spoken = yield* readSpoken(text);
		const summary = spokenSummary(spoken);
		const hash = hashOf(text);
		yield* refuseArchived(yield* readPost(ctx, input.post), "script set");
		const target = join(postDir(ctx, input.post), SCRIPT_FILE);
		// A copy of its own, which takes script.md's place together with its record, so a save that
		// fails or is stopped never leaves the new text under an approval of the old one.
		const staged = `${target}.${randomUUID()}.tmp`;
		const post = yield* Effect.gen(function* () {
			yield* fileStep(
				() => writeFileSync(staged, text),
				`Check that ${target} can be written and that the disk isn't full, then run it again.`,
			);
			return yield* updatePost(
				ctx,
				input.post,
				"script set",
				(post) => {
					// The approval stays, and holds only if the text is unchanged; so does the hook, unless given.
					// What the header asks for is read again from the new text.
					const { hook: kept, spoken: _, ...script } = { ...post.script, file: SCRIPT_FILE, hash };
					const nextHook = hook === undefined ? kept : hook === "" ? undefined : hook;
					return Effect.succeed({
						...post,
						script: {
							...script,
							...(nextHook === undefined ? {} : { hook: nextHook }),
							...(summary === undefined ? {} : { spoken: summary }),
						},
					});
				},
				[{ staged, file: target }],
			);
		}).pipe(Effect.ensuring(Effect.sync(() => rmSync(staged, { force: true }))));
		return {
			file: target,
			approved: isScriptApproved(post),
			...scriptLengthWarnings(post, spoken),
			...(yield* withPrice(ctx, post, yield* nextOf(ctx, post))),
		};
	}),
	render: (o) =>
		[
			`Saved ${o.file}${o.approved ? " (unchanged, still approved)" : ""}`,
			...lengthWarningLines(o.lengthWarnings),
			`Next: ${o.next}`,
		].join("\n"),
});

/** Where a script approval came from, as the script's own fields record it. */
const approvedVia = (via: ViaRecord) =>
	via.via === "page"
		? { approvedVia: via.via, approvedPasskey: via.passkey, approvedBatch: via.batch }
		: { approvedVia: via.via };

/**
 * Fails when the script's file isn't the saved text: the user would read one and approve the other.
 * Before the question the post isn't locked, so a `script set` can land between reading the post
 * and its file: hence "being saved right now".
 */
const refuseOtherText = Effect.fnUntraced(function* (
	ctx: Context,
	slug: string,
	script: NonNullable<Post["script"]>,
) {
	const { state } = yield* scriptOnDisk(ctx, slug, script);
	if (state === "saved") return;
	const approve = scriptApprovalStep(slug, "the user's decision, once it's saved");
	if (state === "unreadable") {
		const save = agentStep("script_set", { post: slug, text: "<script>" });
		return yield* fail(
			"stale",
			`${slug}'s ${script.file} can't be read, so nothing was approved.`,
			`Save the script again (${save.cli}), then approve it: ${approve.cli}`,
			[save, approve],
		);
	}
	const save = saveScriptFile(ctx, slug, script, `saves ${script.file} as it is now`);
	return yield* fail(
		"stale",
		`${slug}'s ${script.file} isn't the saved text: it was edited, or is being saved right now. Nothing was approved.`,
		`Save it as it is now (${save.cli}), then read it and approve it: ${approve.cli}`,
		[save, approve],
	);
});

/** `post`'s script as approving it now would record it, or why it can't be approved. */
const approvalNow = Effect.fnUntraced(function* (ctx: Context, post: Post) {
	const { slug, script } = post;
	yield* refuseArchived(post, "script approve");
	if (script === undefined) {
		return yield* fail(
			"not-found",
			`${slug} has no script yet.`,
			`Save one first: script set --post ${slug} --text <script>`,
			[agentStep("script_set", { post: slug, text: "<script>" })],
		);
	}
	yield* refuseOtherText(ctx, slug, script);
	return yield* scriptApprovedNow(ctx, post, script);
});

/** A post, and its script as approving it then would have recorded it. */
interface ToApprove {
	readonly post: Post;
	readonly approval: Effect.Success<ReturnType<typeof approvalNow>>;
}

/**
 * What an approval covers that changed between `asked` and `now`, in words. Each is compared with
 * the approval worked out for the question: the stored one also differs by what changed earlier.
 */
const changedSinceAsked = (asked: ToApprove, now: ToApprove): string => {
	const usedByBoth = (namesIn: (post: Post) => ReadonlyArray<string>) =>
		namesIn(asked.post).filter((name) => namesIn(now.post).includes(name));

	const differs = (
		field: "approvedPictures" | "approvedWorldPictures" | "approvedVoices",
		name: string,
	) => !Equal.equals(asked.approval[field]?.[name], now.approval[field]?.[name]);

	const changes = new Set([
		// The post as it is now, had the user approved it at the question.
		...changesSinceApproval({
			...now.post,
			script: { ...asked.approval, hash: now.approval.hash },
		}),
		// `changesSinceApproval` lets audio made from the approved script pass, but the user hadn't
		// heard it.
		...(asked.approval.approvedAudio === now.approval.approvedAudio ? [] : ["the audio"]),
		...(asked.approval.hook === now.approval.hook ? [] : ["the hook"]),
		...usedByBoth(namedCharacters)
			.filter((name) => differs("approvedPictures", name))
			.map((name) => `${name}'s pictures`),
		...usedByBoth(worldsInUse)
			.filter((name) => differs("approvedWorldPictures", name))
			.map((name) => `the pictures of world ${name}`),
		...usedByBoth((post) => post.script?.spoken?.voices ?? [])
			.filter((name) => differs("approvedVoices", name))
			.map((name) => `the voice ${name}`),
	]);

	return changes.size === 0 ? "something its approval covers" : [...changes].join(", ");
};

/**
 * Where the user sees what changed. The review page shows the script with its prompts and pictures,
 * but lists it for sure only while it isn't approved.
 */
const whereToLook = (post: Post): string =>
	isScriptApproved(post)
		? `Look at what changed: ${typed(`post show --post ${post.slug} --json`)} gives the post as it is now`
		: `See the script as it is now, with its image prompts and pictures, on the review page (${typed(`review serve --post ${post.slug}`)})`;

export const scriptApprove = defineOperation({
	name: "script_approve",
	description:
		"Approve the post's current script, audio and image prompts: the user's morning check, run in their own terminal. Image generation needs it.",
	params: { post: p.string("Post slug") },
	output: Schema.Struct({
		approvedAt: Schema.String,
		/** Each character the beats name, with how many of its pictures were approved. */
		characters: Schema.Array(Schema.Struct({ name: Schema.String, pictures: Schema.Int })),
		/** Each world with pictures the beats use, with how many were approved. */
		worlds: Schema.Array(Schema.Struct({ name: Schema.String, pictures: Schema.Int })),
		...NextFields,
	}),
	surface: "cli-only",
	spends: false,
	hints: { readonly: false, destructive: false, idempotent: true, openWorld: false },
	run: Effect.fn("script_approve")(function* (input, ctx) {
		const command = `script approve --post ${input.post}`;
		yield* requireUser(ctx, command, undefined, { ask: false });

		// What the user is asked about: compared under the lock with the post as it is then.
		const before = yield* readPost(ctx, input.post);
		const asked: ToApprove = { post: before, approval: yield* approvalNow(ctx, before) };
		const askedVersion = yield* scriptVersionOf(ctx, before);
		yield* confirmByUser(ctx, command);

		const approvedAt = ctx.now().toISOString();
		const post = yield* updatePost(ctx, input.post, "script approve", (current) =>
			Effect.gen(function* () {
				// The brand as it is now, since a voice can change while the question is open.
				const currentCtx = yield* contextForPage(ctx, current.brand, false);
				// Worked out before the versions are compared, and then recorded: a picture added in
				// between, which the post's lock doesn't stop, is refused or left out, never approved.
				const approval = yield* approvalNow(currentCtx, current);
				if ((yield* scriptVersionOf(currentCtx, current)) !== askedVersion) {
					return yield* changedWhileAsked({
						changed: `${input.post} changed (${changedSinceAsked(asked, { post: current, approval })})`,
						look: whereToLook(current),
						command,
					});
				}
				return {
					...current,
					script: { ...approval, approvedAt, ...approvedVia(viaOf(ctx)) },
				};
			}),
		);
		const counted = (approved: Readonly<Record<string, ReadonlyArray<string>>> | undefined) =>
			Object.entries(approved ?? {}).map(([name, hashes]) => ({ name, pictures: hashes.length }));
		return {
			approvedAt,
			characters: counted(post.script?.approvedPictures),
			worlds: counted(post.script?.approvedWorldPictures),
			...(yield* nextOf(ctx, post)),
		};
	}),
	render: (o) =>
		[
			"Script approved.",
			...o.characters.map(
				({ name, pictures }) =>
					`  ${name}: ${pictures} reference picture${pictures === 1 ? "" : "s"}, sent with the beats that name ${name}`,
			),
			...o.worlds.map(
				({ name, pictures }) =>
					`  world ${name}: ${pictures} reference picture${pictures === 1 ? "" : "s"}, sent with its beats`,
			),
			`Next: ${o.next}`,
		].join("\n"),
});
