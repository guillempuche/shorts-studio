// `capcut export`: everything needed to rebuild the approved draft in CapCut desktop without
// re-timing a single beat.
//
// CapCut has no import format for a whole timeline, and its project files are an unofficial
// format that breaks between versions. So the hand-off is plain media: one clip per beat, in
// order, with its motion already applied; the audio; the captions as SRT; and a clean draft to
// line the clips up against. CapCut desktop imports SRT; the mobile app can't.
//
// `--project` also writes a CapCut desktop project with all of it on the timeline, as an
// experiment (capcut-project.ts). The plain media is always written first, and a project that
// can't be written is only reported, so the experiment never costs a post its export.

import { copyFileSync, existsSync, mkdirSync, rmSync } from "node:fs";
import { basename, join } from "node:path";
import { MUSIC } from "@shorts-studio/domain/audio/numbers";
import { CAPCUT_TARGET } from "@shorts-studio/domain/capcut-draft";
import { clipsFromOthers } from "@shorts-studio/domain/manifest/beat-clips";
import { FRAME, framesOf } from "@shorts-studio/domain/manifest/numbers";
import type { Beat, Post } from "@shorts-studio/domain/post";
import { cutsOf, type RenderBeat } from "@shorts-studio/domain/render/numbers";
import { shownHook } from "@shorts-studio/domain/text-timeline";
import {
	agentStep,
	fail,
	fileStep,
	MediaTools,
	type NextStep,
	userStep,
	writeFileAtomic,
} from "@shorts-studio/kernel";
import { Effect, Schema } from "effect";
import {
	type CapcutProject,
	type ExportedMedia,
	PROJECT_FOLDER,
	writeCapcutProject,
} from "../capcut-project.ts";
import { clipProblems } from "../clip-problems.ts";
import type { Context } from "../context.ts";
import { beatHintsOf } from "../draft-hints.ts";
import { freshnessOf } from "../manifest/freshness.ts";
import { defineOperation, p, type RunMode } from "../operation.ts";
import { COPY_FILE, postDir, readPost, refuseArchived } from "../post-store.ts";
import { ownInputsMatch } from "../render/freshness.ts";
import { Renderer } from "../render/ports.ts";
import { renderBeatOf } from "../render-beats.ts";
import { type InRenderSlot, withRender } from "../slots.ts";
import { draftText, lookOfText } from "./draft.ts";
import { NextFields, nextFields, nextOf, nextStep, refuseUnapproved } from "./post.ts";

const FOLDER = "capcut";

const OVERLAY_FILE = "text-overlay.mov";

/** Beat `i`'s clip, inside the export folder: numbered from 1 to sort, named by beat from 0. */
const clipFile = (i: number): string =>
	join("clips", `${String(i + 1).padStart(2, "0")}-beat-${String(i).padStart(2, "0")}.mp4`);

/** Beats whose clip is someone else's video, for the README: publishing it is the user's call. */
const othersNote = (beats: ReadonlyArray<number>): ReadonlyArray<string> =>
	beats.length === 0
		? []
		: [
				`Someone else's video: ${beats.length === 1 ? "beat" : "beats"} ${beats.join(", ")}. Publishing it is your responsibility; check you may use it, or replace it.`,
				"",
			];

/**
 * What the clips carry of their worlds' looks, for the README: the finish is baked in, so a
 * CapCut filter on top would grade twice, and each cut other than a hard one is listed by beat,
 * since each clip stands alone and can't hold the crossfade or dip into the next.
 */
const worldLookNote = (
	beats: ReadonlyArray<Beat>,
	renderBeats: ReadonlyArray<RenderBeat>,
): ReadonlyArray<string> => {
	const finished = renderBeats.some((beat) => beat.finish !== undefined);
	const cuts = cutsOf(renderBeats).flatMap((cut, i) => {
		const into = beats[i];
		const from = beats[i - 1];
		if (cut === undefined || into === undefined || from === undefined) return [];
		const how = cut === "crossfade" ? "a 0.3 s crossfade" : "a dip to white";
		return [`- beat ${into.index}: ${how} from beat ${from.index}`];
	});
	return [
		...(finished
			? [
					"The clips already have their worlds' grade, grain and glow: add no CapCut filter on top, or they're graded twice.",
				]
			: []),
		...(cuts.length === 0
			? []
			: [
					"The clips cut hard. The draft cuts into these beats another way, so draft-clean.mp4 differs from the clips there; add a CapCut transition to match it:",
					...cuts,
				]),
		...(finished || cuts.length > 0 ? [""] : []),
	];
};

