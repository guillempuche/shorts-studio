// Creating, listing and showing posts. `post show` always answers "what now?" with `next`, the
// command that moves the post forward, and `nextSteps`, the same steps as data an agent can call.

import { join } from "node:path";
import {
	agentNote,
	agentStep,
	BEAT_ITEM,
	beatsNamed,
	daysNow,
	definedArgs,
	fail,
	isDay,
	NextStep,
	type ShortsError,
	typed,
	userStep,
} from "@shorts-studio/kernel";
import type { Context, PickEffects, WorldName } from "@shorts-studio/manifest";
import {
	AI_LABEL_REMINDER,
	aiPartsOf,
	askToApproveAgain,
	changesSinceApproval,
	createPost,
	currentReview,
	DATED,
	DEFAULT_MODE,
	dateNote,
	decisionStep,
	defineOperation,
	hasAiParts,
	hasCarousel,
	isScriptApproval,
	isScriptApproved,
	knownWorld,
	Mode,
	modeOf,
	noteLine,
	type Post,
	PostPrice,
	PostPrices,
	type PostStatus,
	type Priced,
	p,
	pageFirst,
	postDir,
	postStatusOf,
	publishSoundNote,
	type Stage,
	scriptApprovalStep,
	stageOf,
	unknownKeysFix,
	unknownKeysOf,
	worldNames,
	worldsFolder,
} from "@shorts-studio/manifest";
import { Array as Arr, Effect, Result, Schema } from "effect";
import { Brands } from "../brand/ports.ts";
import type { Budget } from "../ledger.ts";
import { usd } from "../money.ts";
import { notesDirOf } from "../notes-dir.ts";
import { profileNamed, withProfile } from "../post-brand.ts";
import { fetchedBeforeWorlds, withWorldSteps } from "../posts/world-steps.ts";

/** `next` and `nextSteps`, for every output that moves a post on. */
export const NextFields = { next: Schema.String, nextSteps: Schema.Array(NextStep) };

/** `NextFields` for the commands that say the price with the approval step (`withPrice`). */
export const PricedNextFields = { price: Schema.optionalKey(PostPrice), ...NextFields };

/** `n prompt(s)`. */
const prompts = (n: number): string => `${n} prompt${n === 1 ? "" : "s"}`;

/** The beats still waiting for a prompt. An imported image or a clip needs none. */
export const beatsWithoutPrompt = (post: Post): ReadonlyArray<number> =>
	(post.beats?.items ?? [])
		.filter((b) => b.prompt === undefined && b.image?.source !== "imported" && b.clip === undefined)
		.map((b) => b.index);

/**
 * How a post with no audio gets some: read aloud when its script names a voice, made as music when
 * it asks only for music, else imported.
 */
const audioSteps = (post: Post): ReadonlyArray<NextStep> => {
	const thisPost = { post: post.slug };
	const fromScript = audioFromScript(post);
	switch (fromScript?.kind) {
		case "voice":
			return [
				agentStep(
					"audio_voice",
					{ ...thisPost, dryRun: true },
					{ note: "reads the approved script aloud" },
				),
			];
		case "music":
			return [
				agentStep(
					"audio_music",
					{ ...thisPost, seconds: fromScript.seconds, dryRun: true },
					{
						note: fromScript.replacesTrack
							? "music for the script as it is now, as long as the track it replaces"
							: `music for the whole post: choose its length, ${fromScript.seconds} s is a start`,
					},
				),
			];
		case undefined:
			return [
				agentStep("source_import", { ...thisPost, file: "<audio>", origin: "ai", kind: "speech" }),
			];
	}
};

/** Audio made from the script. Music is as long as the track it replaces, or else a length to start from. */
type AudioFromScript =
	| { readonly kind: "voice" }
	| { readonly kind: "music"; readonly seconds: number; readonly replacesTrack: boolean };

/** What the script asks its audio to be made of; undefined when it's the user's to record. */
const audioFromScript = (post: Post): AudioFromScript | undefined => {
	const spoken = post.script?.spoken;
	if (spoken?.voice !== undefined) return { kind: "voice" };
	if (spoken?.music === undefined) return undefined;
	return {
		kind: "music",
		seconds: Math.round(post.audio?.durationSec ?? 30),
		replacesTrack: post.audio !== undefined,
	};
};

/** Whether the user approved the script's text as it is, all that making its audio needs. */
export const isScriptTextApproved = (post: Post): boolean =>
	post.script?.approvedHash !== undefined && post.script.approvedHash === post.script.hash;

