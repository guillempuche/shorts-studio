import type { RenderBeat } from "@shorts-studio/domain/render/numbers";
import { DEFAULT_MOTION } from "@shorts-studio/domain/story/numbers";
import { describe, expect, it } from "vitest";
import { extensionsOf, gradeFilters, inRanges, worldLookStatements } from "./ffmpeg-looks.ts";
import { renderArgs } from "./ffmpeg-render.ts";

/** Image beats of `seconds` each, in a row, each with its own world look. */
const beatsOf = (
	...looks: ReadonlyArray<Pick<RenderBeat, "finish" | "cut"> & { seconds?: number }>
): ReadonlyArray<RenderBeat> => {
	let start = 0;
	return looks.map(({ seconds = 2, ...look }, i) => {
		const beat = {
			start,
			end: start + seconds,
			image: `b${i}.jpg`,
			motion: DEFAULT_MOTION,
			...look,
		};
		start += seconds;
		return beat;
	});
};

const filterOf = (args: ReadonlyArray<string>): string =>
	args[args.indexOf("-filter_complex") + 1] ?? "";

describe("extensionsOf", () => {
	it("should draw a beat on for 9 frames only when the next beat crossfades in", () => {
		// GIVEN beats where the second crossfades in and the third dips
		const beats = beatsOf({}, { cut: "crossfade" }, { cut: "dip-white" });

		// WHEN the extensions are worked out
		// THEN only the first beat runs on
		expect(extensionsOf(beats)).toEqual([9, 0, 0]);
	});
});

describe("inRanges", () => {
	it("should be one between for a range, and a balanced tree for several", () => {
		// GIVEN one range, and four
		const four = [
			{ from: 0, to: 9 },
			{ from: 20, to: 29 },
			{ from: 40, to: 49 },
			{ from: 60, to: 69 },
		];

		// WHEN each is written as an expression
		// THEN one is a plain between, and four split on the third range's start, two deep
		expect(inRanges([{ from: 3, to: 5 }], "n")).toBe("between(n,3,5)");
		expect(inRanges(four, "n")).toBe(
			"if(lt(n,40),if(lt(n,20),between(n,0,9),between(n,20,29)),if(lt(n,60),between(n,40,49),between(n,60,69)))",
		);
	});
});

describe("gradeFilters", () => {
	it("should draw every grade with yuv filters only, and neutral with none", () => {
		// GIVEN every grade
		// WHEN each one's filters are built
		// THEN none uses a filter that converts the frame to RGB, and neutral draws nothing
		const all = (["warm-film", "cool", "faded", "mono"] as const).flatMap(gradeFilters);
		expect(all.every((filter) => /^(eq|lutyuv)=/u.test(filter))).toBe(true);
		expect(gradeFilters("neutral")).toEqual([]);
		expect(gradeFilters("warm-film")).toEqual([
			"eq=contrast=1.04:saturation=0.92",
			"lutyuv=u=val-5:v=val+7",
		]);
	});
});