/** The music under the voice-over, as its own track. */
const MUSIC_FILE = "music.m4a";

/** What the project's timeline holds, as the README names it. */
const projectContents = ({ audio, captions, overlay }: CapcutProject["holds"]): string =>
	[
		"the clips",
		...(audio ? ["audio"] : []),
		...(captions ? ["captions"] : []),
		...(overlay ? ["the styled-caption overlay"] : []),
	]
		.join(", ")
		.replace(/, ([^,]*)$/, " and $1");

/** The experiment first: when it opens, the steps after it are already done. */
const projectNote = (project: CapcutProject | undefined): ReadonlyArray<string> =>
	project === undefined
		? []
		: [
				`CapCut project (an experiment): ${PROJECT_FOLDER}/${basename(project.dir)} has ${projectContents(project.holds)} on the timeline.`,
				`Quit CapCut, copy that folder into ${project.projectsDir ?? "CapCut's projects folder"}, and open CapCut: the project is listed under that name.`,
				`It's written for CapCut ${CAPCUT_TARGET}, in a format CapCut doesn't publish. If it won't open, rebuild the draft with the steps below.`,
				...(project.warning === undefined ? [] : [project.warning]),
				"Exporting again replaces these files, also under a copy you made: copy the new project instead.",
				"",
			];

const instructions = (
	clips: number,
	muted: boolean,
	overlay: boolean,
	fromOthers: ReadonlyArray<number>,
	music: boolean,
	project: CapcutProject | undefined,
	worldLook: ReadonlyArray<string>,
): string =>
	[
		"Rebuilding this draft in CapCut desktop",
		"",
		...othersNote(fromOthers),
		...projectNote(project),
		...worldLook,
		`1. New project, 9:16. Import the ${clips} files in clips/ and drag them onto the timeline in name order.`,
		muted
			? "2. The audio isn't included: it's someone else's. Publish with the platform's in-app sound."
			: `2. Import audio.m4a onto the audio track, starting at 0.${music ? ` Put ${MUSIC_FILE}, the music under the voice, on a track of its own below it, at 0: it's already ${MUSIC.underVoiceLu} LU quieter, so lower it under the voice only where it needs it.` : ""}`,
		"3. Captions: Text > Captions > Import, and choose captions.srt.",
		"4. draft-clean.mp4 is the whole draft without captions: put it on a track below to check timing, then remove it.",
		...(overlay
			? [
					`5. ${OVERLAY_FILE} is the styled captions and hook alone, with transparency: put it on a track above the clips, at 0, instead of importing captions.srt.`,
				]
			: []),
		"",
		COPY_NOTE,
		"",
	].join("\n");

/**
 * Where the text to paste is. `copy set` keeps the post's copy.md current, before or after this
 * export, so the README points to it rather than copying it here, where it would go stale.
 */
const COPY_NOTE = `When posting: each platform's caption and hashtags are in ../${COPY_FILE}, once copy set has written them.`;

/**
 * Whether the export can carry the draft's styled text: only text Takumi drew, and only while it
 * would come out the same, or the overlay wouldn't match the approved draft. The reason when not.
 */
const overlayPlan = Effect.fnUntraced(function* (ctx: Context, post: Post) {
	const drawn = post.draft?.look;
	if (drawn?.text !== "takumi") return { draw: false } as const;
	// A font or layout that can't be used now would read as a changed look; say what's wrong.
	const resolved = yield* draftText(ctx, post).pipe(
		Effect.flatMap((text) => Effect.map(lookOfText(text), (look) => ({ text, look }))),
		Effect.map((ok) => ({ ok }) as const),
		Effect.catch((error) => Effect.succeed({ why: `${error.message} ${error.fix}` } as const)),
	);
	if ("why" in resolved) return { draw: false, why: resolved.why } as const;
	const { text, look: now } = resolved.ok;
	// Music with no hook: Takumi drew nothing, so there's nothing to carry over.
	if (text.groups.length === 0 && shownHook(text.hook) === undefined) {
		return { draw: false } as const;
	}
	if (now.hash === drawn.hash) return { draw: true, text } as const;
	const lookChanged = now.text === drawn.text;
	return {
		draw: false,
		lookChanged,
		why: lookChanged
			? `the caption look (fonts, colours, layout, Takumi's version, or how it orders right-to-left text or fits long words) changed since the draft, so a new overlay wouldn't match it. For one that does, render the draft again (draft render --post ${post.slug} --force), then review it again`
			: `render.text is now ${now.text}, and the draft's text was drawn by ${drawn.text}`,
	} as const;
});

