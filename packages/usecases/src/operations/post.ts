// Creating, listing and showing posts. `post show` always answers "what now?" with `next`, the
// command that moves the post forward, and `nextSteps`, the same steps as data an agent can call.

import { join } from "node:path";
import {
	AI_LABEL_REMINDER,
	AiParts,
	aiPartsOf,
	describeAiParts,
	hasAiParts,
} from "@shorts-studio/domain/ai-parts";
import { attemptsOf } from "@shorts-studio/domain/attempts";
import { staleEdits } from "@shorts-studio/domain/caption-edits";
import { CarouselStatuses, carouselStatusesOf } from "@shorts-studio/domain/carousel";
import { clipsFromOthers } from "@shorts-studio/domain/clip";
import { captionOf, lengthOf, platformsOf, warningsOf } from "@shorts-studio/domain/copy";
import type { Via } from "@shorts-studio/domain/decision";
import { ErrorReport, fail, reportOf, type ShortsError } from "@shorts-studio/domain/errors";
import type { WorldName } from "@shorts-studio/domain/manifest/world";
import { DEFAULT_MODE, Mode, modeOf } from "@shorts-studio/domain/mode";
import { NextStep } from "@shorts-studio/domain/next-step";
import { beatCalled, beatWords } from "@shorts-studio/domain/plain-words";
import {
	changesSinceApproval,
	currentReview,
	isScriptApproved,
	type Post,
	Stage,
	stageOf,
} from "@shorts-studio/domain/post";
import { noteLine } from "@shorts-studio/domain/review-notes";
import { motionOf } from "@shorts-studio/domain/story/numbers";
import { UnknownKey, unknownKeyLine } from "@shorts-studio/domain/unknown-keys";
import { Effect, Result, Schema } from "effect";
import { Brands } from "../brand/ports.ts";
import { carouselInputHash } from "../carousel-checks.ts";
import { carouselInProgress, carouselStepsOf, isCarouselOnly } from "../carousel-steps.ts";
import { characterStates } from "../characters.ts";
import { clipProblems } from "../clip-problems.ts";
import type { Context } from "../context.ts";
import { CoverStates, coverStates } from "../covers.ts";
import { daysNow, isDay } from "../days.ts";
import { readHistory } from "../history.ts";
import type { Budget } from "../ledger.ts";
import { LengthWarningsField, lengthWarningLines, postLengthWarnings } from "../length-warnings.ts";
import { type Freshness, freshnessOf, UP_TO_DATE } from "../manifest/freshness.ts";
import { notesDirOf } from "../notes-dir.ts";
import { defineOperation, p } from "../operation.ts";
import { profileNamed, withProfile } from "../post-brand.ts";
import {
	createPost,
	DATED,
	postDir,
	readPost,
	readPosts,
	unknownKeysFix,
	unknownKeysOf,
} from "../post-store.ts";
import { keepsReviewedDraft } from "../render/freshness.ts";
import { agentNote, agentStep, BEAT_ITEM, definedArgs, userStep } from "../steps.ts";
import { worldsFolder } from "../world-files.ts";
import { knownWorld, worldNames, worldStates } from "../worlds.ts";

/** `next` and `nextSteps`, for every output that moves a post on. */
export const NextFields = { next: Schema.String, nextSteps: Schema.Array(NextStep) };

/** `n prompt(s)`. */
const prompts = (n: number): string => `${n} prompt${n === 1 ? "" : "s"}`;

/**
 * How a post with no audio gets some: read aloud when its script names a voice, made as music when
 * it asks only for music, else imported.
 */
const audioSteps = (post: Post): ReadonlyArray<NextStep> => {
	const thisPost = { post: post.slug };
	const spoken = post.script?.spoken;
	if (spoken?.voice !== undefined) {
		return [
			agentStep(
				"audio_voice",
				{ ...thisPost, dryRun: true },
				{ note: "reads the approved script aloud" },
			),
		];
	}
	if (spoken?.music !== undefined) {
		return [
			agentStep(
				"audio_music",
				{ ...thisPost, seconds: Math.round(post.audio?.durationSec ?? 30), dryRun: true },
				{
					note:
						post.audio === undefined
							? "music for the whole post: choose its length, 30 s is a start"
							: "music for the script as it is now, as long as the track it replaces",
				},
			),
		];
	}
	return [
		agentStep("source_import", { ...thisPost, file: "<audio>", origin: "ai", kind: "speech" }),
	];
};

/** The script asks for music under its voice-over, and the post has none for this voice-over. */
const wantsBed = (post: Post): boolean =>
	post.script?.spoken?.voice !== undefined &&
	post.script.spoken.music !== undefined &&
	post.audio?.kind === "speech" &&
	(post.music === undefined ||
		(post.music.forVoice !== undefined && post.music.forVoice !== post.audio.attempt) ||
		madeFromAnotherScript(post, post.music));

/**
 * AI audio (a voice-over, a track or a bed) made from another script than the one the post has
 * now: it still says, or plays, what the old one asked for.
 */
const madeFromAnotherScript = (
	post: Post,
	audio: { readonly fromScript?: string | undefined } | undefined,
): boolean => audio?.fromScript !== undefined && audio.fromScript !== post.script?.hash;

/** The user's notes on a draft that needs fixes, one step each, in front of whatever comes next. */
const reviewNotes = (post: Post): ReadonlyArray<NextStep> => {
	const review = currentReview(post);
	if (review?.decision !== "fix") return [];
	return [
		...(review.note === undefined ? [] : [agentNote(`the user's note: "${review.note}"`)]),
		...(review.beatNotes ?? []).map(({ beat, note }) =>
			agentNote(
				`beat ${beat}: "${note}": change it with beat set (prompt, moment or motion; a new prompt needs the user's script approve), image generate --post ${post.slug} --beat ${beat} --reroll --dry-run, or image import --post ${post.slug} --beat ${beat} --file <image>`,
			),
		),
		...(review.notes ?? []).map((note) =>
			agentNote(
				note.earlier
					? `the user's note at ${noteLine(note)}: taken on a draft before this one, so check it still applies (draft preview --post ${post.slug} --at ${note.frame}f)`
					: `the user's note at ${noteLine(note)}: see the moment with draft preview --post ${post.slug} --at ${note.frame}f`,
			),
		),
	];
};

/** `beat 4`, or `beats 4, 6`. */
const beatsCalled = (beats: ReadonlyArray<number>): string =>
	beats.length === 1 ? `beat ${beats[0]}` : `beats ${beats.join(", ")}`;

/**
 * How to fix beats whose image request the provider's safety checker flagged, for an error's fix:
 * the same request is skipped, so each needs a new prompt or a new seed.
 */
