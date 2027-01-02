import {
	type ClipBeat,
	type ImageBeat,
	MAX_ZOOM,
	motionAt,
	PUNCH,
} from "@shorts-studio/domain/render/numbers";
import { DEFAULT_MOTION, type Motion } from "@shorts-studio/domain/story/numbers";
import { FRAME, MotionType } from "@shorts-studio/manifest";
import { describe, expect, it } from "vitest";
import {
	byStill,
	cropToFrame,
	motionExpressions,
	movingStills,
	pieceLabels,
} from "./ffmpeg-stills.ts";

/** Evaluates a zoompan expression for one frame, the way ffmpeg would. */
const evaluate = (expression: string, vars: Record<string, number>): number => {
	const js = expression
		.replace(/\bif\(/g, "iff(")
		.replace(/min\(/g, "Math.min(")
		.replace(/\b(on|in|iw|ih|zoom)\b/g, (v) => `vars.${v}`);
	const iff = (cond: number, a: number, b: number) => (cond ? a : b);
	const lt = (a: number, b: number) => (a < b ? 1 : 0);
	return new Function("vars", "iff", "lt", `return ${js};`)(vars, iff, lt) as number;
};

/** How deep `if(`s nest in an expression. */
const ifDepth = (expression: string): number => {
	let depth = 0;
	let deepest = 0;
	const open: boolean[] = [];
	for (let i = 0; i < expression.length; i++) {
		if (expression[i] === "(") {
			const isIf = expression.slice(Math.max(0, i - 2), i) === "if";
			open.push(isIf);
			if (isIf) deepest = Math.max(deepest, ++depth);
		} else if (expression[i] === ")" && open.pop()) depth--;
	}
	return deepest;
};

const image = (start: number, end: number, motion: Motion = DEFAULT_MOTION): ImageBeat => ({
	start,
	end,
	image: `images/${start}.jpg`,
	motion,
});

const clip = (start: number, end: number): ClipBeat => ({
	start,
	end,
	clip: { file: "clips/walk.mp4", focus: { x: 0.5, y: 0.5 }, sound: "mute", hold: false },
});

describe("byStill", () => {
	it("should give each still its own expression, nesting only log₂ of their number deep", () => {
		for (const count of [1, 2, 3, 7, 97, 300]) {
			// GIVEN one expression per still
			const leaves = Array.from({ length: count }, (_, k) => String(k * 10));

			// WHEN they're put in one expression
			const expression = byStill(leaves);

			// THEN still `in` gets its own, and ffmpeg's nesting limit is never near
			for (let input = 0; input < count; input++) {
				expect(evaluate(expression, { in: input }), `${input}/${count}`).toBe(input * 10);
			}
			expect(ifDepth(expression)).toBeLessThanOrEqual(Math.ceil(Math.log2(count)));
		}
	});

	it("should write an expression every still shares only once", () => {
		// GIVEN three stills that all centre the view
		// WHEN their expressions are put together
		// THEN there's nothing to pick between
		expect(byStill(["ih/2-(ih/zoom/2)", "ih/2-(ih/zoom/2)", "ih/2-(ih/zoom/2)"])).toBe(
			"ih/2-(ih/zoom/2)",
		);
	});
});

describe("movingStills", () => {
	it("should read each still once and move them all with one zoompan, straight to the draft", () => {
		// GIVEN two image beats of 42 and 75 frames
		const beats = [image(0, 1.4), image(1.4, 3.9)];

		// WHEN their filters are built
		const filters = movingStills(beats);

		// THEN each image's first frame is upscaled on its own, as before joining
		expect(filters.slice(0, 2)).toEqual([
			"[0:v]trim=end_frame=1,scale=2496:4448,setsar=1[s0]",
			"[1:v]trim=end_frame=1,scale=2496:4448,setsar=1[s1]",
		]);
		// AND both stills go through one zoompan, each for its own frames, into one piece
		expect(filters).toHaveLength(3);
		expect(filters[2]).toMatch(/^\[s0\]\[s1\]concat=n=2:v=1:a=0,zoompan=/);
		expect(filters[2]).toContain(":d='if(lt(in,1),42,75)':");
		expect(filters[2]).toMatch(/\[v0\]$/);
		expect(filters[2]).not.toContain("split");
		expect(pieceLabels(beats)).toEqual(["[v0]"]);
	});

	it("should hand each stretch of images between clips its own frames of the moving stills", () => {
		// GIVEN an image beat, a clip, two image beats, a clip
		const beats = [image(0, 1), clip(1, 2), image(2, 3), image(3, 3.5), clip(3.5, 4)];

		// WHEN their filters are built
		const filters = movingStills(beats);

		// THEN the moving stills split in two: frames 0–29, then 30–74 (30 and 15 frames)
		expect(filters.find((f) => f.includes("zoompan"))).toMatch(/,split=2\[m0\]\[m2\]$/);
		expect(filters).toContain("[m0]trim=start_frame=0:end_frame=30,setpts=PTS-STARTPTS[v0]");
		expect(filters).toContain("[m2]trim=start_frame=30:end_frame=75,setpts=PTS-STARTPTS[v2]");
		// AND the draft joins them with the clips, in the beats' order
		expect(pieceLabels(beats)).toEqual(["[v0]", "[v1]", "[v2]", "[v4]"]);
	});

	it("should move a later still from its own first frame", () => {
		// GIVEN a 30-frame beat, then a 60-frame push-in
		const push: Motion = { type: "push-slow", ratePctPerSec: 4 };
		const [, , joined] = movingStills([image(0, 1), image(1, 3, push)]);
		const z = /zoompan=z='([^']*)'/.exec(joined ?? "")?.[1] ?? "";

		// WHEN the zoom is read on the push-in's frames 30, 60 and 89 of the moving stills
		// THEN it's the push-in's own zoom on its frames 0, 30 and 59
		const alone = motionExpressions(push, 60).z;
		for (const own of [0, 30, 59]) {
			expect(evaluate(z, { in: 1, on: 30 + own })).toBeCloseTo(evaluate(alone, { on: own }), 12);
		}
	});

	it("should leave a draft of clips alone", () => {
		// GIVEN only clip beats
		const beats = [clip(0, 1), clip(1, 2)];

		// WHEN their filters are built
		// THEN there are no stills, and each clip is its own piece
		expect(movingStills(beats)).toEqual([]);
		expect(pieceLabels(beats)).toEqual(["[v0]", "[v1]"]);
	});
});