/**
 * How to get an overlay for a draft whose look changed. The user decides first: the draft that's
 * drawn again needs their review again, and the captions can do without the look (captions.srt).
 */
const newOverlaySteps = (slug: string): ReadonlyArray<NextStep> => [
	userStep(
		undefined,
		"ask the user whether they want the styled captions in CapCut: the draft has to be rendered and reviewed again for them. Without them, captions.srt has the words",
	),
	agentStep(
		"draft_render",
		{ post: slug, force: true },
		{
			note: "only if the user wants the styled captions; then they review the new draft, and it's exported again",
		},
	),
];

/**
 * The experiment, after the plain export is whole: a project it couldn't write, even by a bug, is
 * the reason why, never a failed export. An interruption still stops the export.
 */
const projectOrWhyNot = (ctx: Context, media: ExportedMedia) =>
	writeCapcutProject(ctx, media).pipe(
		Effect.catch((error) => Effect.succeed({ why: `${error.message} ${error.fix}` })),
		Effect.catchDefect((defect) =>
			Effect.succeed({
				why: `writing it failed unexpectedly (${String(defect)}). This is a bug: please report it.`,
			}),
		),
	);

/** The output's fields for the experiment: none when it wasn't asked for. */
const projectFields = (project: CapcutProject | { readonly why: string } | undefined) => {
	if (project === undefined) return {};
	if ("why" in project) return { projectLeftOut: project.why };
	return {
		project: project.dir,
		...(project.warning === undefined ? {} : { projectWarning: project.warning }),
	};
};

/**
 * The run itself, under the post's render lock: it reads the post again there, and holds a render
 * slot only while ffmpeg runs.
 */