export const flaggedFix = (slug: string, beats: ReadonlyArray<number>): string =>
	`The image provider's safety checker flagged ${beatsCalled(beats)}. Change the prompt with beat set (a new prompt needs the user's script approve), or reroll: image generate --post ${slug} --beat ${beats.join(",")} --reroll --dry-run`;

/** What happened to flagged images, for one beat or several. */
export const keptOff = (beats: ReadonlyArray<number>): string =>
	beats.length === 1
		? "kept as an attempt, not put on the beat"
		: "kept as attempts, not put on their beats";

/** The steps for beats whose image request the provider's safety checker flagged, if any. */
const flaggedSteps = (slug: string, beats: ReadonlyArray<number>): ReadonlyArray<NextStep> =>
	beats.length === 0
		? []
		: [
				agentNote(
					`the image provider's safety checker flagged ${beatsCalled(beats)}: ${keptOff(beats)}; the same request isn't sent again`,
				),
				agentStep(
					"beat_set",
					{ post: slug, beats: "<beats>" },
					{
						note: `a new prompt for ${beatsCalled(beats)}, which needs the user's script approve`,
					},
				),
				agentStep(
					"image_generate",
					{ post: slug, beat: beats.join(","), reroll: true, dryRun: true },
					{ or: true },
				),
			];

/**
 * A `post_publish` step for `platform`. A post with parts made by AI also needs the user's label
 * decision, so the step asks for it and says why.
 */
const publishStep = (post: Post, platform: string, note: string): NextStep => {
	const publishArgs = { post: post.slug, platform, url: "<url>" };
	return hasAiParts(aiPartsOf(post))
		? agentStep(
				"post_publish",
				{ ...publishArgs, aiLabel: "<on|off>" },
				{ note: `${note}; ${AI_LABEL_REMINDER}: ask them, and pass their answer as --ai-label` },
			)
		: agentStep("post_publish", publishArgs, { note });
};

/** What a finished video leads to: publishing it, then archiving it. */
const finishedSteps = (post: Post, stage: Stage): ReadonlyArray<NextStep> =>
	stage === "final"
		? [publishStep(post, "<platform>", "instagram, tiktok or youtube")]
		: [
				publishStep(post, "<another platform>", "for another platform"),
				statsStep(post),
				agentStep("post_archive", { post: post.slug }, { or: true }),
			];

/** Once the platform shows numbers, a day or more after posting; archiving doesn't stop it. */
const statsStep = (post: Post): NextStep =>
	agentStep(
		"post_stats",
		{ post: post.slug, platform: "<platform>", views: "<views>" },
		{
			or: true,
			note: "once the platform's insights show numbers; any of likes, comments, shares, saves, follows, avgWatchSec, completedPct, stayedPct too",
		},
	);

/** The user's polish step, which comes before any upload: the time to hear about the AI label. */
const polishStep = (post: Post): NextStep =>
	userStep(
		undefined,
		hasAiParts(aiPartsOf(post))
			? `polish in CapCut desktop; ${AI_LABEL_REMINDER}`
			: "polish in CapCut desktop",
	);

/** The steps before the draft that redo what's missing or out of date, or none once all is there. */
const stepsBeforeDraft = (post: Post, fresh: Freshness): ReadonlyArray<NextStep> | undefined => {
	const thisPost = { post: post.slug };
	const { audio, beats } = post;
	if (audio === undefined && post.script === undefined) {
		return [
			agentStep("source_import", {
				...thisPost,
				file: "<audio-or-video>",
				origin: "mine",
				kind: "speech",
			}),
			agentStep("script_set", { ...thisPost, text: "<script>" }, { or: true }),
		];
	}
	// AI audio of an earlier script is made again, once the user approves the script as it is.
	if (madeFromAnotherScript(post, audio)) {
		return post.script?.approvedHash === post.script?.hash
			? audioSteps(post)
			: [
					userStep(
						`script approve --post ${post.slug}`,
						"the user's check of the changed script, in their terminal",
					),
				];
	}
	if (audio !== undefined) {
		// Music skips transcription: neither its beats nor its captions use words.
		if (audio.kind === "speech" && fresh.transcript !== "current") {
			return [agentStep("audio_transcribe", { ...thisPost, dryRun: true })];
		}
		if (beats === undefined) return [agentStep("beat_plan", thisPost)];
		if (fresh.beats === "stale") {
			const withPrompts = beats.items.filter((b) => b.prompt !== undefined).length;
			const withClips = beats.items.filter((b) => b.clip !== undefined).length;
			const from = audio.kind === "music" ? "earlier audio" : "an earlier transcript";
			const momentsNote = beats.items.some((b) => b.moment !== undefined)
				? "; mark the story moments again after it"
				: "";
			// Clips that still start on a beat stay; beat plan refuses to drop the others without
			// --force, naming them, so only prompts ask for it here.
			const clipsNote =
				withClips > 0
					? "; clips stay only on beats that start where they did, and beat plan names any it would drop"
					: "";
			return [
				agentStep("beat_plan", withPrompts > 0 ? { ...thisPost, force: true } : thisPost, {
					note:
						withPrompts > 0
							? `the beats were cut from ${from}; planning again drops their ${prompts(withPrompts)}${clipsNote}${momentsNote}`
							: `the beats were cut from ${from}${clipsNote}${momentsNote}`,
				}),
			];
		}
		// An imported image or a clip needs no prompt: image generate leaves the beat alone.
		const withoutPrompt = beats.items
			.filter(
				(b) => b.prompt === undefined && b.image?.source !== "imported" && b.clip === undefined,
			)
			.map((b) => b.index);
		if (withoutPrompt.length > 0) {
			const setPrompts = (or: boolean) =>
				agentStep(
					"beat_set",
					{ ...thisPost, beats: "<beats>" },
					{
						note: `a story moment and an image prompt for beat${withoutPrompt.length === 1 ? "" : "s"} ${withoutPrompt.join(", ")}, as ${BEAT_ITEM}`,
						or,
					},
				);
			// A re-cut by moment drops prompts and may drop clips, so it's offered only before any
			// of either are there.
			const reCut =
				beats.items.every((b) => b.prompt === undefined && b.clip === undefined) &&
				beats.items.some((b) => b.moment !== undefined) &&
				!fresh.recut;
			return reCut
				? [
						agentStep(
							"beat_plan",
							{ ...thisPost, byMoment: true },
							{ note: "re-cut each story moment to its beat length, before writing the prompts" },
						),
						setPrompts(true),
					]
				: [setPrompts(false)];
		}
	}
	const look = lookSteps(post, fresh);
	if (look !== undefined) return look;
	if (post.script === undefined)
		return [agentStep("script_set", { ...thisPost, text: "<script>" })];
	if (!isScriptApproved(post)) {
		const changed = changesSinceApproval(post);
		const why = changed.length === 0 ? "" : `; changed since approval: ${changed.join(", ")}`;
		return [
			userStep(
				`script approve --post ${post.slug}`,
				`the user's morning check, in their terminal${why}`,
			),
		];
	}
	if (audio === undefined) return audioSteps(post);
	if (fresh.clipRequests.length > 0) {
		return fresh.clipRequests.map((beat) =>
			agentStep(
				"clip_animate",
				{ ...thisPost, beat },
				{ note: "finishes an AI clip already paid for, at no cost" },
			),
		);
	}
	if (fresh.clips.length > 0) {
		return clipProblems(post.slug, beats?.items ?? [], fresh.clips).map(({ what, fix }) =>
			agentNote(`${what}: ${fix}`),
		);
	}
	const flagged = fresh.images.filter((image) => image.flagged === true).map(({ beat }) => beat);
	const toImport = fresh.images.filter((image) => image.imported && image.why === "file-gone");
	// A flagged beat's own request is skipped by a plain run, so it needs a new prompt or seed first.
	const toMake = fresh.images.filter(
		(image) => image.flagged !== true && !(image.imported && image.why === "file-gone"),
	);
	if (flagged.length > 0 || toMake.length > 0 || toImport.length > 0) {
		// A dry run first, so the user sees the estimate; its own next step is the real run. It
		// names the beats only while some beat has a usable image, so the rest aren't planned.
		const makesEveryBeat = toMake.length === (beats?.items.length ?? 0);
		const beatList = toMake.map((image) => image.beat).join(",");
		const cast = (beats?.items ?? []).filter(
			(beat) =>
				(beat.characters ?? []).length > 0 && toMake.some((image) => image.beat === beat.index),
		);
		return [
			...flaggedSteps(post.slug, flagged),
			...(toMake.length === 0
				? []
				: [
						agentStep(
							"image_generate",
							makesEveryBeat
								? { ...thisPost, dryRun: true }
								: { ...thisPost, beat: beatList, dryRun: true },
							cast.length === 0 ? {} : { note: castNote(cast) },
						),
					]),
			...toImport.map(({ beat }) =>
				agentNote(
					`beat ${beat}'s imported image is gone: import it again with image import --post ${post.slug} --beat ${beat} --file <image>`,
				),
			),
		];
	}
	if (wantsBed(post)) {
		return [
			agentStep(
				"audio_music",
				{ ...thisPost, under: true, dryRun: true },
				{ note: "the script asks for music under its voice-over" },
			),
		];
	}
	if (post.draft === undefined) {
		// An explorer compares models and worlds before the draft: tries cost money, so a dry run.
		return modeOf(post) === "explorer" && !fresh.tried
			? [
					agentStep(
						"image_generate",
						{ ...thisPost, try: true, dryRun: true },
						{
							note: "try other models or worlds beside each beat's image, for the user to compare",
						},
					),
					agentStep("draft_render", thisPost, { or: true }),
				]
			: [agentStep("draft_render", thisPost)];
	}
	return undefined;
};

