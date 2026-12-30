// A CapCut desktop project for an approved draft: its timeline (`draft_info.json`, which CapCut
// on Windows calls `draft_content.json`) and `draft_meta_info.json`.
//
// CapCut's project format is unofficial and grows with each version, so every field it writes
// comes from a project it saved (capcut-template.generated.ts, with CapCut's own defaults). The
// schemas name only the fields this module sets: the tracks, their segments and the media they
// play. Every other field passes through as CapCut wrote it.

import { FRAME, frameOf } from "@shorts-studio/manifest";
import { Schema } from "effect";
import { CAPCUT_TEMPLATE } from "./capcut-template.generated.ts";
import type { SrtCue } from "./captions.ts";

/** Keeps the fields a schema doesn't name, as CapCut wrote them. */
const REST = [Schema.Record(Schema.String, Schema.Unknown)] as const;

/** A struct that names `fields` and keeps every other field. */
const openStruct = <const Fields extends Schema.Struct.Fields>(fields: Fields) =>
	Schema.StructWithRest(Schema.Struct(fields), REST);

/** CapCut counts time in microseconds. */
const TimeRange = Schema.Struct({ start: Schema.Int, duration: Schema.Int });

const TrackType = Schema.Literals(["video", "audio", "text"]);
type TrackType = typeof TrackType.Type;

const Segment = openStruct({
	id: Schema.String,
	material_id: Schema.String,
	target_timerange: TimeRange,
	/** Null for text, which has no source to cut from. */
	source_timerange: Schema.NullOr(TimeRange),
	render_index: Schema.Int,
	track_render_index: Schema.Int,
	visible: Schema.Boolean,
	/** The helper materials (speed, canvas…) this segment uses, by id. */
	extra_material_refs: Schema.Array(Schema.String),
});

const Track = openStruct({
	id: Schema.String,
	type: TrackType,
	flag: Schema.Int,
	segments: Schema.Array(Segment),
});

const Material = openStruct({ id: Schema.String });
type Material = typeof Material.Type;

const MediaMaterial = openStruct({
	id: Schema.String,
	type: Schema.String,
	path: Schema.String,
	duration: Schema.Int,
});

const VideoMaterial = openStruct({
	id: Schema.String,
	type: Schema.String,
	path: Schema.String,
	duration: Schema.Int,
	width: Schema.Int,
	height: Schema.Int,
});

/** A caption: its `content` is JSON in a string, the text and its style. */
const TextMaterial = openStruct({ id: Schema.String, type: Schema.String, content: Schema.String });

/** CapCut's lists of materials by kind; the three this module fills are named. */
const Materials = openStruct({
	videos: Schema.Array(VideoMaterial),
	audios: Schema.Array(MediaMaterial),
	texts: Schema.Array(TextMaterial),
});

/** A project's timeline, as `draft_info.json` holds it. */
export const CapcutDraft = openStruct({
	id: Schema.String,
	/** What CapCut checks before it opens a project. */
	version: Schema.Int,
	new_version: Schema.String,
	duration: Schema.Int,
	fps: Schema.Number,
	canvas_config: openStruct({ width: Schema.Int, height: Schema.Int, ratio: Schema.String }),
	platform: openStruct({ app_version: Schema.String, os: Schema.String }),
	tracks: Schema.Array(Track),
	materials: Materials,
});
export type CapcutDraft = typeof CapcutDraft.Type;

/** What CapCut's project list shows: `draft_meta_info.json`. */
export const CapcutMeta = openStruct({
	draft_id: Schema.String,
	draft_name: Schema.String,
	/** Absolute: where the project's folder is, and the folder of all projects. */
	draft_fold_path: Schema.String,
	draft_root_path: Schema.String,
	/** Microseconds since 1970. */
	tm_draft_create: Schema.Int,
	tm_draft_modified: Schema.Int,
	tm_duration: Schema.Int,
});
export type CapcutMeta = typeof CapcutMeta.Type;

const byTrack = <S extends Schema.Top>(schema: S) =>
	Schema.Struct({ video: schema, audio: schema, text: schema });

/** One example of each kind of object, as scripts/capcut-template.ts writes them. */
const CapcutTemplate = Schema.Struct({
	draft: CapcutDraft,
	meta: CapcutMeta,
	tracks: byTrack(openStruct({ id: Schema.String, type: TrackType, flag: Schema.Int })),
	segments: byTrack(Segment),
	materials: Schema.StructWithRest(
		Schema.Struct({ videos: VideoMaterial, audios: MediaMaterial, texts: TextMaterial }),
		[Schema.Record(Schema.String, Material)],
	),
	/** The kinds of helper material each track's segments use, in CapCut's order. */
	refs: byTrack(Schema.Array(Schema.String)),
});

