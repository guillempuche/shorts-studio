import { describe, expect, it } from "vitest";
import { joinArgs } from "./ffmpeg.ts";

describe("joinArgs", () => {
	it("should join pieces and silences in order, at one format and loudness", () => {
		// GIVEN two pieces of speech with half a second between them
		const args = joinArgs({
			parts: [{ file: "/p/a.mp3" }, { silenceSec: 0.5 }, { file: "/p/b.mp3" }],
			output: "/p/voice.m4a",
			lufs: -14,
		});

		// THEN the silence is its own input, between the pieces
		expect(args.filter((_, i) => args[i - 1] === "-i")).toEqual([
			"/p/a.mp3",
			"anullsrc=r=44100:cl=stereo",
			"/p/b.mp3",
		]);
		expect(args).toContain("0.5");
		// AND all three are joined in order, then set to −14 LUFS
		const graph = args[args.indexOf("-filter_complex") + 1] ?? "";
		expect(graph).toContain("[p0][p1][p2]concat=n=3:v=0:a=1[joined]");
		expect(graph).toContain("loudnorm=I=-14:TP=-1");
		expect(args.at(-1)).toBe("/p/voice.m4a");
	});
});