/**
 * A storyteller picks a look before anything else is drawn: offered first, as a dry run, then
 * picked by the user. Not for a fork, which carries its source's look, nor for a post whose
 * opening already has an image.
 */
const lookSteps = (post: Post, fresh: Freshness): ReadonlyArray<NextStep> | undefined => {
	const opening = post.beats?.items.find((beat) => beat.index === 0);
	if (
		modeOf(post) !== "storyteller" ||
		post.lookPicked !== undefined ||
		post.forkedFrom !== undefined ||
		opening?.prompt === undefined ||
		opening.image !== undefined
	) {
		return undefined;
	}
	if (fresh.offeredWorlds.length === 0) {
		return [
			agentStep(
				"world_offer",
				{ post: post.slug, name: "<worlds>", dryRun: true },
				{
					note: "2 or 3 worlds from world list that suit the story; the opening is drawn in each, for the user to pick one",
				},
			),
		];
	}
	return [
		userStep(
			`world pick --post ${post.slug} --name <world>`,
			`the user picks the look of the opening (${fresh.offeredWorlds.join(", ")}) on the review page or in their own terminal`,
		),
	];
};

/** The user's evening check of the draft. */
const reviewSteps = (post: Post): ReadonlyArray<NextStep> => [
	userStep(
		undefined,
		`watch ${join("<posts>", "mine", post.slug, post.draft?.file ?? "draft.mp4")}`,
	),
	userStep(
		`post review --post ${post.slug} --decision <decision>`,
		"approve, fix or reject: the user's evening check, CLI only",
	),
];

/**
 * What to do next, given what's recorded and `fresh`, whether each output still matches the
 * post's own inputs: the video's steps, then each platform's carousel steps. A post that's only a
 * carousel gets only those, and isn't offered for archiving while a carousel is still in progress.
 */
export const nextStepsOf = (post: Post, fresh: Freshness = UP_TO_DATE): ReadonlyArray<NextStep> => {
	if (stageOf(post) === "archived") return [];
	const carousel = carouselStepsOf(post, fresh.carousel);
	if (isCarouselOnly(post)) return carousel;
	const video = videoStepsOf(post, fresh);
	return [
		...(carouselInProgress(post, fresh.carousel)
			? video.filter((step) => step.tool !== "post_archive")
			: video),
		...carousel,
	];
};

/**
 * The video's next steps. The first gap from the top wins; approvals and reviews are the user's.
 */
const videoStepsOf = (post: Post, fresh: Freshness): ReadonlyArray<NextStep> => {
	const stage = stageOf(post);
	// The video is finished, so nothing upstream matters any more.
	if (stage === "final" || stage === "posted") return finishedSteps(post, stage);
	const thisPost = { post: post.slug };
	const notes = stage === "needs-fix" ? reviewNotes(post) : [];
	const before = stepsBeforeDraft(post, fresh);
	if (before !== undefined) return [...notes, ...before];
	switch (stage) {
		// A new look alone renders the draft before the review, and for a fix (the look may be
		// the fix); otherwise a render would clear the user's decision.
		case "draft":
			return fresh.draft === "stale" || fresh.draft === "look"
				? [agentStep("draft_render", thisPost), ...reviewSteps(post)]
				: reviewSteps(post);
		// Until a fix changes the draft's inputs, rendering would do nothing: the notes come first.
		case "needs-fix":
			return fresh.draft === "stale" || (fresh.draft === "look" && !keepsReviewedDraft(post))
				? [...notes, agentStep("draft_render", thisPost)]
				: [
						...notes,
						agentNote(
							`once the fixes are made, render the draft again: draft render --post ${post.slug}`,
						),
					];
		case "rejected":
			return fresh.draft === "stale"
				? [agentStep("draft_render", thisPost), ...reviewSteps(post)]
				: [
						userStep(
							`post archive --post ${post.slug}`,
							"the user rejected the draft: ask them whether to rework the post or archive it",
						),
					];
		case "approved":
			// A storyteller's draft is the finished video: no editing in CapCut.
			if (modeOf(post) === "storyteller" && fresh.exportMatches) {
				return [
					agentStep(
						"post_finalize",
						{ ...thisPost, file: "<draft.mp4>" },
						{
							note: `the approved draft is the final video: ${join("<posts>", "mine", post.slug, post.draft?.file ?? "draft.mp4")}`,
						},
					),
				];
			}
			return fresh.exportMatches
				? [
						agentStep("capcut_export", thisPost),
						polishStep(post),
						agentStep("post_finalize", { ...thisPost, file: "<final.mp4>" }),
					]
				: [agentStep("draft_render", thisPost), ...reviewSteps(post)];
		default:
			return [agentStep("draft_render", thisPost)];
	}
};

