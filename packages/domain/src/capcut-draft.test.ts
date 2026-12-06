import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Schema } from "effect";
import { describe, expect, it } from "vitest";
import {
	type CapcutDraft,
	type CapcutTimeline,
	capcutProject,
	CapcutDraft as Draft,
} from "./capcut-draft.ts";

/**
 * A project CapCut 10.0.0-beta5 saved: two 2 s clips, the text overlay on a track above, two
 * captions imported from SRT, the voice and the music. Its paths were moved under /posts/My post/
 * and the machine's ids blanked.
 */
const SAMPLE = Schema.decodeUnknownSync(Draft)(
	JSON.parse(
		readFileSync(join(import.meta.dirname, "test", "capcut", "capcut-10-sample.json"), "utf8"),
	),
);

const CAPCUT = "/posts/My post/capcut";

/** Ids that say what made them, so a failing test reads. */
const counter = () => {
	let n = 0;
	return () => `ID-${++n}`;
};

/** The same media as the sample, laid out by this module. */
const sampleTimeline = (changes: Partial<CapcutTimeline> = {}): CapcutTimeline => ({
	name: "my-post-20261206-161500",
	folder: "/CapCut/Projects/my-post-20261206-161500",
	root: "/CapCut/Projects",
	clips: [
		{ path: `${CAPCUT}/clips/01-beat-00.mp4`, frames: 60 },
		{ path: `${CAPCUT}/clips/02-beat-01.mp4`, frames: 60 },
	],
	voice: { path: `${CAPCUT}/audio.m4a`, seconds: 4 },
	music: { path: `${CAPCUT}/music.m4a`, seconds: 4 },
	captions: [
		{ start: 0, end: 2, text: "First caption" },
		{ start: 2, end: 4, text: 'Second caption, "quoted" é' },
	],
	overlay: `${CAPCUT}/text-overlay.mov`,
	createdMicros: 1_796_564_546_243_872,
	newId: counter(),
	...changes,
});

const materialsById = (draft: CapcutDraft) =>
	new Map(
		Object.values(draft.materials)
			.flatMap((list) => (Array.isArray(list) ? list : []))
			.map((material: { id: string }) => [material.id, material as Record<string, unknown>]),
	);

/** What a timeline shows, without ids or the on/off switch: tracks, times and the media played. */
const layoutOf = (draft: CapcutDraft) => {
	const byId = materialsById(draft);
	return draft.tracks.map((track) => ({
		type: track.type,
		flag: track.flag,
		segments: track.segments.map((segment) => {
			const material = byId.get(segment.material_id) ?? {};
			return {
				target: segment.target_timerange,
				source: segment.source_timerange,
				render: [segment.render_index, segment.track_render_index],
				material: [material["type"], material["path"], material["duration"]],
				helpers: segment.extra_material_refs.length,
			};
		}),
	}));
};

const fieldsOf = (value: object): ReadonlyArray<string> => Object.keys(value).sort();

