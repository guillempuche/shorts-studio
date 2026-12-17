// The attempt history as a file: `history.jsonl` in each post's folder, one JSON line per attempt
// or verdict. Lines are only added, so git can merge the file line by line (`merge=union`).

import { join } from "node:path";
import { HistoryLine } from "@shorts-studio/domain/attempts";
import { appendText, readJsonLines } from "@shorts-studio/usecases/files";
import { AttemptHistory } from "@shorts-studio/usecases/manifest/ports";
import { Effect, Layer, Schema } from "effect";

export const HISTORY_FILE = "history.jsonl";

const encodeLine = Schema.encodeSync(Schema.fromJsonString(HistoryLine));

/** An attempt's line cut off mid-write names no file that matters: its image is still saved. */
const CUT_OFF_FIX =
	"A command was cut off while writing this line. Remove it: the image it records is still in the post's folder or its request is still saved, and the next run records it again.";

const BAD_LINE_FIX =
	"This file is the record of the post's attempts and the user's verdicts, so what to do with that line is the user's decision.";

/** Reads every line; `locked` says whether the caller holds the post's lock. */
const readLines = (postDir: string, locked: boolean) =>
	readJsonLines(join(postDir, HISTORY_FILE), HistoryLine, {
		missing: "The post's history.jsonl was removed while it was being read; run it again.",
		cutOff: CUT_OFF_FIX,
		badLine: BAD_LINE_FIX,
		skipUnendedLast: !locked,
	});

export const historyFilesLayer = Layer.succeed(AttemptHistory, {
	read: (postDir, { locked }) =>
		readLines(postDir, locked).pipe(Effect.map(({ entries }) => entries)),
	// Read first, as the ledger is: a cut-off last line fails here with its fix, instead of being
	// buried under the new lines, where every later read would fail on it.
	append: (postDir, lines) =>
		lines.length === 0
			? Effect.void
			: readLines(postDir, true).pipe(
					Effect.flatMap(({ endsMidLine }) =>
						appendText(
							join(postDir, HISTORY_FILE),
							// Without it, the first new line would join an unended last one.
							`${endsMidLine ? "\n" : ""}${lines.map((line) => `${encodeLine(line)}\n`).join("")}`,
						),
					),
				),
});