/** The steps as one line of text: `then` between steps, `or` before a step that replaces one. */
export const nextText = (steps: ReadonlyArray<NextStep>): string =>
	steps.length === 0
		? "nothing: the post is archived"
		: steps
				.map((step, i) => {
					const text =
						step.cli === undefined
							? (step.note ?? "")
							: step.note === undefined
								? step.cli
								: `${step.cli}   (${step.note})`;
					return i === 0 ? text : `${step.or ? ", or: " : ", then: "}${text}`;
				})
				.join("");

/** `next` and `nextSteps` from steps. */
export const nextFields = (
	nextSteps: ReadonlyArray<NextStep>,
): { next: string; nextSteps: ReadonlyArray<NextStep> } => ({
	next: nextText(nextSteps),
	nextSteps,
});

/**
 * `next` and `nextSteps` for a post, as every output that moves a post on returns them. After the
 * CapCut export (`exported`), the steps start at polishing: exporting again isn't a step; after the
 * note export (`noted`), the note is current, so writing it again isn't either.
 */
export const nextOf = (
	ctx: Context,
	post: Post,
	options: { readonly exported?: boolean; readonly noted?: boolean } = {},
) => Effect.map(freshnessOf(ctx, post), (fresh) => nextOfFresh(ctx, post, fresh, options));

/** `nextOf` with the post's freshness already worked out, for a command that shows it too. */
const nextOfFresh = (
	ctx: Context,
	post: Post,
	fresh: Freshness,
	options: { readonly exported?: boolean; readonly noted?: boolean } = {},
) => {
	const done = [
		...(options.exported ? ["capcut_export"] : []),
		...(options.noted ? ["note_export"] : []),
	];
	// Every command that would move the post on refuses it until its unknown keys are fixed. An
	// archived post doesn't move on: only `post stats` still writes it, and its refusal names the fix.
	const unknown = unknownKeysOf(post);
	if (unknown.length > 0 && post.archivedAt === undefined) {
		return nextFields([userStep(undefined, `the user's: ${unknownKeysFix(unknown)}`)]);
	}
	// Every other command on the post refuses it until its profile is back.
	if (ctx.brandProfile?.gone) {
		const { name, file } = ctx.brandProfile;
		return nextFields([
			userStep(undefined, `the user restores ${file}: the post's brand profile ${name} is gone`),
		]);
	}
	const steps = withNoteStep(ctx, post, nextStepsOf(post, fresh));
	return nextFields(steps.filter((step) => !done.includes(step.tool ?? "")));
};

/**
 * Once a post is published, its note is worth writing, when the user keeps notes: before
 * archiving it, the last step, since a batch by day leaves archived posts out.
 */
const withNoteStep = (
	ctx: Context,
	post: Post,
	steps: ReadonlyArray<NextStep>,
): ReadonlyArray<NextStep> => {
	if (stageOf(post) !== "posted" || Result.isFailure(notesDirOf(ctx))) return steps;
	const note = agentStep("note_export", { post: post.slug });
	const archiveAt = steps.findIndex((step) => step.tool === "post_archive");
	return archiveAt === -1
		? [...steps, note]
		: [...steps.slice(0, archiveAt), note, ...steps.slice(archiveAt)];
};

/**
 * Who clears what stops a dry run: the user first, whatever it is, since an agent may neither
 * fix the user's settings, set a key, nor decide about a cap. After a settings fix, the agent's
 * `config_check` lists any setting still in the way.
 */
const clearTheWay = (budget: Budget): ReadonlyArray<NextStep> => {
	const why = budget.why ?? budget.stoppedBy;
	// The fix names the key and where to set it, or the cap and where it was set.
	const whyAndFix = budget.fix === undefined ? why : `${why} ${budget.fix}`;
	switch (budget.stoppedBy) {
		case "settings":
			return [
				userStep(undefined, `the user fixes the setting: ${why}`),
				agentStep(
					"config_check",
					{},
					{ note: "lists every setting that can't be used; run it after the fix" },
				),
			];
		case "missing-key":
			return [userStep(undefined, `the user sets the key: ${whyAndFix}`)];
		default:
			return [userStep(undefined, `the estimate doesn't fit, so ask the user: ${whyAndFix}`)];
	}
};

/**
 * What follows a dry run: the real run when it could go ahead. When it couldn't, the user's step
 * for what stops it, then `fetchFree`, if given: fetching what's already paid for spends nothing,
 * so neither a cap nor a setting stops it, but a missing key does.
 */
export const nextAfterDryRun = (
	budget: Budget,
	realRun: NextStep,
	fetchFree: ReadonlyArray<NextStep> = [],
): { next: string; nextSteps: ReadonlyArray<NextStep> } => {
	return nextFields(
		budget.fits
			? [realRun]
			: [...clearTheWay(budget), ...(budget.stoppedBy === "missing-key" ? [] : fetchFree)],
	);
};

/** The next command as text, for a `fix`. */
export const nextStep = (ctx: Context, post: Post) => Effect.map(nextOf(ctx, post), (n) => n.next);

/**
 * Fails unless the user's current review approves the draft, by who acts next: while the draft
 * waits for the review, or after the user rejected it, the user (`needs-approval`); after they
 * asked for fixes, the agent (`conflict`), with each note. `command` is what was refused.
 */