// Strict, as the repo reads its own files: a regenerated template that doesn't fit says every
// problem at once, and a key the schema doesn't name fails instead of being dropped.
const TEMPLATE = Schema.decodeUnknownSync(CapcutTemplate, {
	errors: "all",
	onExcessProperty: "error",
})(CAPCUT_TEMPLATE);

/** A caption's text and its style, the JSON a text material's `content` holds. */
const CaptionContent = Schema.fromJsonString(
	openStruct({
		styles: Schema.Array(openStruct({ range: Schema.Tuple([Schema.Int, Schema.Int]) })),
		text: Schema.String,
	}),
);

const CAPTION_STYLE = Schema.decodeSync(CaptionContent)(TEMPLATE.materials.texts.content).styles[0];

/** The CapCut version the project is written for, as CapCut writes it (`10.0.0-beta5`). */
export const CAPCUT_TARGET = TEMPLATE.draft.platform.app_version;

/** An audio file to put on its own track from 0. */
export interface CapcutAudio {
	readonly path: string;
	readonly seconds: number;
}

/** What goes on the timeline, and where the project will live. */
export interface CapcutTimeline {
	/** The project's name in CapCut, which is also its folder's. */
	readonly name: string;
	/** Where the project's folder will be in CapCut's projects folder, and that folder. */
	readonly folder: string;
	readonly root: string;
	/** Each beat's clip, in order, with exactly the frames it has. */
	readonly clips: ReadonlyArray<{ readonly path: string; readonly frames: number }>;
	readonly voice: CapcutAudio | undefined;
	readonly music: CapcutAudio | undefined;
	readonly captions: ReadonlyArray<SrtCue>;
	/** The styled text alone over every frame. With it, the captions are there but hidden. */
	readonly overlay: string | undefined;
	/** When the project was made, in microseconds since 1970. */
	readonly createdMicros: number;
	/** A new id each call, as CapCut writes them: an uppercase UUID. */
	readonly newId: () => string;
}

const MICROS = 1_000_000;

/**
 * Where frame `frame` starts on CapCut's timeline. Segments start and end on these, so they tile
 * without drift however many beats there are.
 */
const microsAt = (frame: number): number => Math.round((frame * MICROS) / FRAME.fps);

/** How long `frames` frames of a file last, never rounded up past its last frame. */
const fileMicros = (frames: number): number => Math.floor((frames * MICROS) / FRAME.fps);

const fileName = (path: string): string => path.split(/[\\/]/).pop() ?? path;

/** CapCut numbers its captions' render order from here. */
const FIRST_CAPTION_RENDER = 14_001;

/** The overlay's track sets this flag in CapCut's own projects; the main track has 0. */
const OVERLAY_FLAG = 2;

/** The caption's content: CapCut's default style over the whole text. */
const captionContent = (text: string): string =>
	Schema.encodeSync(CaptionContent)({
		// A range counts UTF-16 code units, as JavaScript's length does: an emoji counts two.
		styles: CAPTION_STYLE === undefined ? [] : [{ ...CAPTION_STYLE, range: [0, text.length] }],
		text,
	});