/** Whether the post's audio is still to come, or to come again since its script changed. */
export const awaitsAudio = (post: Post): boolean =>
	post.audio === undefined || madeFromAnotherScript(post, post.audio);

/** The audio still to be made from the script; undefined when it stays, or the user records it. */
export const audioToMake = (post: Post): AudioFromScript | undefined =>
	awaitsAudio(post) ? audioFromScript(post) : undefined;

/** The script asks for music under its voice-over, and the post has none for this voice-over. */
export const wantsBed = (post: Post): boolean =>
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

/**
 * How to fix beats whose image request the provider's safety checker flagged, for an error's fix:
 * the same request is skipped, so each needs a new prompt or a new seed.
 */
export const flaggedFix = (slug: string, beats: ReadonlyArray<number>): string =>
	`The image provider's safety checker flagged ${beatsNamed(beats)}. Change the prompt with beat set (a new prompt needs the user's script approve), or reroll: image generate --post ${slug} --beat ${beats.join(",")} --reroll --dry-run`;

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
					`the image provider's safety checker flagged ${beatsNamed(beats)}: ${keptOff(beats)}; the same request isn't sent again`,
				),
				agentStep(
					"beat_set",
					{ post: slug, beats: "<beats>" },
					{
						note: `a new prompt for ${beatsNamed(beats)}, which needs the user's script approve`,
					},
				),
				agentStep(
					"image_generate",
					{ post: slug, beat: beats.join(","), reroll: true, dryRun: true },
					{ or: true },
				),
			];

/** Says a step is about the video, in a post whose carousel could be meant too. */
const asVideo = (post: Post): { readonly what?: "video" } =>
	hasCarousel(post) ? { what: "video" } : {};

/**
 * A `post_publish` step for `platform`. A post with parts made by AI also needs the user's label
 * decision, so the step asks for it and says why. It also says when the video plays someone else's
 * sound: this is the last step before the user posts it.
 */
const publishStep = (post: Post, platform: string, note: string): NextStep => {
	const publishArgs = { post: post.slug, platform, ...asVideo(post), url: "<url>" };
	const soundNote = publishSoundNote(post);
	const withSound = soundNote === undefined ? note : `${note}; ${soundNote}`;
	return hasAiParts(aiPartsOf(post))
		? agentStep(
				"post_publish",
				{ ...publishArgs, aiLabel: "<on|off>" },
				{
					note: `${withSound}; ${AI_LABEL_REMINDER}: ask them, and pass their answer as --ai-label`,
				},
			)
		: agentStep("post_publish", publishArgs, { note: withSound });
};

/**
 * What a finished video leads to: publishing it, then archiving it, unless a carousel is still in
 * progress: archiving would stop it.
 */
const finishedSteps = (
	post: Post,
	stage: Stage,
	carouselInProgress: boolean,
): ReadonlyArray<NextStep> =>
	stage === "final"
		? [publishStep(post, "<platform>", "instagram, tiktok or youtube")]
		: [
				publishStep(post, "<another platform>", "for another platform"),
				statsStep(post),
				...(carouselInProgress
					? []
					: [agentStep("post_archive", { post: post.slug }, { or: true })]),
			];