export const refuseUnapproved = Effect.fn("refuseUnapproved")(function* (
	ctx: Context,
	post: Post,
	command: string,
) {
	const review = currentReview(post);
	if (review?.decision === "approve") return;
	const slug = post.slug;
	if (post.draft === undefined) {
		const { next, nextSteps } = yield* nextOf(ctx, post);
		return yield* fail(
			"not-found",
			`${slug} has no draft yet, so ${command} can't run.`,
			next,
			nextSteps,
		);
	}
	if (review === undefined) {
		return yield* fail(
			"needs-approval",
			`${slug}'s draft waits for the user's review, so ${command} can't run yet.`,
			`Ask the user to watch the draft, then decide in their terminal: post review --post ${slug} --decision <decision>`,
			reviewSteps(post),
		);
	}
	if (review.decision === "reject") {
		return yield* fail(
			"needs-approval",
			`The user rejected ${slug}'s draft, so ${command} can't run.`,
			`Ask the user whether to rework the post or archive it: post archive --post ${slug}`,
			[
				userStep(
					`post archive --post ${slug}`,
					"the user rejected the draft: ask them whether to rework the post or archive it",
				),
			],
		);
	}
	const notes = reviewNotes(post).map((step) => step.note ?? "");
	return yield* fail(
		"conflict",
		`The user asked for fixes to ${slug}'s draft, so ${command} can't run yet.`,
		`${notes.length === 0 ? "Make the fixes" : `Make the fixes: ${notes.join("; ")}`}. Then draft render --post ${slug}; the user reviews the new draft.`,
		[...reviewNotes(post), agentStep("draft_render", { post: slug })],
	);
});

/** One line per platform with copy: its cover hook and how long its caption is. */
const copyLines = (post: Post): ReadonlyArray<string> =>
	platformsOf(post.copy ?? {}).map(([platform, copy]) => {
		const caption = lengthOf(captionOf(copy));
		const parts = [
			...(copy.title === undefined ? [] : [`title "${copy.title}"`]),
			copy.hook === undefined ? "no hook" : `hook "${copy.hook}"`,
			caption === 0 ? "no caption" : `caption ${caption} characters`,
		];
		return `  ${platform} copy: ${parts.join(", ")}`;
	});

/** The carousel, for `post show`'s text: its slides, and each platform's status and render. */
const carouselLines = (
	post: Post,
	statuses: CarouselStatuses | undefined,
): ReadonlyArray<string> => {
	const carousel = post.carousel;
	if (carousel === undefined || statuses === undefined) return [];
	return [
		`  carousel: ${carousel.slides.length} slides`,
		...carousel.platforms.map((platform) => {
			const render = carousel[platform]?.render;
			const drawn =
				render === undefined
					? ""
					: `, render ${render.id} at ${render.width}×${render.height} in carousel/${platform}/`;
			return `    ${platform}: ${statuses[platform] ?? "written"}${drawn}`;
		}),
	];
};

/** Each recorded cover, for `post show`'s text: its hook, and what changed since it was drawn. */
const coverLines = (covers: typeof CoverStates.Type | undefined): ReadonlyArray<string> =>
	Object.entries(covers ?? {}).map(([platform, cover]) => {
		const stale =
			cover.stale.length === 0
				? ""
				: ` (out of date: ${cover.stale.join(", ")}; cover render --platform ${platform})`;
		return `  ${platform} cover: "${cover.hook}"${stale}`;
	});

/** Each platform the post went up on, with the user's AI label decision, for `post show`'s text. */
const publishedLines = (post: Post): ReadonlyArray<string> => {
	// A post nothing AI made never needed a label, so a missing one isn't worth a word.
	const labelWanted = hasAiParts(aiPartsOf(post));
	return (post.published ?? []).map((entry) => {
		const label =
			entry.aiLabel !== undefined
				? `, AI label ${entry.aiLabel}`
				: labelWanted
					? ", AI label not recorded"
					: "";
		return `  published on ${entry.platform}: ${entry.url}${label}`;
	});
};

/** Where a decision came from, as `post show`'s text says it; nothing for one made before it was recorded. */
const whereFrom = (via: Via | undefined): string =>
	via === undefined ? "" : via === "page" ? " (on the review page)" : " (in the terminal)";

/** The current review, for `post show`'s text: its decision and time, its note, each beat's note. */
const reviewLines = (post: Post): ReadonlyArray<string> => {
	const review = currentReview(post);
	if (review === undefined) return [];
	return [
		`  review: ${review.decision}, ${review.at}${whereFrom(review.via)}`,
		...(review.note === undefined ? [] : [`    note: ${review.note}`]),
		...(review.beatNotes ?? []).map(({ beat, note }) => `    beat ${beat}: ${note}`),
		...(review.notes ?? []).map((note) => `    ${noteLine(note)}`),
	];
};

/** Notes from the review page still waiting for the user's review, for `post show`'s text. */
const waitingLines = (post: Post): ReadonlyArray<string> => {
	const waiting = [...(post.waitingNotes?.draft ?? []), ...(post.waitingNotes?.slides ?? [])];
	return waiting.length === 0
		? []
		: [
				`  ${waiting.length} ${waiting.length === 1 ? "note waits" : "notes wait"} for the user's review`,
			];
};

const PostSummary = Schema.Struct({
	slug: Schema.String,
	stage: Stage,
	title: Schema.optionalKey(Schema.String),
	/** Its brand profile; absent for brand.json. */
	brand: Schema.optionalKey(Schema.String),
	/** Each carousel platform's status, apart from the video's stage. */
	carousel: Schema.optionalKey(CarouselStatuses),
	/** Keys in its post.json that no field takes; commands that change it refuse it until fixed. */
	unknownKeys: Schema.optionalKey(Schema.Array(UnknownKey)),
});

/**
 * A post in a list: from post.json alone, so `post list` reads no other file. A carousel's render
 * counts as matching while its slides are those it was drawn from; `post show` also checks files.
 */
const summary = (post: Post): typeof PostSummary.Type => {
	const carousel = post.carousel;
	const unknownKeys = unknownKeysOf(post);
	return {
		slug: post.slug,
		stage: stageOf(post),
		...(unknownKeys.length === 0 ? {} : { unknownKeys }),
		...(post.brief?.title !== undefined ? { title: post.brief.title } : {}),
		...(post.brand === undefined ? {} : { brand: post.brand }),
		...(carousel === undefined
			? {}
			: {
					carousel: carouselStatusesOf(carousel, (platform) => {
						const render = carousel[platform]?.render;
						return (
							render !== undefined &&
							render.inputHash === carouselInputHash(carousel.slides, render)
						);
					}),
				}),
	};
};

/** The longest slug, the date in front included; the Slug Schema allows no more. */
const MAX_SLUG = 100;

/**
 * The slug `post create` makes from `name`: today's date in front, unless it starts with a date.
 * Checked before any folder is made: a name, a date that exists, and a length that fits.
 */
