// What every attempt history must do, as a test suite. The file-backed layer and the in-memory
// fake both run it, so the use-case tests' fake can't drift from the real store.

import type { HistoryLine } from "@shorts-studio/domain/attempts";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import type { AttemptHistory } from "../manifest/ports.ts";

export interface HistoryHarness {
	/** A store, and an empty post folder for it to keep a history in. */
	readonly make: () => Promise<{
		readonly history: AttemptHistory["Service"];
		readonly postDir: string;
	}>;
}

const attempt: HistoryLine = {
	type: "attempt",
	id: "0123456789ab",
	at: "2026-12-03T09:00:00.000Z",
	job: "image",
	beat: 3,
	source: "generated",
	provider: "fal",
	model: "flux-schnell",
	seed: 7,
	prompt: "a red door",
	usd: 0.003,
	ledgerId: "0123456789ab-ledger",
	file: "images/beat-03-0123456789ab.jpg",
	hash: "h",
	inputHash: "i",
};

const verdict: HistoryLine = {
	type: "verdict",
	at: "2026-12-03T10:00:00.000Z",
	attempt: "0123456789ab",
	verdict: "rejected",
	reason: "the door is blue",
};

const offer: HistoryLine = {
	type: "offer",
	at: "2026-12-03T11:00:00.000Z",
	attempt: "0123456789ab",
};

export const historyContract = (name: string, harness: HistoryHarness): void => {
	describe(`${name}, as an attempt history`, () => {
		it("should have no lines before a post's first attempt", async () => {
			// GIVEN a post with no history yet
			const { history, postDir } = await harness.make();

			// WHEN it's read, holding the lock and not
			const locked = await Effect.runPromise(history.read(postDir, { locked: true }));
			const unlocked = await Effect.runPromise(history.read(postDir, { locked: false }));

			// THEN neither read gives a line
			expect(locked).toEqual([]);
			expect(unlocked).toEqual([]);
		});

		it("should give back every line added, in order, across appends", async () => {
			// GIVEN a post's history
			const { history, postDir } = await harness.make();

			// WHEN an attempt is added, then a verdict on it, then its showing as a look
			await Effect.runPromise(history.append(postDir, [attempt]));
			await Effect.runPromise(history.append(postDir, [verdict]));
			await Effect.runPromise(history.append(postDir, [offer]));

			// THEN they read back as they were written, in that order
			expect(await Effect.runPromise(history.read(postDir, { locked: true }))).toEqual([
				attempt,
				verdict,
				offer,
			]);
		});

		it("should add nothing for an empty list", async () => {
			// GIVEN a post's history
			const { history, postDir } = await harness.make();

			// WHEN no lines are added
			await Effect.runPromise(history.append(postDir, []));

			// THEN it still has none
			expect(await Effect.runPromise(history.read(postDir, { locked: false }))).toEqual([]);
		});
	});
};
