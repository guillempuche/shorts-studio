import { Schema, Struct } from "effect";
import { describe, expect, it } from "vitest";
import {
	type AttemptLine,
	attemptsOf,
	HistoryLine,
	keptIds,
	recordsBy,
	type VerdictLine,
} from "./attempts.ts";
import type { Post } from "./post.ts";

const attempt = (id: string, fields: Partial<AttemptLine> = {}): AttemptLine => ({
	type: "attempt",
	id,
	at: "2026-12-03T09:00:00.000Z",
	job: "image",
	beat: 3,
	source: "generated",
	provider: "fal",
	model: "flux-schnell",
	seed: 7,
	prompt: "a red door",
	usd: 0.003,
	file: `images/beat-03-${id}.jpg`,
	hash: `h-${id}`,
	inputHash: `i-${id}`,
	...fields,
});

const verdict = (
	id: string,
	kind: VerdictLine["verdict"],
	at = "2026-12-03T10:00:00.000Z",
): VerdictLine => ({ type: "verdict", at, attempt: id, verdict: kind });

const post = (current: string | undefined, fields: Partial<Post> = {}): Post => ({
	manifestVersion: 1,
	slug: "2026-12-03-doors",
	createdAt: "2026-12-03T09:00:00.000Z",
	revision: 1,
	beats: {
		inputHash: "b",
		items: [
			{
				index: 3,
				start: 0,
				end: 2,
				text: "one",
				prompt: "a red door",
				...(current === undefined
					? {}
					: {
							image: {
								file: `images/beat-03-${current}.jpg`,
								hash: `h-${current}`,
								inputHash: `i-${current}`,
								provider: "fal",
								model: "flux-schnell",
								seed: 7,
								source: "generated" as const,
								attempt: current,
							},
						}),
			},
		],
	},
	...fields,
});

const approved: Partial<Post> = {
	draft: { file: "draft.mp4", hash: "d1", inputHash: "x", rendererVersion: 1, durationSec: 2 },
	review: { decision: "approve", at: "2026-12-03T20:00:00.000Z", draftHash: "d1" },
};

describe("HistoryLine", () => {
	it("should read back an attempt and a verdict as they were written", () => {
		// GIVEN an attempt line and a verdict line, as JSON
		const codec = Schema.fromJsonString(HistoryLine);
		const lines = [attempt("aaaaaaaaaaaa"), verdict("aaaaaaaaaaaa", "kept")];

		// WHEN each is written and read again
		const read = lines.map((line) =>
			Schema.decodeUnknownSync(codec)(Schema.encodeSync(codec)(line)),
		);

		// THEN they come back the same
		expect(read).toEqual(lines);
	});

	it("should refuse an attempt id that isn't twelve hex digits", () => {
		// GIVEN an attempt whose id was edited by hand
		const edited = { ...attempt("aaaaaaaaaaaa"), id: "beat-3" };

		// THEN it doesn't read as a history line
		expect(Schema.is(HistoryLine)(edited)).toBe(false);
	});
});

describe("attemptsOf", () => {
	it("should count a line repeated by a merge once", () => {
		// GIVEN two attempts, one written twice by a line-by-line merge
		const lines = [attempt("aaaaaaaaaaaa"), attempt("bbbbbbbbbbbb"), attempt("aaaaaaaaaaaa")];

		// THEN each attempt is listed once, in the order first written
		expect(attemptsOf(lines).map((a) => a.id)).toEqual(["aaaaaaaaaaaa", "bbbbbbbbbbbb"]);
	});
});

describe("keptIds", () => {
	it("should keep a picked attempt, even after it was replaced", () => {
		// GIVEN attempt a picked, then attempt b made current
		const lines = [
			attempt("aaaaaaaaaaaa"),
			verdict("aaaaaaaaaaaa", "kept"),
			attempt("bbbbbbbbbbbb"),
		];

		// THEN a is kept and b, never judged on a post not approved, isn't
		expect([...keptIds(lines, post("bbbbbbbbbbbb"))]).toEqual(["aaaaaaaaaaaa"]);
	});

	it("should keep the current images of a post whose draft the user approved", () => {
		// GIVEN two attempts, b current, on a post whose draft the user approved
		const lines = [attempt("aaaaaaaaaaaa"), attempt("bbbbbbbbbbbb")];

		// THEN b is kept and a isn't
		expect([...keptIds(lines, post("bbbbbbbbbbbb", approved))]).toEqual(["bbbbbbbbbbbb"]);
	});

	it("should follow the latest verdict on an attempt", () => {
		// GIVEN an attempt picked, then rejected later, on an approved post where it's current
		const lines = [
			attempt("aaaaaaaaaaaa"),
			verdict("aaaaaaaaaaaa", "rejected", "2026-12-03T11:00:00.000Z"),
			verdict("aaaaaaaaaaaa", "kept", "2026-12-03T10:00:00.000Z"),
		];

		// THEN the later rejection wins, whatever the order the lines were merged in
		expect(keptIds(lines, post("aaaaaaaaaaaa", approved)).size).toBe(0);
	});
});

describe("recordsBy", () => {
	it("should count attempts, kept attempts and known costs per model", () => {
		// GIVEN a post with two schnell attempts and a dev attempt the user picked, and an older
		// image whose cost isn't known
		const lines = [
			attempt("aaaaaaaaaaaa"),
			attempt("bbbbbbbbbbbb"),
			attempt("cccccccccccc", { model: "flux-dev", usd: 0.025, tried: true }),
			verdict("cccccccccccc", "kept"),
			Struct.omit(attempt("dddddddddddd", { before: true }), ["usd"]),
		];

		// WHEN the report reads it
		const records = recordsBy("model", [{ post: post("cccccccccccc"), lines }]);

		// THEN each model has its own counts
		expect(records).toEqual([
			{ job: "image", model: "flux-dev", attempts: 1, kept: 1, spentUsd: 0.025, unknownCost: 0 },
			{
				job: "image",
				model: "flux-schnell",
				attempts: 3,
				kept: 0,
				spentUsd: 0.006,
				unknownCost: 1,
			},
		]);
	});

	it("should count images billed by the user's own plan apart from unknown costs", () => {
		// GIVEN two Midjourney downloads, billed by the user's plan with no price each, one picked
		const lines = [
			Struct.omit(attempt("aaaaaaaaaaaa", { model: "midjourney-v9", billed: "subscription" }), [
				"usd",
			]),
			Struct.omit(attempt("bbbbbbbbbbbb", { model: "midjourney-v9", billed: "subscription" }), [
				"usd",
			]),
			verdict("bbbbbbbbbbbb", "kept"),
		];

		// WHEN the report reads it
		const records = recordsBy("model", [{ post: post("bbbbbbbbbbbb"), lines }]);

		// THEN the row counts them as billed by the plan, not as unknown costs
		expect(records).toEqual([
			{
				job: "image",
				model: "midjourney-v9",
				attempts: 2,
				kept: 1,
				spentUsd: 0,
				unknownCost: 0,
				billedByPlan: 2,
			},
		]);
	});

	it("should count only an experiment's attempts when one is named", () => {
		// GIVEN two attempts, one tagged with an experiment
		const lines = [
			attempt("aaaaaaaaaaaa", { experiment: "doors" }),
			attempt("bbbbbbbbbbbb", { model: "flux-dev" }),
		];

		// WHEN the report is asked for that experiment
		const records = recordsBy("model", [{ post: post(undefined), lines }], "doors");

		// THEN only the tagged attempt counts
		expect(records.map((r) => [r.model, r.attempts])).toEqual([["flux-schnell", 1]]);
	});
});