export const newSlug = (name: string, today: string): Effect.Effect<string, ShortsError> => {
	const nameFix = "Name the post with lowercase letters, digits and dashes, e.g. morning-routine.";
	if (name.replace(DATED, "") === "")
		return Effect.fail(fail("usage", "The post has no name.", nameFix));
	// The YYYY-MM-DD in front.
	const date = DATED.test(name) ? name.slice(0, 10) : undefined;
	if (date !== undefined && !isDay(date)) {
		return Effect.fail(
			fail(
				"usage",
				`"${date}" at the start of "${name}" isn't a date that exists.`,
				"Leave the date out, and today's goes in front; or write a real one, YYYY-MM-DD.",
			),
		);
	}
	const slug = date === undefined ? `${today}-${name}` : name;
	return slug.length > MAX_SLUG
		? Effect.fail(
				fail(
					"usage",
					`A slug holds at most ${MAX_SLUG} characters, the date included; "${slug}" has ${slug.length}.`,
					`Use a name of at most ${MAX_SLUG - today.length - 1} characters.`,
				),
			)
		: Effect.succeed(slug);
};

export const postCreate = defineOperation({
	name: "post_create",
	description:
		"Create a post folder. Today's date goes in front of the slug unless it already starts with a date. With brand, every later command on the post uses that brand profile (brands/<name>/brand.json; brand list shows them) whatever the shell sets; without it, brand.json. A post never changes brand. The result gives the final slug.",
	params: {
		post: p.string("Slug for the post, e.g. morning-routine"),
		title: p.optional(p.string("Working title")),
		notes: p.optional(p.string("Brief: idea, angle, audience, references")),
		brand: p.optional(p.string("Brand profile the post is made for, e.g. north (brand list)")),
		world: p.optional(
			p.string(
				"World its beats use unless one names another (world list); unset: the brand's defaultWorld",
			),
		),
		mode: p.optional(
			p.literals(
				Mode.literals,
				"How the person works on this post: storyteller, creator or explorer; unset: config.json's mode, else creator",
			),
		),
	},
	output: Schema.Struct({
		slug: Schema.String,
		dir: Schema.String,
		mode: Mode,
		/** The brand profile it records; absent for brand.json. */
		brand: Schema.optionalKey(Schema.String),
		/** The world it records: the one asked for, else the brand's default. */
		world: Schema.optionalKey(Schema.String),
		/** The brand's default world has no file, so the post was made without one. */
		worldNote: Schema.optionalKey(Schema.String),
		/** Without a brand while profiles exist: which brand it uses, since it can't change later. */
		brandNote: Schema.optionalKey(Schema.String),
		...NextFields,
	}),
	surface: "cli-and-mcp",
	spends: false,
	hints: { readonly: false, destructive: false, idempotent: false, openWorld: false },
	run: Effect.fn("post_create")(function* (input, ctx) {
		const profile =
			input.brand === undefined
				? undefined
				: yield* profileNamed(ctx, input.brand, (closest) =>
						agentStep("post_create", { ...definedArgs(input), brand: closest }),
					);
		// One clock read, so the slug's date and createdAt agree even at midnight.
		const { at, today } = daysNow(ctx);
		const slug = yield* newSlug(input.post, today);
		const brief = {
			...(input.title !== undefined ? { title: input.title } : {}),
			...(input.notes !== undefined ? { notes: input.notes } : {}),
		};
		const brandNote = profile === undefined ? yield* defaultBrandNote(ctx) : undefined;
		const postCtx = profile === undefined ? ctx : withProfile(ctx, profile);
		const { world, worldNote } = yield* postWorld(postCtx, input.world, (closest) =>
			agentStep("post_create", { ...definedArgs(input), world: closest }),
		);
		// Recorded even when it's the default, so a later change of config.json never changes it.
		const mode = input.mode ?? modeOf(ctx.config);
		const post = yield* createPost(ctx, {
			slug,
			createdAt: at,
			mode,
			...(profile === undefined ? {} : { brand: profile.name }),
			...(world === undefined ? {} : { world }),
			...(Object.keys(brief).length > 0 ? { brief } : {}),
			aiGenerated: true,
		});
		return {
			slug,
			dir: postDir(ctx, slug),
			mode,
			...(profile === undefined ? {} : { brand: profile.name }),
			...(world === undefined ? {} : { world }),
			...(worldNote === undefined ? {} : { worldNote }),
			...(brandNote === undefined ? {} : { brandNote }),
			...(yield* nextOf(postCtx, post)),
		};
	}),
	render: (o) =>
		[
			`Created ${o.slug}${o.brand === undefined ? "" : ` for ${o.brand}`}${o.world === undefined ? "" : ` in ${o.world}`}${o.mode === DEFAULT_MODE ? "" : `, as a ${o.mode}`}`,
			`  ${o.dir}`,
			...(o.brandNote === undefined ? [] : [`! ${o.brandNote}`]),
			...(o.worldNote === undefined ? [] : [`! ${o.worldNote}`]),
			`Next: ${o.next}`,
		].join("\n"),
});

/**
 * The world a new post records: `--world`, refused when there's no such world, else the brand's
 * default. A default with no file is only noted: the brand's setting shouldn't block every post.
 */
const postWorld = (
	ctx: Context,
	asked: string | undefined,
	retry: (closest: WorldName) => NextStep,
) =>
	Effect.gen(function* () {
		if (asked !== undefined) {
			return { world: yield* knownWorld(ctx, asked, retry), worldNote: undefined };
		}
		const defaultWorld = ctx.brand.defaultWorld;
		if (defaultWorld === undefined) return { world: undefined, worldNote: undefined };
		const names = yield* worldNames(ctx);
		return names.includes(defaultWorld)
			? { world: defaultWorld, worldNote: undefined }
			: {
					world: undefined,
					worldNote: `The brand's defaultWorld ${defaultWorld} has no file in ${worldsFolder(ctx)}, so the post has no world; beat set --world gives its beats one.`,
				};
	});

/**
 * A post made without `--brand` while profiles exist: it uses brand.json for good, which is worth
 * saying while it's still empty enough to make again. Only a note: a brands/ folder that can't be
 * read leaves it out, never failing the post.
 */
const defaultBrandNote = (ctx: Context) =>
	Effect.gen(function* () {
		const { names } = yield* (yield* Brands).list(ctx.paths.data);
		if (names.length === 0) return undefined;
		return `It uses brand.json, the default brand. Profiles: ${names.join(", ")}. A post never changes brand, so for one of them, create the post with --brand.`;
	}).pipe(Effect.orElseSucceed(() => undefined));