/** The project's draft and meta files, for `timeline`. */
export const capcutProject = (
	timeline: CapcutTimeline,
): { readonly draft: CapcutDraft; readonly meta: CapcutMeta } => {
	const { newId } = timeline;
	// Every material the project uses, by CapCut's kind (`videos`, `speeds`, `canvases`…).
	const materials = new Map<string, Array<Material>>();
	const addMaterial = <M extends Material>(kind: string, material: M): M => {
		const list = materials.get(kind) ?? [];
		list.push(material);
		materials.set(kind, list);
		return material;
	};
	const materialsOf = <M extends Material>(kind: string): ReadonlyArray<M> =>
		(materials.get(kind) ?? []) as ReadonlyArray<M>;

	const tracks: Array<typeof Track.Type> = [];
	const addTrack = (type: TrackType, flag: number, segments: ReadonlyArray<SegmentPlan>) => {
		const trackIndex = tracks.length;
		tracks.push({
			...TEMPLATE.tracks[type],
			id: newId(),
			flag,
			segments: segments.map((plan) => ({
				...TEMPLATE.segments[type],
				id: newId(),
				material_id: plan.material,
				target_timerange: plan.target,
				source_timerange: plan.source,
				render_index: plan.render,
				track_render_index: trackIndex,
				visible: plan.visible,
				// Each segment has its own helpers (speed, canvas…), as CapCut makes them.
				extra_material_refs: TEMPLATE.refs[type].map(
					(kind) => addMaterial(kind, { ...(TEMPLATE.materials[kind] ?? {}), id: newId() }).id,
				),
			})),
		});
	};

	const videoMaterial = (path: string, frames: number) =>
		addMaterial("videos", {
			...TEMPLATE.materials.videos,
			id: newId(),
			local_material_id: newId().toLowerCase(),
			path,
			material_name: fileName(path),
			duration: fileMicros(frames),
			width: FRAME.width,
			height: FRAME.height,
		}).id;

	const totalFrames = timeline.clips.reduce((sum, clip) => sum + clip.frames, 0);
	const totalMicros = microsAt(totalFrames);

	let framesSoFar = 0;
	addTrack(
		"video",
		TEMPLATE.tracks.video.flag,
		timeline.clips.map((clip) => {
			const firstFrame = framesSoFar;
			framesSoFar += clip.frames;
			return {
				material: videoMaterial(clip.path, clip.frames),
				target: {
					start: microsAt(firstFrame),
					duration: microsAt(framesSoFar) - microsAt(firstFrame),
				},
				source: { start: 0, duration: fileMicros(clip.frames) },
				render: 0,
				visible: true,
			};
		}),
	);

	if (timeline.overlay !== undefined) {
		addTrack("video", OVERLAY_FLAG, [
			{
				material: videoMaterial(timeline.overlay, totalFrames),
				target: { start: 0, duration: totalMicros },
				source: { start: 0, duration: fileMicros(totalFrames) },
				render: 1,
				visible: true,
			},
		]);
	}

	// CapCut groups the captions of one SRT import as `import_<milliseconds since 1970>`.
	const groupId = `import_${Math.floor(timeline.createdMicros / 1000)}`;
	const captions = captionSpans(timeline.captions, totalFrames);
	if (captions.length > 0) {
		addTrack(
			"text",
			TEMPLATE.tracks.text.flag,
			captions.map((caption, i) => ({
				material: addMaterial("texts", {
					...TEMPLATE.materials.texts,
					id: newId(),
					group_id: groupId,
					content: captionContent(caption.text),
				}).id,
				target: {
					start: microsAt(caption.from),
					duration: microsAt(caption.to) - microsAt(caption.from),
				},
				source: null,
				render: FIRST_CAPTION_RENDER + i,
				// The overlay draws the styled captions; these stay for editing, or if it shows black.
				visible: timeline.overlay === undefined,
			})),
		);
	}

	for (const audio of [timeline.voice, timeline.music]) {
		if (audio === undefined) continue;
		const fileDurationMicros = Math.round(audio.seconds * MICROS);
		// The voice or music can run past the last clip; the project ends with the clips.
		const playedMicros = Math.min(fileDurationMicros, totalMicros);
		const material = addMaterial("audios", {
			...TEMPLATE.materials.audios,
			id: newId(),
			local_material_id: newId().toLowerCase(),
			music_id: newId().toLowerCase(),
			path: audio.path,
			name: fileName(audio.path),
			duration: fileDurationMicros,
		});
		addTrack("audio", TEMPLATE.tracks.audio.flag, [
			{
				material: material.id,
				target: { start: 0, duration: playedMicros },
				source: { start: 0, duration: playedMicros },
				render: 0,
				visible: true,
			},
		]);
	}

	const draft: CapcutDraft = {
		...TEMPLATE.draft,
		id: newId(),
		duration: totalMicros,
		fps: FRAME.fps,
		canvas_config: {
			...TEMPLATE.draft.canvas_config,
			width: FRAME.width,
			height: FRAME.height,
			ratio: "9:16",
		},
		tracks,
		materials: {
			...TEMPLATE.draft.materials,
			...Object.fromEntries(materials),
			videos: materialsOf("videos"),
			audios: materialsOf("audios"),
			texts: materialsOf("texts"),
		},
	};
	const meta: CapcutMeta = {
		...TEMPLATE.meta,
		draft_id: newId(),
		draft_name: timeline.name,
		draft_fold_path: timeline.folder,
		draft_root_path: timeline.root,
		tm_draft_create: timeline.createdMicros,
		tm_draft_modified: timeline.createdMicros,
		tm_duration: totalMicros,
	};
	return { draft, meta };
};

/** One segment before it's placed on its track. */
interface SegmentPlan {
	readonly material: string;
	readonly target: typeof TimeRange.Type;
	readonly source: typeof TimeRange.Type | null;
	readonly render: number;
	readonly visible: boolean;
}

/**
 * The captions on frames, as the draft shows them: SRT keeps milliseconds, so each one snaps to
 * the frame it falls on, ends with the clips at the latest, and a caption left with no frame goes.
 */
const captionSpans = (cues: ReadonlyArray<SrtCue>, totalFrames: number) =>
	cues.flatMap((cue) => {
		const from = Math.max(0, frameOf(cue.start));
		const to = Math.min(frameOf(cue.end), totalFrames);
		return to > from ? [{ from, to, text: cue.text }] : [];
	});
