// The board on the review page: each beat's moment, motion, world, continuity and attempts, in
// plain words on a storyteller post and in the CLI's own words, with model and cost, on others.

import type { AttemptLine, Mode } from "@shorts-studio/manifest";
import { mapBeats, type Post } from "@shorts-studio/manifest";
import { describe, expect, it } from "vitest";
import { beatClip } from "../test/clip-tools.ts";
import { boardOf } from "./view.ts";

/** Two beats: an opening that slowly zooms in, and a beat that carries on from it. */
const postIn = (mode: Mode): Post => ({
	manifestVersion: 1,
	slug: "2026-12-12-board",
	createdAt: "2026-12-12T09:00:00.000Z",
	revision: 1,
	mode,
	world: "daylight",
	beats: {
		inputHash: "b",
		items: [
			{
				index: 0,
				start: 0,
				end: 1,
				text: "one",
				moment: "hook",
				motion: "push-slow",
				image: {
					file: "images/beat-00-bbbbbbbbbbbb.jpg",
					hash: "i0",
					inputHash: "h0",
					provider: "fake-images",
					model: "fake-fast",
					seed: 7,
					source: "generated",
					world: "daylight",
					attempt: "bbbbbbbbbbbb",
				},
			},
			{ index: 1, start: 1, end: 3, text: "two", continues: true },
		],
	},
});

/** Two attempts at the opening, the second the one it shows. */
const ATTEMPTS: ReadonlyArray<AttemptLine> = ["aaaaaaaaaaaa", "bbbbbbbbbbbb"].map((id, i) => ({
	type: "attempt",
	id,
	at: `2026-12-12T09:0${i}:00.000Z`,
	job: "image",
	beat: 0,
	source: "generated",
	provider: "fake-images",
	model: "fake-fast",
	seed: 7 + i,
	usd: i === 0 ? 0.01 : 0.0035,
	world: "daylight",
	file: `images/beat-00-${id}.jpg`,
	hash: `i${i}`,
	inputHash: `h${i}`,
}));

describe("the board", () => {
	it("should show a beat with two attempts, the current one marked", () => {
		// GIVEN an opening with two attempts, the second current
		const [opening] = boardOf(postIn("creator"), undefined, ATTEMPTS);

		// THEN both show under the opening, the second marked as current
		expect(opening?.attempts.map((attempt) => [attempt.id, attempt.current])).toEqual([
			["aaaaaaaaaaaa", false],
			["bbbbbbbbbbbb", true],
		]);
	});

	it("should speak plain words and hide model, seed and cost on a storyteller post", () => {
		// GIVEN the same beats on a storyteller and a creator post
		const [plain, plainNext] = boardOf(postIn("storyteller"), undefined, ATTEMPTS);
		const [own, ownNext] = boardOf(postIn("creator"), undefined, ATTEMPTS);

		// THEN the storyteller's opening reads "opening" and "slow zoom in", with no model or cost
		expect([plain?.moment, plain?.motion]).toEqual(["opening", "slow zoom in"]);
		expect(plain?.attempts[0]).toEqual({ id: "aaaaaaaaaaaa", current: false, world: "daylight" });
		expect(plainNext?.continues).toBe("carries on from the picture before");
		// AND the creator's reads hook and push-slow, with each attempt's model, seed and cost
		expect([own?.moment, own?.motion]).toEqual(["hook", "push-slow"]);
		expect(own?.attempts[0]).toMatchObject({ model: "fake-fast", seed: 7, cost: "$0.01" });
		expect(own?.attempts[1]).toMatchObject({ cost: "$0.0035" });
		expect(ownNext?.continues).toBe("continues from beat 0");
	});

	it("should say a beat showing a clip plays it, not that it moves", () => {
		// GIVEN the creator and storyteller posts, with a clip on beat 1
		const withClip = (mode: Mode): Post =>
			mapBeats(postIn(mode), (beat) => (beat.index === 1 ? { ...beat, clip: beatClip() } : beat));

		// WHEN their boards are built
		const [, plain] = boardOf(withClip("storyteller"), undefined, ATTEMPTS);
		const [, own] = boardOf(withClip("creator"), undefined, ATTEMPTS);

		// THEN beat 1 plays the video, and the creator's board says clip
		expect([plain?.motion, own?.motion]).toEqual(["plays the video", "clip"]);
	});

	it("should leave looks offered for the opening off its attempts", () => {
		// GIVEN an offered look among the opening's attempts
		const offered = { ...(ATTEMPTS[0] as AttemptLine), id: "cccccccccccc", offered: true as const };

		// WHEN the board is built
		const [opening] = boardOf(postIn("storyteller"), undefined, [...ATTEMPTS, offered]);

		// THEN the look isn't listed: it's picked as a look
		expect(opening?.attempts.map((attempt) => attempt.id)).not.toContain("cccccccccccc");
	});

	it("should keep the image the opening shows now, also when it waits as a look", () => {
		// GIVEN a look among the opening's attempts that is its image now
		const offered = { ...(ATTEMPTS[0] as AttemptLine), id: "cccccccccccc", offered: true as const };
		const post = mapBeats(postIn("creator"), (beat) =>
			beat.index === 0 && beat.image !== undefined
				? { ...beat, image: { ...beat.image, attempt: offered.id } }
				: beat,
		);

		// WHEN the board is built
		const [opening] = boardOf(post, undefined, [...ATTEMPTS, offered]);

		// THEN it's there, marked as the current one
		expect(opening?.attempts.find((attempt) => attempt.current)?.id).toBe("cccccccccccc");
	});
});
