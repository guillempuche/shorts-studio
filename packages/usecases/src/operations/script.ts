// The script: the story the user checks in the morning, before anything is spent on images.
//
// The agent writes it with `script set`. The user approves it with `script approve`, which is
// CLI-only and needs a terminal because it's the user's decision. Approval covers the script, the
// audio and every image prompt, so a change to any of them needs approving again.

import { join } from "node:path";
import { type Spoken, spokenScript, spokenSeconds, voicesOf } from "@shorts-studio/domain/spoken";
import { HOOK_LAYOUT } from "@shorts-studio/domain/story/numbers";
import {
	agentStep,
	fail,
	hashOf,
	inputFile,
	RELATIVE_PATH,
	readText,
	type ShortsError,
	writeFileAtomic,
} from "@shorts-studio/kernel";
import type { Context, ViaRecord } from "@shorts-studio/manifest";
import {
	approvalOf,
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
	updatePost,
	viaOf,
	worldsOfPost,
} from "@shorts-studio/manifest";
import { Effect, Result, Schema, Struct } from "effect";
import {
	LengthWarningsField,
	lengthWarningLines,
	lengthWarningsOf,
	shortenApprovedScript,
	shortenScript,
} from "../length-warnings.ts";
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
		yield* writeFileAtomic(join(postDir(ctx, input.post), SCRIPT_FILE), text);
		const post = yield* updatePost(ctx, input.post, "script set", (post) => {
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
		});
		return {
			file: join(postDir(ctx, input.post), SCRIPT_FILE),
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
		yield* requireUser(ctx, `script approve --post ${input.post}`);
		const approvedAt = ctx.now().toISOString();
		const post = yield* updatePost(ctx, input.post, "script approve", (post) =>
			Effect.gen(function* () {
				yield* refuseArchived(post, "script approve");
				if (post.script === undefined) {
					return yield* fail(
						"not-found",
						`${input.post} has no script yet.`,
						`Save one first: script set --post ${input.post} --text <script>`,
						[agentStep("script_set", { post: input.post, text: "<script>" })],
					);
				}
				return {
					...post,
					script: {
						...(yield* scriptApprovedNow(ctx, post, post.script)),
						approvedAt,
						...approvedVia(viaOf(ctx)),
					},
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