describe("motionExpressions", () => {
	it("should never move the view past the image's edges", () => {
		// GIVEN every motion type over a 3-second beat on an upscaled image
		const frames = 3 * FRAME.fps;
		const size = { iw: 2496, ih: 4448 };
		for (const type of MotionType.literals) {
			const motion: Motion = { type, ratePctPerSec: 4 };
			const { z, x, y } = motionExpressions(motion, frames);
			for (const on of [0, Math.floor(frames / 2), frames - 1]) {
				// WHEN the view is worked out for the first, middle and last frame
				const zoom = evaluate(z, { on });
				const left = evaluate(x, { on, zoom, ...size });
				const top = evaluate(y, { on, zoom, ...size });

				// THEN the zoom stays between 1 and the maximum
				expect(zoom, type).toBeGreaterThanOrEqual(1);
				expect(zoom, type).toBeLessThanOrEqual(1 + MAX_ZOOM + 1e-9);
				// AND the view stays inside the image
				expect(left, type).toBeGreaterThanOrEqual(-1e-6);
				expect(left + size.iw / zoom, type).toBeLessThanOrEqual(size.iw + 1e-6);
				expect(top, type).toBeGreaterThanOrEqual(-1e-6);
				expect(top + size.ih / zoom, type).toBeLessThanOrEqual(size.ih + 1e-6);
			}
		}
	});

	it("should keep the expressions drafts were rendered with, so old drafts still match", () => {
		// GIVEN every motion type over a 1-frame and a 3-second beat
		const expressions = Object.fromEntries(
			MotionType.literals.flatMap((type) =>
				[1, 90].map((frames) => [
					`${type}/${frames}`,
					Object.values(motionExpressions({ type, ratePctPerSec: 4 }, frames)).join(" | "),
				]),
			),
		);

		// WHEN they're compared with what earlier versions wrote
		// THEN not a character has changed
		expect(expressions).toEqual({
			"hold/1": "1 | iw/2-(iw/zoom/2) | ih/2-(ih/zoom/2)",
			"hold/90": "1 | iw/2-(iw/zoom/2) | ih/2-(ih/zoom/2)",
			"push-slow/1": "1+0.001333*(on/1) | iw/2-(iw/zoom/2) | ih/2-(ih/zoom/2)",
			"push-slow/90": "1+0.120000*(on/89) | iw/2-(iw/zoom/2) | ih/2-(ih/zoom/2)",
			"push-punch/1": "1+0.120000*min(on/14,1) | iw/2-(iw/zoom/2) | ih/2-(ih/zoom/2)",
			"push-punch/90": "1+0.120000*min(on/14,1) | iw/2-(iw/zoom/2) | ih/2-(ih/zoom/2)",
			"pull-back/1": "1.001333-0.001333*(on/1) | iw/2-(iw/zoom/2) | ih/2-(ih/zoom/2)",
			"pull-back/90": "1.120000-0.120000*(on/89) | iw/2-(iw/zoom/2) | ih/2-(ih/zoom/2)",
			"pan-right/1": "1.080000 | (iw-iw/zoom)*(0.15+0.700000*(on/1)) | ih/2-(ih/zoom/2)",
			"pan-right/90": "1.080000 | (iw-iw/zoom)*(0.15+0.700000*(on/89)) | ih/2-(ih/zoom/2)",
			"pan-left/1": "1.080000 | (iw-iw/zoom)*(0.85+-0.700000*(on/1)) | ih/2-(ih/zoom/2)",
			"pan-left/90": "1.080000 | (iw-iw/zoom)*(0.85+-0.700000*(on/89)) | ih/2-(ih/zoom/2)",
			"drift-up/1": "1.060000 | iw/2-(iw/zoom/2) | (ih-ih/zoom)*(0.85+-0.700000*(on/1))",
			"drift-up/90": "1.060000 | iw/2-(iw/zoom/2) | (ih-ih/zoom)*(0.85+-0.700000*(on/89))",
			"drift-down/1": "1.060000 | iw/2-(iw/zoom/2) | (ih-ih/zoom)*(0.15+0.700000*(on/1))",
			"drift-down/90": "1.060000 | iw/2-(iw/zoom/2) | (ih-ih/zoom)*(0.15+0.700000*(on/89))",
		});
	});

	it("should move the view the way motionAt says, on every frame", () => {
		// GIVEN every motion type over beats of 1, 2, 37 and 90 frames, on an upscaled image
		const size = { iw: 2496, ih: 4448 };
		for (const type of MotionType.literals) {
			for (const frames of [1, 2, 37, 90]) {
				const motion: Motion = { type, ratePctPerSec: 4 };
				const { z, x, y } = motionExpressions(motion, frames);
				for (let on = 0; on < frames; on++) {
					// WHEN ffmpeg's expressions and the domain's motionAt are read for the same frame
					const zoom = evaluate(z, { on });
					const at = motionAt(motion, on, frames);

					// THEN they agree on the zoom and the view's top-left corner, to the 6 decimals ffmpeg gets
					const label = `${type} ${on}/${frames}`;
					expect(zoom, label).toBeCloseTo(at.zoom, 6);
					expect(evaluate(x, { on, zoom, ...size }), label).toBeCloseTo(
						(size.iw - size.iw / zoom) * at.x,
						3,
					);
					expect(evaluate(y, { on, zoom, ...size }), label).toBeCloseTo(
						(size.ih - size.ih / zoom) * at.y,
						3,
					);
				}
			}
		}
	});

	it("should reach a punch-in's zoom within half a second, then hold it", () => {
		// GIVEN a punch-in over a 3-second beat
		const { z } = motionExpressions({ type: "push-punch", ratePctPerSec: 0 }, 90);

		// WHEN its zoom is read at 0.5 s and at the end
		// THEN it has already arrived, and stays
		expect(evaluate(z, { on: 15 })).toBeCloseTo(1 + PUNCH.zoom);
		expect(evaluate(z, { on: 89 })).toBeCloseTo(1 + PUNCH.zoom);
	});
});