export const postList = defineOperation({
	name: "post_list",
	description:
		"List posts, newest first, with their stage. Archived posts show only with stage archived.",
	params: {
		stage: p.optional(p.literals(Stage.literals, "Only posts at this stage")),
	},
	output: Schema.Struct({
		posts: Schema.Array(PostSummary),
		/** Posts whose post.json can't be read, whatever the stage asked for, each with its error. */
		unreadable: Schema.optionalKey(
			Schema.Array(Schema.Struct({ slug: Schema.String, error: ErrorReport })),
		),
	}),
	surface: "cli-and-mcp",
	spends: false,
	hints: { readonly: true, destructive: false, idempotent: true, openWorld: false },
	run: (input, ctx) =>
		Effect.map(readPosts(ctx), ({ posts, unreadable }) => ({
			// Named by folder, the name every command takes, even when post.json was copied from another.
			posts: posts
				.map(({ slug, post }) => ({ ...summary(post), slug }))
				// Archived posts show only when asked for by stage.
				.filter((post) =>
					input.stage === undefined ? post.stage !== "archived" : post.stage === input.stage,
				),
			...(unreadable.length === 0
				? {}
				: {
						unreadable: unreadable.map(({ slug, error }) => ({ slug, error: reportOf(error) })),
					}),
		})),
	render: (o) => {
		const posts = o.posts.map((post) =>
			[
				`${post.stage.padEnd(16)} ${post.slug}${post.title ? `  ${post.title}` : ""}`,
				...(post.unknownKeys ?? []).map((key) => `  ! ${unknownKeyLine(key)}`),
			].join("\n"),
		);
		const broken = (o.unreadable ?? []).map(
			({ slug, error }) =>
				`${"can't be read".padEnd(16)} ${slug}\n  ✗ ${error.message.split("\n")[0]}\n  → ${error.fix}`,
		);
		return posts.length === 0 && broken.length === 0
			? "No posts yet. Create one with: post create --post <slug>"
			: [...posts, ...broken].join("\n");
	},
});

const CharacterStateRow = Schema.Struct({
	name: Schema.String,
	beats: Schema.Array(Schema.Int),
	pictures: Schema.Array(Schema.String),
	added: Schema.Int,
	gone: Schema.Int,
});

/** A character's lines: its beats and the pictures it sends, then what approving again changes. */
const characterLines = (
	characters: ReadonlyArray<typeof CharacterStateRow.Type>,
): ReadonlyArray<string> =>
	characters.flatMap(({ name, beats, pictures, added, gone }) => [
		`  character ${name}, beat${beats.length === 1 ? "" : "s"} ${beats.join(", ")}: sends ${pictures.length} picture${pictures.length === 1 ? "" : "s"}`,
		...pictures.map((file) => `    ${file}`),
		...(added === 0
			? []
			: [
					`    ${added} new picture${added === 1 ? "" : "s"} since the approval: approving again sends ${added === 1 ? "it" : "them"} too`,
				]),
		...(gone === 0
			? []
			: [
					`    warning: ${gone} approved picture${gone === 1 ? " is" : "s are"} gone or changed: the user approves again before its images are made`,
				]),
	]);

const WorldStateRow = Schema.Struct({
	name: Schema.String,
	beats: Schema.Array(Schema.Int),
	pictures: Schema.Array(Schema.String),
	/** Why runs on the post stop: its file is gone or broken. */
	problem: Schema.optionalKey(Schema.String),
	/** Beats made with the world's older style or another model: still current. */
	restyled: Schema.Array(Schema.Int),
});

/** A world's lines: its beats and pictures, what's wrong with it, and the beats made before an edit. */
const worldLines = (
	slug: string,
	worlds: ReadonlyArray<typeof WorldStateRow.Type>,
): ReadonlyArray<string> =>
	worlds.flatMap(({ name, beats, pictures, problem, restyled }) => [
		`  world ${name}, beat${beats.length === 1 ? "" : "s"} ${beats.join(", ")}${pictures.length === 0 ? "" : `: ${pictures.length} picture${pictures.length === 1 ? "" : "s"}`}`,
		...pictures.map((file) => `    ${file}`),
		...(problem === undefined ? [] : [`    warning: ${problem}`]),
		...(restyled.length === 0
			? []
			: [
					`    ${beatsCalled(restyled)} ${restyled.length === 1 ? "was" : "were"} made with its older style or another model, and stay${restyled.length === 1 ? "s" : ""} as ${restyled.length === 1 ? "it is" : "they are"}; for the new look: image generate --post ${slug} --beat ${restyled.join(",")} --reroll --dry-run`,
				]),
	]);

/**
 * What a run for beats that name characters needs: a model that takes their pictures, which the
 * default model may not. Which one, and its price, is the user's choice.
 */
const castNote = (cast: ReadonlyArray<{ readonly index: number }>): string =>
	`${beatsCalled(cast.map((beat) => beat.index))} show characters: add model with one that takes reference pictures (models list), after telling the user its price`;

/** One beat in plain words: `beatWords` with the beat's number. */
export const BeatWordsRow = Schema.Struct({
	beat: Schema.Int,
	moment: Schema.optionalKey(Schema.String),
	motion: Schema.String,
	continues: Schema.optionalKey(Schema.String),
});

/** Each beat's plain words, its motion as the draft moves it. */
export const wordsOf = (post: Post): ReadonlyArray<typeof BeatWordsRow.Type> =>
	(post.beats?.items ?? []).map((beat) => ({
		beat: beat.index,
		...beatWords({
			moment: beat.moment,
			motion: motionOf(beat.moment, beat.motion).type,
			clip: beat.clip !== undefined,
			continues: beat.continues,
		}),
	}));

/** "    the opening: quick zoom in": the beats as a storyteller post shows them. */
const plainBeatLines = (post: Post): ReadonlyArray<string> =>
	(post.beats?.items ?? []).map((beat, i) => {
		const words = wordsOf(post)[i];
		// The opening's own name already says it's the hook.
		const what = [
			beat.index === 0 && beat.moment === "hook" ? undefined : words?.moment,
			words?.motion,
			words?.continues,
		]
			.filter((part) => part !== undefined)
			.join(", ");
		return `    ${beatCalled(beat.index)}: ${what}`;
	});

