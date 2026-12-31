// What changed since the user approved a script, outside post.json: a character's or a world's
// pictures, a voice. A paid run compares the same things and refuses until they approve again
// (characters.ts, worlds.ts, operations/audio-voice.ts), so the page shows them that script, and
// asks for it only while the next step waits on it.

import type { ShortsError } from "@shorts-studio/kernel";
import {
	type Context,
	characterStates,
	isFinished,
	isScriptApproved,
	type Post,
	type Stage,
	stageOf,
	usableWorld,
	worldNameOf,
	worldPictureChanges,
	worldsInUse,
} from "@shorts-studio/manifest";
import { Effect } from "effect";
import { beatsToRequest, redrawnIn } from "../images/freshness.ts";
import { canHaveVoiceOver } from "../operations/audio-voice.ts";
import { awaitsAudio } from "../operations/post.ts";
import { scriptApprovedNow, voiceChanged } from "../operations/script.ts";

/** A character or a world whose pictures changed, or a voice that did. */
export interface ApprovalGap {
	readonly kind: "character" | "world" | "voice";
	readonly name: string;
}

/** Why an approved script is shown again, and what approving it leads to. */
export interface ApprovedBefore {
	readonly changed: ReadonlyArray<ApprovalGap>;
	/** The beats whose image fits now and wouldn't, made with the pictures approving takes in. */
	readonly remakes: ReadonlyArray<number>;
}

const gapsOf = (kind: ApprovalGap["kind"], names: ReadonlyArray<string>) =>
	names.map((name): ApprovalGap => ({ kind, name }));

/**
 * What changed since `post`'s script was approved. `ctx` is the post's own (`contextForPage`). A
 * voice or a world that's missing isn't listed: approving doesn't bring it back, and the run says
 * what does. Neither is anything that can't be read, so it never hides the post's other decisions.
 */
const approvalGaps = Effect.fn("review.approvalGaps")(function* (ctx: Context, post: Post) {
	const characters = yield* characterStates(ctx, post).pipe(Effect.orElseSucceed(() => []));
	const [worlds] = yield* Effect.partition(worldsInUse(post), (name) => usableWorld(ctx, name));
	const voices = canHaveVoiceOver(post) ? (post.script?.spoken?.voices ?? []) : [];
	return [
		...gapsOf(
			"character",
			characters.filter(({ gone }) => gone > 0).map(({ name }) => name),
		),
		...gapsOf(
			"world",
			worlds
				.filter((world) => worldPictureChanges(post, world) !== undefined)
				.map(({ name }) => name),
		),
		...gapsOf(
			"voice",
			voices.filter((name) => {
				const voice = ctx.brand.voices?.[name];
				return voice !== undefined && voiceChanged(post, name, voice);
			}),
		),
	];
});

/** The beats with an image that approving `post`'s script again would put out of date. */
const remakesOf = (ctx: Context, post: Post): Effect.Effect<ReadonlyArray<number>, ShortsError> => {
	const { script } = post;
	return script === undefined
		? Effect.succeed([])
		: Effect.map(scriptApprovedNow(ctx, post, script), (approved) =>
				redrawnIn(ctx, post, { ...post, script: approved }, post.beats?.items ?? []),
			);
};

/** The stages where a paid run comes next, rather than the user's review of a draft. */
const BEFORE_REVIEW: ReadonlySet<Stage> = new Set(["script-approved", "assets", "needs-fix"]);

/** Whether the next image or the voice-over waits for `changed` to be approved. */
const holdsUp = (ctx: Context, post: Post, changed: ReadonlyArray<ApprovalGap>): boolean => {
	if (!BEFORE_REVIEW.has(stageOf(post))) return false;
	const hasChanged = (kind: ApprovalGap["kind"], name: string | undefined) =>
		changed.some((gap) => gap.kind === kind && gap.name === name);
	return (
		(awaitsAudio(post) && changed.some((gap) => gap.kind === "voice")) ||
		beatsToRequest(ctx, post).some(
			(beat) =>
				hasChanged("world", worldNameOf(post, beat)) ||
				(beat.characters ?? []).some((name) => hasChanged("character", name)),
		)
	);
};

/**
 * Why `post`'s script is to be approved again, and whether the next step waits for it; undefined
 * when nothing it was approved with changed, or the video is final.
 */
export const approvalAgainOf = Effect.fn("review.approvalAgain")(function* (
	ctx: Context,
	post: Post,
) {
	if (!isScriptApproved(post) || isFinished(post)) return undefined;
	const changed = yield* approvalGaps(ctx, post);
	if (changed.length === 0) return undefined;
	// Without every picture the approval would be refused, so it would remake nothing.
	const remakes = yield* remakesOf(ctx, post).pipe(Effect.orElseSucceed(() => []));
	const again: ApprovedBefore = { changed, remakes };
	return { again, waits: holdsUp(ctx, post, changed) };
});