describe("worldLookStatements", () => {
	it("should leave a draft without finishes or cuts as it was", () => {
		// GIVEN beats with no look, and one with only a crossfade into beat 0
		// WHEN their look is built
		// THEN there is none
		expect(worldLookStatements(beatsOf({}, {}), "[vlong]", "[vcat]")).toBeUndefined();
		expect(worldLookStatements(beatsOf({ cut: "crossfade" }), "[vlong]", "[vcat]")).toBeUndefined();
	});

	it("should grade two beats of the same world with one filter, over their frames only", () => {
		// GIVEN beats 0 and 2 in mono, beat 1 ungraded, 60 frames each
		const beats = beatsOf({ finish: { grade: "mono" } }, {}, { finish: { grade: "mono" } });

		// WHEN their look is built
		const [chain] = worldLookStatements(beats, "[vlong]", "[vcat]") ?? [];

		// THEN one eq runs over frames 0–59 and 120–179, from the joined beats to the draft
		expect(chain).toBe(
			"[vlong]eq=contrast=1.06:saturation=0:enable='if(lt(n,120),between(n,0,59),between(n,120,179))'[vcat]",
		);
	});

	it("should grade a beat's frames drawn on under a crossfade with its own grade", () => {
		// GIVEN a warm beat, then a beat crossfading in
		const beats = beatsOf({ finish: { grade: "warm-film" } }, { cut: "crossfade" });

		// WHEN their look is built
		const statements = worldLookStatements(beats, "[vlong]", "[vcat]") ?? [];

		// THEN the grade covers the warm beat's 60 frames and its 9 under the crossfade
		expect(statements[0]).toContain("between(n,0,68)");
	});

	it("should crossfade from the incoming beat's first frame, folding the stream back to the draft's frames", () => {
		// GIVEN two 2 s beats, the second crossfading in
		const beats = beatsOf({}, { cut: "crossfade" });

		// WHEN their look is built
		const graph = (worldLookStatements(beats, "[vlong]", "[vcat]") ?? []).join(";");

		// THEN the outgoing beat's frames 60–68 leave the main picture, the incoming head 69–77
		// leaves the tail, and the blend runs over the draft's frames 60–68 of 120
		expect(graph).toContain("[xm]select='not(between(n,60,68))',setpts=N[xmain]");
		expect(graph).toContain("[xt]select='not(between(n,69,77))',setpts=N[xtail]");
		expect(graph).toContain("trim=end_frame=120,");
		expect(graph).toContain("[xmain][xtail][xmask]maskedmerge=enable='between(n,60,68)'[vcat]");
		// AND the mask steps the outgoing beat's weight down from 0.9 to 0.1, one value a frame
		expect(graph).toContain("lutyuv=y=230:u=230:v=230:enable='between(n,60,60)'");
		expect(graph).toContain("lutyuv=y=25:u=25:v=25:enable='between(n,68,68)'");
	});

	it("should dip to white over the outgoing beat's last 5 frames and the incoming beat's first 5", () => {
		// GIVEN two 2 s beats, the second dipping in
		const beats = beatsOf({}, { cut: "dip-white" });

		// WHEN their look is built
		const graph = (worldLookStatements(beats, "[vlong]", "[vcat]") ?? []).join(";");

		// THEN white reaches all of frame 59 and is blended over frames 55–64 only
		expect(graph).toContain("lutyuv=y=255:u=255:v=255:enable='between(n,59,59)'");
		expect(graph).toContain("[vlong][dwhite][dmask]maskedmerge=enable='between(n,55,64)'[vcat]");
	});
});

describe("worldLookStatements for a short beat between two dips", () => {
	it("should keep the whiter weight where the dip into it and the dip out of it meet", () => {
		// GIVEN a 0.2 s beat (6 frames) dipped into and out of
		const beats = beatsOf({}, { cut: "dip-white", seconds: 0.2 }, { cut: "dip-white" });

		// WHEN their look is built
		const graph = (worldLookStatements(beats, "[vlong]", "[vcat]") ?? []).join(";");

		// THEN frame 61, second of the short beat, stays at the dip in's 0.67, not the dip out's 0.2
		expect(graph).toMatch(/lutyuv=y=170:u=170:v=170:enable='[^']*61/u);
		expect(graph).not.toMatch(/lutyuv=y=51:u=51:v=51:enable='between\(n,61,61\)'/u);
	});
});

describe("renderArgs with world looks", () => {
	it("should move a still on for 9 frames under a crossfade out, kept within its image", () => {
		// GIVEN a pan, then a beat crossfading in
		const beats: ReadonlyArray<RenderBeat> = [
			{ start: 0, end: 2, image: "b0.jpg", motion: { type: "pan-right", ratePctPerSec: 3 } },
			{ start: 2, end: 4, image: "b1.jpg", motion: DEFAULT_MOTION, cut: "crossfade" },
		];

		// WHEN the draft's arguments are built
		const filter = filterOf(renderArgs(beats, undefined, { kind: "none" }, "out.mp4"));

		// THEN the first still is made for 69 frames, its view clipped to the image's edges
		expect(filter).toContain("d='if(lt(in,1),69,60)'");
		expect(filter).toContain("clip(0.15+0.700000*(on/59),0,1)");
		// AND the joined beats go through the look before the text
		expect(filter).toContain("setpts=N[vlong]");
		expect(filter).toContain("[vcat]null[vout]");
	});

	it("should play a clip on under a crossfade out, holding its last frame if it ends", () => {
		// GIVEN a clip, then a beat crossfading in
		const beats: ReadonlyArray<RenderBeat> = [
			{
				start: 0,
				end: 2,
				clip: { file: "clips/walk.mp4", focus: { x: 0.5, y: 0.5 }, sound: "mute", hold: false },
			},
			{ start: 2, end: 4, image: "b1.jpg", motion: DEFAULT_MOTION, cut: "crossfade" },
		];

		// WHEN the draft's arguments are built
		const args = renderArgs(beats, undefined, { kind: "none" }, "out.mp4");

		// THEN the clip is read 0.3 s longer and padded before it's cut to 69 frames
		expect(args.slice(0, 8)).toContain("2.400");
		expect(filterOf(args)).toContain("[0:v]tpad=stop_mode=clone:stop=9,trim=end_frame=69,");
	});
});