describe("cropToFrame", () => {
	/** What ffmpeg's crop takes of a `width`×`height` picture, as it works the filter out. */
	const cropOf = (filter: string, width: number, height: number) => {
		const value = (name: string, vars: Record<string, number>): number => {
			const expression = new RegExp(`\\b${name}='([^']+)'`, "u").exec(filter)?.[1] ?? "";
			const js = expression
				.replace(/\b(max|min|floor)\(/gu, "Math.$1(")
				.replace(/\b(iw|ih|ow|oh)\b/gu, (v) => `vars.${v}`);
			return new Function("vars", `return ${js};`)(vars) as number;
		};
		const input = { iw: width, ih: height };
		const size = { ow: value("w", input), oh: value("h", input) };
		return { ...size, x: value("x", { ...input, ...size }), y: value("y", { ...input, ...size }) };
	};

	it.each([
		["a 4:3 photo", 4032, 3024, { ow: 1700, oh: 3024 }],
		["a square", 1000, 1000, { ow: 562, oh: 1000 }],
		["a tall screenshot", 1170, 2532, { ow: 1170, oh: 2080 }],
		["a picture 3 px wide", 3, 2, { ow: 2, oh: 2 }],
	])("should keep 9:16 of %s, inside it wherever the focus is", (_, width, height, size) => {
		for (const at of [0, 0.5, 1]) {
			// GIVEN a picture and a focus
			// WHEN ffmpeg works out the crop
			const crop = cropOf(cropToFrame({ x: at, y: at }), width, height);

			// THEN it's the part that fills the frame, on even pixels, never past an edge
			expect(crop).toMatchObject(size);
			expect(crop.x % 2).toBe(0);
			expect(crop.y % 2).toBe(0);
			expect(crop.x).toBeGreaterThanOrEqual(0);
			expect(crop.x + crop.ow).toBeLessThanOrEqual(width);
			expect(crop.y + crop.oh).toBeLessThanOrEqual(height);
		}
	});

	it("should touch only the stills that have a focus", () => {
		// GIVEN a 9:16 image, then a photo with a focus
		const beats = [image(0, 1), { ...image(1, 2), focus: { x: 0.2, y: 0.5 } }];

		// WHEN their filters are built, and built again without the focus
		const [first, second, ...rest] = movingStills(beats);
		const [plainFirst, plainSecond, ...plainRest] = movingStills([image(0, 1), image(1, 2)]);

		// THEN the photo is cropped before it's scaled, and nothing else differs
		expect(first).toBe(plainFirst);
		expect(rest).toEqual(plainRest);
		expect(second).toBe(
			plainSecond?.replace("scale=", `${cropToFrame({ x: 0.2, y: 0.5 })},scale=`),
		);
	});
});