const runCapcutExport = Effect.fnUntraced(function* (
	input: { readonly post: string; readonly mute: boolean; readonly project: boolean },
	ctx: Context,
	inSlot: InRenderSlot,
) {
	const post = yield* readPost(ctx, input.post);
	yield* refuseArchived(post, "capcut export");
	const beats = post.beats?.items ?? [];
	if (
		post.audio === undefined ||
		post.draft === undefined ||
		beats.some((b) => b.image === undefined && b.clip === undefined)
	) {
		return yield* fail(
			"not-found",
			`${input.post} has no complete draft to export.`,
			yield* nextStep(ctx, post),
		);
	}
	// Checks the review, not the stage, so a post past its final video can still export again.
	yield* refuseUnapproved(ctx, post, "capcut export");
	const media = yield* MediaTools;
	const renderer = yield* Renderer;
	// The clips are rebuilt from the beats as they are now, so they must still be the ones
	// the approved draft was rendered from, with every image and clip file there.
	// A new caption look doesn't count: the export has no burned-in text. The hints do: they're
	// baked into the clips, so a world can't be fixed or changed without a new review.
	const hints = yield* beatHintsOf(ctx, post);
	if (!ownInputsMatch(ctx, post, renderer.videoVersion, hints)) {
		return yield* fail(
			"stale",
			`${input.post}'s audio, transcript, beats, images, clips, hook or its worlds' draft hints changed after the draft was approved, so the export wouldn't match it.`,
			yield* nextStep(ctx, post),
		);
	}
	const freshness = yield* freshnessOf(ctx, post);
	const imagesGone = freshness.images
		.filter((image) => image.why === "file-gone")
		.map((image) => image.beat);
	if (imagesGone.length > 0) {
		return yield* fail(
			"not-found",
			`${input.post} has no image file for ${imagesGone.length === 1 ? "beat" : "beats"} ${imagesGone.join(", ")}, so nothing was exported.`,
			yield* nextStep(ctx, post),
		);
	}
	const clipsGone = clipProblems(
		input.post,
		beats,
		freshness.clips.filter(({ why }) => why === "file-gone"),
	);
	if (clipsGone.length > 0) {
		return yield* fail(
			"not-found",
			`${input.post} can't be exported: ${clipsGone.map(({ what }) => what).join("; ")}.`,
			`To fix it: ${clipsGone.map(({ fix }) => fix).join("; ")}.`,
		);
	}
	const muted = input.mute || post.audio.origin === "others";
	const dir = postDir(ctx, input.post);
	const exportDir = join(dir, FOLDER);
	yield* fileStep(() => {
		rmSync(exportDir, { recursive: true, force: true });
		mkdirSync(join(exportDir, "clips"), { recursive: true });
	}, `Check that ${dir} is writable, then run it again.`);

	// Only --mute silences the clips: the post's audio being someone else's says nothing of them.
	const renderBeats: ReadonlyArray<RenderBeat> = beats.map((b, i) =>
		renderBeatOf(b, input.mute, hints[i]),
	);
	ctx.log(`Exporting ${beats.length} clips…`);
	// Each clip starts at 0 with exactly the frames its beat has in the draft, so the clips
	// laid end to end match the draft frame for frame.
	const clips = Effect.forEach(
		renderBeats,
		(beat, i) =>
			renderer.render({
				cwd: dir,
				beats: [{ ...beat, start: 0, end: framesOf(beat) / FRAME.fps }],
				audio: undefined,
				text: undefined,
				output: join(FOLDER, clipFile(i)),
			}),
		{ discard: true },
	);
	const cleanDraft = renderer.render({
		cwd: dir,
		beats: renderBeats,
		audio: muted ? undefined : post.audio.file,
		music: muted ? undefined : post.music?.file,
		text: undefined,
		output: join(FOLDER, "draft-clean.mp4"),
	});
	const music = !muted && post.music !== undefined ? post.music : undefined;
	const audio = muted
		? Effect.void
		: media
				.copyAudio(dir, post.audio.file, join(FOLDER, "audio.m4a"))
				.pipe(
					Effect.andThen(
						music === undefined
							? Effect.void
							: media.copyAudio(dir, music.file, join(FOLDER, MUSIC_FILE)),
					),
				);
	const overlayChoice = yield* overlayPlan(ctx, post);
	const overlay = overlayChoice.draw
		? renderer
				.renderOverlay({
					cwd: dir,
					text: overlayChoice.text,
					frames: renderBeats.reduce((sum, beat) => sum + framesOf(beat), 0),
					output: join(FOLDER, OVERLAY_FILE),
				})
				.pipe(
					Effect.as<string | undefined>(undefined),
					// A machine without Takumi still exports everything else.
					Effect.catchReason("ShortsError", "MissingTool", (reason) =>
						Effect.succeed(`${reason.message} ${reason.fix}`),
					),
				)
		: Effect.succeed(overlayChoice.why);
	// One slot for every ffmpeg run of the export, the overlay included, never two.
	const overlayLeftOut = yield* inSlot(
		Effect.andThen(clips, cleanDraft).pipe(Effect.andThen(audio), Effect.andThen(overlay)),
	);
	// Copy the captions from the last render, so the SRT matches what was approved.
	yield* Effect.try({
		try: () => copyFileSync(join(dir, "captions.srt"), join(exportDir, "captions.srt")),
		catch: () =>
			fail(
				"not-found",
				"captions.srt is missing.",
				`Render the draft again: draft render --post ${input.post} --force`,
			),
	});
	const withOverlay = overlayChoice.draw && overlayLeftOut === undefined;
	const project = input.project
		? yield* projectOrWhyNot(ctx, {
				slug: input.post,
				out: exportDir,
				clips: renderBeats.map((beat, i) => ({ file: clipFile(i), frames: framesOf(beat) })),
				voice: muted ? undefined : { file: "audio.m4a", seconds: post.audio.durationSec },
				music: music === undefined ? undefined : { file: MUSIC_FILE, seconds: music.durationSec },
				overlay: withOverlay ? OVERLAY_FILE : undefined,
			})
		: undefined;
	const fromOthers = clipsFromOthers(beats);
	const next = yield* nextOf(ctx, post, { exported: true });
	yield* writeFileAtomic(
		join(exportDir, "README.txt"),
		instructions(
			beats.length,
			muted,
			withOverlay,
			fromOthers,
			music !== undefined,
			project !== undefined && "dir" in project ? project : undefined,
			worldLookNote(beats, renderBeats),
		),
	);
	return {
		dir: exportDir,
		clips: beats.length,
		muted,
		...(withOverlay ? { textOverlay: join(exportDir, OVERLAY_FILE) } : {}),
		...(overlayLeftOut === undefined ? {} : { textOverlayLeftOut: overlayLeftOut }),
		...projectFields(project),
		...(fromOthers.length > 0 ? { clipsFromOthers: fromOthers } : {}),
		...(overlayChoice.lookChanged
			? nextFields([...newOverlaySteps(input.post), ...next.nextSteps])
			: next),
	};
});