describe("capcutProject", () => {
	it("should lay out the same timeline CapCut made from the same media", () => {
		// GIVEN the media of CapCut's own sample project
		// WHEN this module lays it out
		const { draft } = capcutProject(sampleTimeline());

		// THEN the tracks, times, render order and media match CapCut's
		expect(layoutOf(draft)).toEqual(layoutOf(SAMPLE));
		expect(draft.canvas_config).toMatchObject({ width: 1080, height: 1920, ratio: "9:16" });
		expect(draft.duration).toBe(SAMPLE.duration);
	});

	it("should write every field CapCut writes, for the project and each kind of object", () => {
		// GIVEN the sample's media
		// WHEN this module lays it out
		const { draft } = capcutProject(sampleTimeline());

		// THEN the project, each track, segment and material has the same fields as CapCut's
		expect(fieldsOf(draft)).toEqual(fieldsOf(SAMPLE));
		expect(fieldsOf(draft.materials)).toEqual(fieldsOf(SAMPLE.materials));
		draft.tracks.forEach((track, i) => {
			const theirs = SAMPLE.tracks[i];
			expect(fieldsOf(track)).toEqual(fieldsOf(theirs ?? {}));
			expect(fieldsOf(track.segments[0] ?? {})).toEqual(fieldsOf(theirs?.segments[0] ?? {}));
		});
		const ours = materialsById(draft);
		const theirs = materialsById(SAMPLE);
		const kindsOf = (d: CapcutDraft, byId: Map<string, Record<string, unknown>>) =>
			d.tracks.flatMap((track) =>
				track.segments.flatMap((s) =>
					[s.material_id, ...s.extra_material_refs].map((id) => fieldsOf(byId.get(id) ?? {})),
				),
			);
		expect(kindsOf(draft, ours)).toEqual(kindsOf(SAMPLE, theirs));
	});

	it("should write each caption's text and range in CapCut's default style", () => {
		// GIVEN the sample's captions, one with quotes and an accent
		// WHEN this module lays them out
		const { draft } = capcutProject(sampleTimeline());

		// THEN each caption's content reads as CapCut's own does
		const contents = (d: CapcutDraft) => d.materials.texts.map((text) => JSON.parse(text.content));
		expect(contents(draft)).toEqual(contents(SAMPLE));
	});

	it("should count a caption's range in UTF-16 units, as CapCut does", () => {
		// GIVEN a caption ending in an emoji, two UTF-16 units long
		// WHEN it's laid out
		const { draft } = capcutProject(
			sampleTimeline({ captions: [{ start: 0, end: 1, text: "hi 👋" }] }),
		);

		// THEN its range covers all five units
		const content = JSON.parse(draft.materials.texts[0]?.content ?? "{}");
		expect(content.styles[0].range).toEqual([0, 5]);
		expect(content.text).toBe("hi 👋");
	});

	it("should hide the captions under the overlay, and show them without one", () => {
		// GIVEN the same timeline with and without the overlay
		// WHEN each is laid out
		const withOverlay = capcutProject(sampleTimeline()).draft;
		const without = capcutProject(sampleTimeline({ overlay: undefined })).draft;

		// THEN the captions are hidden only under the overlay
		const captionsShown = (d: CapcutDraft) =>
			d.tracks.filter((t) => t.type === "text").flatMap((t) => t.segments.map((s) => s.visible));
		expect(captionsShown(withOverlay)).toEqual([false, false]);
		expect(captionsShown(without)).toEqual([true, true]);
		// AND without it there's one video track, the clips
		expect(without.tracks.filter((t) => t.type === "video")).toHaveLength(1);
	});

	it("should leave the audio tracks out of a muted export, and the text track with no captions", () => {
		// GIVEN a timeline with no voice, no music and no captions
		// WHEN it's laid out
		const { draft } = capcutProject(
			sampleTimeline({ voice: undefined, music: undefined, captions: [], overlay: undefined }),
		);

		// THEN only the clips' track is there
		expect(draft.tracks.map((t) => t.type)).toEqual(["video"]);
		expect(draft.materials.audios).toEqual([]);
	});

	it("should tile beats of any length end to end, never past their clips' last frame", () => {
		// GIVEN beats of 1, 7, 13 and 1 frames, which don't fall on whole microseconds
		const frames = [1, 7, 13, 1];
		const clips = frames.map((n, i) => ({ path: `${CAPCUT}/clips/${i}.mp4`, frames: n }));

		// WHEN they're laid out
		const { draft } = capcutProject(sampleTimeline({ clips, overlay: undefined, captions: [] }));

		// THEN each starts where the one before ends, and the last ends with the project
		const segments = draft.tracks[0]?.segments ?? [];
		segments.forEach((segment, i) => {
			const before = segments[i - 1]?.target_timerange;
			expect(segment.target_timerange.start).toBe(
				before === undefined ? 0 : before.start + before.duration,
			);
			// AND no segment plays more of its clip than the clip has
			expect(segment.source_timerange?.duration).toBeLessThanOrEqual(
				segment.target_timerange.duration,
			);
		});
		const last = segments.at(-1)?.target_timerange;
		expect((last?.start ?? 0) + (last?.duration ?? 0)).toBe(draft.duration);
		expect(draft.duration).toBe(Math.round((22 * 1_000_000) / 30));
	});

	it("should snap captions to frames, end them with the clips, and drop one with no frame left", () => {
		// GIVEN captions in milliseconds: one inside, one running past the 4 s of clips, one after
		const captions = [
			{ start: 0.016, end: 0.05, text: "snapped" },
			{ start: 3.5, end: 9, text: "cut" },
			{ start: 5, end: 6, text: "gone" },
		];

		// WHEN they're laid out
		const { draft } = capcutProject(sampleTimeline({ captions }));

		// THEN the first covers frames 0–2, the second ends at the clips' end, the third is gone
		const text = draft.tracks.find((t) => t.type === "text");
		expect(text?.segments.map((s) => s.target_timerange)).toEqual([
			{ start: 0, duration: 66_667 },
			{ start: 3_500_000, duration: 500_000 },
		]);
	});

	it("should cut a voice longer than the clips at the clips' end, keeping its file's length", () => {
		// GIVEN a voice of 6.5 s over 4 s of clips
		// WHEN it's laid out
		const { draft } = capcutProject(
			sampleTimeline({ voice: { path: `${CAPCUT}/audio.m4a`, seconds: 6.5 }, music: undefined }),
		);

		// THEN it plays for the 4 s of clips, and its material keeps the file's 6.5 s
		const audio = draft.tracks.find((t) => t.type === "audio")?.segments[0];
		expect(audio?.target_timerange).toEqual({ start: 0, duration: 4_000_000 });
		expect(draft.materials.audios[0]?.duration).toBe(6_500_000);
	});

	it("should name the project and its folder in the meta file", () => {
		// GIVEN a timeline for a project made at a known time
		// WHEN it's laid out
		const { meta } = capcutProject(sampleTimeline());

		// THEN the meta file names it, its folders, its time and its length
		expect(meta).toMatchObject({
			draft_name: "my-post-20261206-161500",
			draft_fold_path: "/CapCut/Projects/my-post-20261206-161500",
			draft_root_path: "/CapCut/Projects",
			tm_draft_create: 1_796_564_546_243_872,
			tm_duration: 4_000_000,
		});
	});

	it("should read back, through its schema, the JSON it writes", () => {
		// GIVEN a project
		const { draft } = capcutProject(sampleTimeline());

		// WHEN it's written as JSON and read back
		const json = Schema.fromJsonString(Draft);
		const back = Schema.decodeUnknownSync(json)(Schema.encodeSync(json)(draft));

		// THEN nothing is lost, CapCut's own fields included
		expect(back).toEqual(draft);
	});
});
