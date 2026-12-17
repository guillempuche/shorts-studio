import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { HistoryLine } from "@shorts-studio/domain/attempts";
import type { ShortsError } from "@shorts-studio/domain/errors";
import { AttemptHistory } from "@shorts-studio/usecases/manifest/ports";
import { historyContract } from "@shorts-studio/usecases/test/history.contract";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { HISTORY_FILE, historyFilesLayer } from "./history.ts";

const history = Effect.runSync(
	Effect.gen(function* () {
		return yield* AttemptHistory;
	}).pipe(Effect.provide(historyFilesLayer)),
);
const newPostDir = () => mkdtempSync(join(tmpdir(), "shorts-history-"));

historyContract("history.jsonl", { make: async () => ({ history, postDir: newPostDir() }) });

const verdict: HistoryLine = {
	type: "verdict",
	at: "2026-12-03T10:00:00.000Z",
	attempt: "0123456789ab",
	verdict: "kept",
};
const line = `${JSON.stringify(verdict)}\n`;

describe("history.jsonl", () => {
	it("should fail on a hand-edited line, naming it and leaving the decision to the user", async () => {
		// GIVEN a history whose second line was edited by hand
		const postDir = newPostDir();
		writeFileSync(join(postDir, HISTORY_FILE), `${line}{"type":"verdict"}\n`);

		// WHEN it's read
		const error = await Effect.runPromise(Effect.flip(history.read(postDir, { locked: true })));

		// THEN the error names the line, and the fix says it's the user's
		expect((error as ShortsError).message).toContain(`${HISTORY_FILE} line 2 is corrupt`);
		expect((error as ShortsError).fix).toContain("the user's decision");
	});

	it("should leave out a line still being written when the post's lock isn't held", async () => {
		// GIVEN a history whose last line is half written
		const postDir = newPostDir();
		writeFileSync(join(postDir, HISTORY_FILE), `${line}{"type":"ver`);

		// WHEN it's read without the lock, and with it
		const free = await Effect.runPromise(history.read(postDir, { locked: false }));
		const held = await Effect.runPromise(Effect.flip(history.read(postDir, { locked: true })));

		// THEN the reader without the lock sees the finished line only
		expect(free).toEqual([verdict]);
		// AND the one holding it learns that the line was cut off and is safe to remove
		expect((held as ShortsError).fix).toContain("cut off");
	});

	it("should start a new line after an unended last one", async () => {
		// GIVEN a history whose last line has no line end, after a hand edit
		const postDir = newPostDir();
		writeFileSync(join(postDir, HISTORY_FILE), line.trimEnd());

		// WHEN a line is added
		await Effect.runPromise(history.append(postDir, [verdict]));

		// THEN both lines read
		expect(await Effect.runPromise(history.read(postDir, { locked: true }))).toEqual([
			verdict,
			verdict,
		]);
		expect(readFileSync(join(postDir, HISTORY_FILE), "utf8").split("\n")).toHaveLength(3);
	});
});

describe("history.jsonl, after a write was cut off", () => {
	it("should refuse to add lines after a cut-off line, saying it's safe to remove", async () => {
		// GIVEN a history whose last line a cut-off write left half written
		const postDir = newPostDir();
		writeFileSync(join(postDir, HISTORY_FILE), `${line}{"type":"ver`);

		// WHEN a line is added
		const error = await Effect.runPromise(Effect.flip(history.append(postDir, [verdict])));

		// THEN it fails with the cut-off fix, and the file is as it was
		expect((error as ShortsError).fix).toContain("cut off");
		expect(readFileSync(join(postDir, HISTORY_FILE), "utf8")).toBe(`${line}{"type":"ver`);
	});
});