export const capcutExport = defineOperation({
	name: "capcut_export",
	description:
		"Export an approved draft for CapCut desktop: capcut/clips/ (one clip per beat with its motion, or its cropped video, in order), audio.m4a, music.m4a when there is music under the voice, captions.srt and draft-clean.mp4, and text-overlay.mov (the styled captions) when Takumi drew them and their look hasn't changed since (textOverlayLeftOut says why not). Leaves out audio from someone else's reel (origin others). --mute always leaves the audio out, and every video's own sound. --project, an experiment, also writes a CapCut desktop project in capcut/project/ with all of it on the timeline; CapCut's format isn't published, so the plain export is always written too.",
	params: {
		post: p.string("Post slug"),
		mute: p.boolean("Leave the audio out even if it's yours, and every video's own sound"),
		project: p.boolean(
			`Also write a CapCut desktop project with everything on the timeline (an experiment, for CapCut ${CAPCUT_TARGET})`,
		),
	},
	output: Schema.Struct({
		dir: Schema.String,
		clips: Schema.Int,
		muted: Schema.Boolean,
		/** The styled captions and hook alone, when Takumi drew the draft's text. */
		textOverlay: Schema.optionalKey(Schema.String),
		/** Why a draft whose text Takumi drew has no overlay this time. */
		textOverlayLeftOut: Schema.optionalKey(Schema.String),
		/** Beats whose clip is someone else's video, which the README names too. */
		clipsFromOthers: Schema.optionalKey(Schema.Array(Schema.Int)),
		/** With --project: the CapCut project's folder. */
		project: Schema.optionalKey(Schema.String),
		/** With --project: why there's no project this time. The plain export is whole. */
		projectLeftOut: Schema.optionalKey(Schema.String),
		/** With --project: why the installed CapCut may not open the project. */
		projectWarning: Schema.optionalKey(Schema.String),
		...NextFields,
	}),
	surface: "cli-and-mcp",
	spends: false,
	hints: { readonly: false, destructive: false, idempotent: true, openWorld: false },
	needsFullSlug: (_, post, ctx) =>
		existsSync(join(postDir(ctx, post.slug), FOLDER)) ? "it already has an export" : undefined,
	run: Effect.fn("capcut_export")(function* (input, ctx, mode: RunMode) {
		// Read first outside the lock: a post that isn't there has no folder to lock.
		yield* readPost(ctx, input.post);
		return yield* withRender(ctx, input.post, "capcut export", mode, (inSlot) =>
			runCapcutExport(input, ctx, inSlot),
		);
	}),
	render: (o) =>
		[
			`Exported ${o.clips} clips${o.muted ? " (no audio: use the platform's sound)" : ""} to ${o.dir}`,
			...(o.textOverlay === undefined ? [] : [`Styled captions: ${o.textOverlay}`]),
			...(o.textOverlayLeftOut === undefined
				? []
				: [`No styled-caption overlay: ${o.textOverlayLeftOut}.`]),
			...(o.clipsFromOthers === undefined
				? []
				: [
						`Someone else's video on beats ${o.clipsFromOthers.join(", ")}: publishing it is the user's call.`,
					]),
			...(o.project === undefined ? [] : [`CapCut project (an experiment): ${o.project}`]),
			...(o.projectWarning === undefined ? [] : [`Warning: ${o.projectWarning}`]),
			...(o.projectLeftOut === undefined ? [] : [`No CapCut project: ${o.projectLeftOut}`]),
			"See README.txt there for the CapCut steps.",
			`Next: ${o.next}`,
		].join("\n"),
});