/** Once the platform shows numbers, a day or more after posting; archiving doesn't stop it. */
const statsStep = (post: Post): NextStep =>
	agentStep(
		"post_stats",
		{ post: post.slug, platform: "<platform>", ...asVideo(post), views: "<views>" },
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
const stepsBeforeDraft = (post: Post, fresh: PostStatus): ReadonlyArray<NextStep> | undefined => {
	const thisPost = { post: post.slug };
	const { audio, beats } = post;
	if (audio === undefined && post.script === undefined) {
		return [
			agentStep(
				"source_import",
				{ ...thisPost, file: "<audio-or-video>", origin: "mine", kind: "speech" },
				{
					// The question, not the download command: an agent that sees a command passes it on, and
					// most people have no terminal.
					note: `for a link to a reel or TikTok they like, first ask what they liked; ${
						modeOf(post) === "storyteller"
							? "its very sound they add in the app when posting, since here the draft is the finished video"
							: "for its very sound, import the file they saved, with origin others"
					}`,
				},
			),
			agentStep("script_set", { ...thisPost, text: "<script>" }, { or: true }),
		];
	}
	// AI audio of an earlier script is made again, once the user approves the script as it is.
	if (madeFromAnotherScript(post, audio)) {
		return post.script?.approvedHash === post.script?.hash
			? audioSteps(post)
			: [scriptApprovalStep(post.slug, "it changed since its audio was made")];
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
		const withoutPrompt = beatsWithoutPrompt(post);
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
		const why = changed.length === 0 ? undefined : `changed since approval: ${changed.join(", ")}`;
		return [scriptApprovalStep(post.slug, why)];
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
	// Any stale clip stops here, even one whose beat is gone (it then gives no step).
	if (fresh.clips.length > 0) {
		return fresh.clipProblems.map(({ what, fix }) => agentNote(`${what}: ${fix}`));
	}
	const flagged = fresh.images.filter((image) => image.flagged === true).map(({ beat }) => beat);
	const toImport = fresh.images.filter((image) => image.imported && image.why === "file-gone");
	// A flagged beat's own request is skipped by a plain run, so it needs a new prompt or seed first.
	const needsWork = fresh.images.filter(
		(image) => image.flagged !== true && !(image.imported && image.why === "file-gone"),
	);
	if (flagged.length > 0 || needsWork.length > 0 || toImport.length > 0) {
		const toRedo = [...flagged, ...needsWork.map(({ beat }) => beat)];
		const toFetch = fetchedBeforeWorlds(fresh, toRedo);
		const toMake = needsWork.filter(({ beat }) => !toFetch.includes(beat));
		// A dry run first, so the user sees the estimate; its own next step is the real run. It
		// names the beats only while some beat has a usable image, so the rest aren't planned.
		const makesEveryBeat = toMake.length === (beats?.items.length ?? 0);
		const beatList = toMake.map((image) => image.beat).join(",");
		const cast = (beats?.items ?? []).filter(
			(beat) =>
				(beat.characters ?? []).length > 0 && toMake.some((image) => image.beat === beat.index),
		);
		return [
			...(toFetch.length === 0
				? []
				: [
						agentStep(
							"image_generate",
							{ ...thisPost, beat: toFetch.join(","), dryRun: true },
							{ note: "fetches images already paid for, at no cost" },
						),
					]),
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

const openingOf = (post: Post) => post.beats?.items.find((beat) => beat.index === 0);

/**
 * Whether a storyteller's look is still open. Not for a fork, which carries its source's look, nor
 * for a post whose opening already has an image.
 */
export const lookIsOpen = (post: Post): boolean =>
	modeOf(post) === "storyteller" &&
	post.lookPicked === undefined &&
	post.forkedFrom === undefined &&
	openingOf(post)?.image === undefined;

/** Whether a storyteller picks a look next, before anything else is drawn: the opening has its prompt. */
export const lookNotPicked = (post: Post): boolean =>
	lookIsOpen(post) && openingOf(post)?.prompt !== undefined;

/** A storyteller's look: offered first, as a dry run, then picked by the user. */
const lookSteps = (post: Post, fresh: PostStatus): ReadonlyArray<NextStep> | undefined => {
	if (!lookNotPicked(post)) return undefined;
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
	return [pickLookStep(post, fresh.pickEffects, fresh.offeredWorlds)];
};

/** "dream", "dream or ink", "daylight, dream or ink". */
const eitherOf = (names: ReadonlyArray<string>): string =>
	names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} or ${names.at(-1)}`;

/**
 * What a pick with these effects undoes in `post`, a short sentence each: the script's approval,
 * and pictures already paid for. Empty when it undoes nothing.
 */
export const pickCosts = (
	post: Post,
	{ unapproves, redraws, ownWorld }: PickEffects,
): ReadonlyArray<string> => {
	if (unapproves.length === 0 && redraws.length === 0) return [];
	return [
		post.world === undefined
			? "The post has no look yet."
			: `The post's look is ${post.world} now.`,
		...(unapproves.length === 0
			? []
			: [`Picking ${eitherOf(unapproves)} needs the script approved again.`]),
		...redraws.map(
			({ worlds, beats }) =>
				`Picking ${eitherOf(worlds)} draws the picture${beats.length === 1 ? "" : "s"} of ${beatsNamed(beats)} again, at a new cost.`,
		),
		...(ownWorld.length === 0
			? []
			: [
					`${beatsNamed(ownWorld).replace(/^b/u, "B")} keep${ownWorld.length === 1 ? "s its" : " their"} own look.`,
				]),
	];
};

/**
 * The user's pick among the looks of `worlds`, in the order they were shown, or of `earlier`, still
 * on offer from before.
 */
export const pickLookStep = (
	post: Post,
	effects: PickEffects,
	worlds: ReadonlyArray<string>,
	earlier: ReadonlyArray<string> = [],
): NextStep => {
	const looks = [
		...(worlds.length === 0 ? [] : [worlds.join(", ")]),
		...(earlier.length === 0 ? [] : [`from before: ${earlier.join(", ")}`]),
	].join("; ");
	const costs = pickCosts(post, effects);
	return decisionStep(
		`world pick --post ${post.slug} --name <world>`,
		`the looks for the opening are ${looks}${costs.length === 0 ? "" : `. ${costs.join(" ")}`}`,
	);
};

/**
 * After a rejection the user chooses, and the agent archives the post only if that's their choice.
 * A carousel in progress doesn't take the choice away, but archiving stops it, so they're told.
 */
const rejectedSteps = (slug: string, carouselInProgress: boolean): ReadonlyArray<NextStep> => [
	userStep(
		undefined,
		`the user rejected the draft: ask them whether to rework the post or archive it${carouselInProgress ? ", which stops work on its carousel too" : ""}`,
	),
	agentStep("post_archive", { post: slug }, { note: "only if the user chose to archive it" }),
];

/** The user's evening check of the draft. */
const reviewStep = (post: Post): NextStep =>
	decisionStep(`post review --post ${post.slug} --decision <decision>`);

/**
 * Whether the post may be done with its carousel: it's up everywhere it's for, and no video was
 * made. Pictures made here need a script and beats, so having those doesn't mean a video is wanted.
 */
const mayEndWithCarousel = (post: Post, fresh: PostStatus): boolean =>
	(post.publishedCarousels ?? []).length > 0 &&
	!fresh.carouselInProgress &&
	post.draft === undefined &&
	post.final === undefined &&
	(post.published ?? []).length === 0;

/**
 * What to do next, given what's recorded and `fresh`, whether each output still matches the
 * post's own inputs: the video's steps, then each platform's carousel steps. A post that's only a
 * carousel gets only those. Nothing finished is offered for archiving while a carousel is still in
 * progress.
 */
export const nextStepsOf = (post: Post, fresh: PostStatus): ReadonlyArray<NextStep> => {
	if (stageOf(post) === "archived") return [];
	const carousel = fresh.carouselSteps;
	if (fresh.carouselOnly) {
		return stageOf(post) === "posted" && !fresh.carouselInProgress
			? [...carousel, agentStep("post_archive", { post: post.slug }, { or: true })]
			: carousel;
	}
	const steps = [...withWorldSteps(post, fresh, videoStepsOf(post, fresh)), ...carousel];
	if (!mayEndWithCarousel(post, fresh)) return steps;
	return [
		userStep(
			undefined,
			"the carousel is posted: ask the user whether they want a video of it too, unless they've already said. The video's steps below are only for a yes",
		),
		...steps,
		agentStep(
			"post_archive",
			{ post: post.slug },
			{ note: "only if the user doesn't want a video too" },
		),
	];
};

/**
 * The video's next steps. The first gap from the top wins; approvals and reviews are the user's.
 */
const videoStepsOf = (post: Post, fresh: PostStatus): ReadonlyArray<NextStep> => {
	const stage = stageOf(post);
	// The video is finished, so nothing upstream matters any more.
	if (stage === "final" || stage === "posted") {
		return finishedSteps(post, stage, fresh.carouselInProgress);
	}
	const thisPost = { post: post.slug };
	const notes = stage === "needs-fix" ? reviewNotes(post) : [];
	const before = stepsBeforeDraft(post, fresh);
	if (before !== undefined) return [...notes, ...before];
	switch (stage) {
		// A new look alone renders the draft before the review, and for a fix (the look may be
		// the fix); otherwise a render would clear the user's decision.
		case "draft":
			return fresh.draft === "stale" || fresh.draft === "look"
				? [agentStep("draft_render", thisPost), reviewStep(post)]
				: [reviewStep(post)];
		// Until a fix changes the draft's inputs, rendering would do nothing: the notes come first.
		case "needs-fix":
			return fresh.draft === "stale" || (fresh.draft === "look" && !fresh.keepsReviewedDraft)
				? [...notes, agentStep("draft_render", thisPost)]
				: [
						...notes,
						agentNote(
							`once the fixes are made, render the draft again: draft render --post ${post.slug}`,
						),
					];
		case "rejected":
			return fresh.draft === "stale" && fresh.canJudgeDraft
				? [agentStep("draft_render", thisPost), reviewStep(post)]
				: rejectedSteps(post.slug, fresh.carouselInProgress);
		case "approved": {
			// The user approved it, so it isn't rendered and reviewed again while a world can't be read.
			const draftStands = fresh.exportMatches || !fresh.canJudgeDraft;
			// A storyteller's draft is the finished video: no editing in CapCut.
			if (modeOf(post) === "storyteller" && draftStands) {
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
			return draftStands
				? [
						agentStep("capcut_export", thisPost),
						polishStep(post),
						agentStep("post_finalize", { ...thisPost, file: "<final.mp4>" }),
					]
				: [agentStep("draft_render", thisPost), reviewStep(post)];
		}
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

/** What a post's next steps leave out. */
interface NextOptions {
	/** After the CapCut export the steps start at polishing: exporting again isn't a step. */
	readonly exported?: boolean;
	/** After the note export the note is current, so writing it again isn't a step. */
	readonly noted?: boolean;
	/** The review page shows them, so they don't send its reader to the review page. */
	readonly onPage?: boolean;
}

/** `next` and `nextSteps` for a post, as every output that moves a post on returns them. */
export const nextOf = (ctx: Context, post: Post, options: NextOptions = {}) =>
	Effect.flatMap(postStatusOf(ctx, post), (status) => nextOfFresh(ctx, post, status, options));

/** `nextOf` with the post's freshness already worked out, for a command that shows it too. */
export const nextOfFresh = Effect.fnUntraced(function* (
	ctx: Context,
	post: Post,
	fresh: PostStatus,
	options: NextOptions = {},
) {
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
	const left = steps.filter((step) => !done.includes(step.tool ?? ""));
	return nextFields(options.onPage ? left : yield* pageFirst(ctx, post, left));
});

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

/** `; `-separated, so a part's own commas stay inside it. */
const listed = (parts: ReadonlyArray<string>): string => parts.join("; ");

const inBrackets = (note: string | undefined): string => (note === undefined ? "" : ` (${note})`);

const withoutFullStop = (sentence: string): string => sentence.replace(/\.$/u, "");

/** `about $0.75 for 10 pictures with nano-banana-3`. */
const pricedNow = ({ what, usd: cost, note }: Priced): string =>
	`about ${usd(cost)} for ${what}${inBrackets(note)}`;

/** `music under the voice-over, about $0.15 a minute`. */
const pricedLater = ({ what, usd: cost, per, note }: Priced): string =>
	`${what}, about ${usd(cost)}${per === undefined ? "" : ` ${per}`}${inBrackets(note)}`;

/** What the approval step says of the price, in sentences the agent can say to the user. */
const priceWords = (price: PostPrice, hasStepsBefore: boolean): string => {
	if ("problem" in price) {
		return hasStepsBefore
			? "Ask for it once the price is known: the steps before this one fix what keeps it unknown."
			: `Its price can't be worked out yet: ${withoutFullStop(price.problem)}.`;
	}
	const { now, later, fits } = price;
	const cannotPay = `can't go ahead now: ${withoutFullStop(price.why ?? "it doesn't fit their spending limits")}`;
	const nowWords = (): string => {
		if (now.length === 0) {
			const nothing = `Nothing is left to pay for${later.length === 0 ? "" : " yet"}`;
			return fits ? `${nothing}.` : `${nothing}, but it ${cannotPay}.`;
		}

		const total = now.length === 1 ? "" : `; ${usd(price.usd)} in all`;
		return `First tell them the price: ${listed(now.map(pricedNow))}${total}, ${fits ? "within their spending limits" : `which ${cannotPay}`}.`;
	};

	return later.length === 0
		? nowWords()
		: `${nowWords()} Not in that yet: ${listed(later.map(pricedLater))}.`;
};

const APPROVING_IS_FREE =
	"Approving spends nothing: before each payment, show its price again and ask, since the story may have changed.";

/**
 * `steps` with `said`, if anything, in the first that asks the user to approve the script: the
 * terminal's step after the review page's is the same request. Approving isn't a yes to paying, so
 * it says that too.
 */
const sayWithApproval = (steps: ReadonlyArray<NextStep>, said?: string): ReadonlyArray<NextStep> =>
	steps.map((step) =>
		isScriptApproval(step) && step.or !== true
			? {
					...step,
					note: [`${step.note ?? "the user's decision"}.`, said, APPROVING_IS_FREE]
						.filter((part) => part !== undefined)
						.join(" "),
				}
			: step,
	);

/**
 * `next` with the price in the step that asks the user to approve the script, and as data. In front
 * go the steps that let it be worked out or paid. Only that step gets a price, so a post past it, or
 * one that waits for something else first, has none.
 */
export const withPrice = Effect.fnUntraced(function* (
	ctx: Context,
	post: Post,
	next: { readonly next: string; readonly nextSteps: ReadonlyArray<NextStep> },
) {
	if (!next.nextSteps.some(isScriptApproval)) return next;
	const { price, stepsBefore } = yield* PostPrices.use((prices) => prices.of(ctx, post));
	const said = priceWords(price, stepsBefore.length > 0);
	return {
		price,
		...nextFields(
			// What stops the price may be what stops the approval too: a script.md to save again.
			Arr.dedupeWith(
				[...stepsBefore, ...sayWithApproval(next.nextSteps, said)],
				(a, b) => a.by === "agent" && a.tool === "script_set" && a.cli === b.cli,
			),
		),
	};
});

/**
 * Who clears what stops a dry run: the user first, whatever it is, since an agent may neither
 * fix the user's settings, set a key, nor decide about a cap. After a settings fix, the agent's
 * `config_check` lists any setting still in the way.
 */
export const clearTheWay = (budget: Budget): ReadonlyArray<NextStep> => {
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

/**
 * What follows a dry run that priced a post its real run would refuse: the user's step for what
 * else stops it, so they know before they approve, then the post's own steps, which lead to the
 * approval. Never the paid run, nor the free fetch of images paid for: both need the approval.
 */
export const nextBeforeApproval = Effect.fnUntraced(function* (
	ctx: Context,
	post: Post,
	budget: Budget | undefined,
	/** Only a voice or a reference picture changed since the approval, which the post's own steps don't see. */
	onlyMediaChanged: boolean,
) {
	const ownSteps = onlyMediaChanged
		? (yield* askToApproveAgain(ctx, post, "see what changed", "once you've told them the price"))
				.nextSteps
		: (yield* nextOf(ctx, post)).nextSteps;
	return nextFields([
		...(budget === undefined || budget.fits ? [] : clearTheWay(budget)),
		...sayWithApproval(ownSteps),
	]);
});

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
		const nextSteps = yield* pageFirst(ctx, post, [reviewStep(post)]);
		const [first] = nextSteps;
		const reviewCommand = typed(`post review --post ${slug} --decision <decision>`);
		return yield* fail(
			"needs-approval",
			`${slug}'s draft waits for the user's review, so ${command} can't run yet.`,
			first?.by === "agent"
				? `Ask the user to watch the draft and decide. Start the review page and send them its address (${first.cli}), or they decide in their own terminal: ${reviewCommand}`
				: `Ask the user to watch the draft, then decide in their own terminal: ${reviewCommand}`,
			nextSteps,
		);
	}
	if (review.decision === "reject") {
		const { carouselInProgress } = yield* postStatusOf(ctx, post);
		return yield* fail(
			"needs-approval",
			`The user rejected ${slug}'s draft, so ${command} can't run.`,
			`Ask the user whether to rework the post or archive it. Only if they choose to archive it, run: post archive --post ${slug}`,
			rejectedSteps(slug, carouselInProgress),
		);
	}
	const notes = reviewNotes(post).map((step) => step.note ?? "");
	const render = withWorldSteps(post, yield* postStatusOf(ctx, post), [
		agentStep("draft_render", { post: slug }),
	]);
	return yield* fail(
		"conflict",
		`The user asked for fixes to ${slug}'s draft, so ${command} can't run yet.`,
		`${notes.length === 0 ? "Make the fixes" : `Make the fixes: ${notes.join("; ")}`}. Then ${nextText(render)}; the user reviews the new draft.`,
		[...reviewNotes(post), ...render],
	);
});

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
		/** Today's date went in front of the name given: whether later commands can leave it out. */
		dateNote: Schema.optionalKey(Schema.String),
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
		// Before the post is made, so it doesn't count itself.
		const dated = yield* dateNote(ctx, input.post, slug);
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
			...(dated === undefined ? {} : { dateNote: dated }),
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
			...(o.dateNote === undefined ? [] : [`  ${o.dateNote}`]),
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

/**
 * What a run for beats that name characters needs: a model that takes their pictures, which the
 * default model may not. Which one, and its price, is the user's choice.
 */
const castNote = (cast: ReadonlyArray<{ readonly index: number }>): string =>
	`${beatsNamed(cast.map((beat) => beat.index))} show characters: add model with one that takes reference pictures (models list), after telling the user its price`;
