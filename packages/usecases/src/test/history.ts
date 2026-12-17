// An in-memory attempt history, one list of lines per post folder. Use-case tests share one by
// default (`sharedHistory`), keyed by each test's own temporary post folder, so lines written by
// one run are there for the next, as they would be on disk.

import type { HistoryLine } from "@shorts-studio/domain/attempts";
import { Effect } from "effect";
import type { AttemptHistory } from "../manifest/ports.ts";

export type FakeHistory = AttemptHistory["Service"] & {
	/** Every post folder's lines, in the order they were added. */
	readonly lines: Map<string, Array<HistoryLine>>;
};

export const fakeHistory = (): FakeHistory => {
	const lines = new Map<string, Array<HistoryLine>>();
	return {
		lines,
		read: (postDir) => Effect.sync(() => [...(lines.get(postDir) ?? [])]),
		append: (postDir, added) =>
			Effect.sync(() => {
				lines.set(postDir, [...(lines.get(postDir) ?? []), ...added]);
			}),
	};
};

/** The history every test's ports use unless one is given: post folders never repeat. */
export const sharedHistory = fakeHistory();

/** The lines written for the post in `postDir`, as a test reads them back. */
export const historyOf = (postDir: string): ReadonlyArray<HistoryLine> =>
	sharedHistory.lines.get(postDir) ?? [];