export const postShow = defineOperation({
	name: "post_show",
	description:
		"Show a post's post.json, its stage and the next command to run, and warn (lengthWarnings) when it runs past a platform's limit.",
	params: { post: p.string("Post slug") },
	output: Schema.Struct({
		slug: Schema.String,
		stage: Stage,
		dir: Schema.String,
		/** How the person works on it: storyteller, creator or explorer. */
		mode: Mode,
		/** The post it was forked from (`post fork`), by slug. */
		forkedFrom: Schema.optionalKey(Schema.String),
		/** Each beat in plain words, for an agent to say to someone without film words. */
		words: Schema.optionalKey(Schema.Array(BeatWordsRow)),
		/** How many attempts its history holds; `post history` lists them. */
		attempts: Schema.Int,
		/** Beats whose clip is someone else's video: publishing it is the user's responsibility. */
		clipsFromOthers: Schema.optionalKey(Schema.Array(Schema.Int)),
		/** What AI made, when anything: platforms ask for their AI label on realistic AI content. */
		aiParts: Schema.optionalKey(AiParts),
		/** Where the copy goes over a platform's limits (`copy set` saved it all the same). */
		copyWarnings: Schema.optionalKey(Schema.Array(Schema.String)),
		...LengthWarningsField,
		/** Caption edits made on an earlier transcript: they aren't applied to the new words. */
		staleCaptionEdits: Schema.optionalKey(Schema.Int),
		/** Each carousel platform's status, its files on this machine checked too. */
		carousel: Schema.optionalKey(CarouselStatuses),
		/** Keys in post.json that no field takes; commands that change the post refuse it until fixed. */
		unknownKeys: Schema.optionalKey(Schema.Array(UnknownKey)),
		/** Its brand profile; absent for brand.json. `brandGone` when its file was removed since. */
		brand: Schema.optionalKey(Schema.String),
		brandGone: Schema.optionalKey(Schema.Literal(true)),
		/** Each platform's recorded cover, and why it's out of date (`cover render` again). */
		covers: Schema.optionalKey(CoverStates),
		/** Each character the beats name: the pictures it sends, and what changed since approval. */
		characters: Schema.optionalKey(Schema.Array(CharacterStateRow)),
		/** Each world the beats use: its pictures, and the beats made with its older style. */
		worlds: Schema.optionalKey(Schema.Array(WorldStateRow)),
		...NextFields,
		manifest: Schema.Unknown,
	}),
	surface: "cli-and-mcp",
	spends: false,
	hints: { readonly: true, destructive: false, idempotent: true, openWorld: false },
	run: Effect.fn("post_show")(function* (input, ctx) {
		const post = yield* readPost(ctx, input.post);
		const fromOthers = clipsFromOthers(post.beats?.items ?? []);
		const aiParts = aiPartsOf(post);
		const warnings = warningsOf(post.copy);
		const stale = staleEdits(post.captionEdits, post.transcript?.hash ?? "");
		const unknownKeys = unknownKeysOf(post);
		const fresh = yield* freshnessOf(ctx, post);
		const characters = yield* characterStates(ctx, post);
		const attempts = attemptsOf(yield* readHistory(ctx, post.slug));
		const worlds = yield* worldStates(ctx, post, attempts);
		const words = wordsOf(post);
		return {
			slug: post.slug,
			stage: stageOf(post),
			dir: postDir(ctx, post.slug),
			mode: modeOf(post),
			...(post.forkedFrom === undefined ? {} : { forkedFrom: post.forkedFrom }),
			...(words.length === 0 ? {} : { words }),
			attempts: attempts.length,
			...(fromOthers.length > 0 ? { clipsFromOthers: fromOthers } : {}),
			...(hasAiParts(aiParts) ? { aiParts } : {}),
			...(warnings.length > 0 ? { copyWarnings: warnings } : {}),
			...postLengthWarnings(post),
			...(stale > 0 ? { staleCaptionEdits: stale } : {}),
			...(unknownKeys.length === 0 ? {} : { unknownKeys }),
			...(post.brand === undefined ? {} : { brand: post.brand }),
			...(ctx.brandProfile?.gone ? { brandGone: true as const } : {}),
			...(post.carousel === undefined
				? {}
				: {
						carousel: carouselStatusesOf(
							post.carousel,
							(platform) => fresh.carousel[platform]?.matches ?? false,
						),
					}),
			...(post.covers === undefined ? {} : { covers: yield* coverStates(ctx, post) }),
			...(characters.length === 0 ? {} : { characters }),
			...(worlds.length === 0 ? {} : { worlds }),
			...nextOfFresh(ctx, post, fresh),
			manifest: post,
		};
	}),
	render: (o) => {
		const post = o.manifest as Post;
		const beats = post.beats?.items ?? [];
		const lines = [
			`${o.slug}  (${o.stage})${o.mode === DEFAULT_MODE ? "" : `  ${o.mode}`}`,
			`  ${o.dir}`,
			...(o.forkedFrom === undefined ? [] : [`  forked from ${o.forkedFrom}`]),
			post.audio
				? `  audio: ${post.audio.file}, ${post.audio.durationSec.toFixed(1)} s, ${post.audio.origin}/${post.audio.kind}`
				: "  audio: none",
			post.transcript
				? `  transcript: ${post.transcript.language}, ${post.transcript.provider}`
				: "  transcript: none",
			`  beats: ${beats.length}, prompts ${beats.filter((b) => b.prompt).length}, images ${beats.filter((b) => b.image).length}, clips ${beats.filter((b) => b.clip).length}`,
			...(o.mode === "storyteller" ? plainBeatLines(post) : []),
			...(o.attempts === 0 ? [] : [`  attempts: ${o.attempts} (post history --post ${o.slug})`]),
			...(o.clipsFromOthers === undefined
				? []
				: [
						`  someone else's video on ${o.clipsFromOthers.length === 1 ? "beat" : "beats"} ${o.clipsFromOthers.join(", ")}: publishing it is the user's responsibility`,
					]),
			...(o.aiParts === undefined ? [] : [`  made by AI: ${describeAiParts(o.aiParts)}`]),
			...(o.staleCaptionEdits === undefined
				? []
				: [
						`  ${o.staleCaptionEdits} caption ${o.staleCaptionEdits === 1 ? "edit was" : "edits were"} made on an earlier transcript and ${o.staleCaptionEdits === 1 ? "isn't" : "aren't"} applied`,
					]),
			post.script
				? `  script: ${isScriptApproved(post) ? `approved${whereFrom(post.script.approvedVia)}` : "not approved"}`
				: "  script: none",
			...characterLines(o.characters ?? []),
			...worldLines(o.slug, o.worlds ?? []),
			post.draft ? `  draft: ${post.draft.file}` : "  draft: none",
			...reviewLines(post),
			...waitingLines(post),
			...publishedLines(post),
			...copyLines(post),
			...(o.copyWarnings ?? []).map((warning) => `  warning: ${warning}`),
			...lengthWarningLines(o.lengthWarnings, "  warning: "),
			...(o.unknownKeys ?? []).map((key) => `  warning: ${unknownKeyLine(key)}`),
			...carouselLines(post, o.carousel),
			...coverLines(o.covers),
			`Next: ${o.next}`,
		];
		return lines.join("\n");
	},
});
