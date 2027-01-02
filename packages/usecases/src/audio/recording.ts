// Speech brought into a post: raised to a voice-over's loudness when it's quieter, and what to tell
// the user when recording again would sound better.

import {
	type RecordingProblem,
	raiseFor,
	recordingProblem,
} from "@shorts-studio/domain/audio/recording-level";
import { MediaTools, type NextStep, userStep } from "@shorts-studio/kernel";
import { Effect, Schema } from "effect";
import { SILENT_DB } from "./audio-file.ts";

/** How far to raise the speech in `file`, in dB, and what makes it hard to follow all the same. */
export const levelSpeech = Effect.fn("levelSpeech")(function* (file: string) {
	const media = yield* MediaTools;
	const level = yield* media.voiceLevel(file);
	const raiseDb = raiseFor(level);
	// Silence isn't raised into hiss: the import refuses it.
	const isSilent = raiseDb > 0 && (yield* media.peakDb(file)) <= SILENT_DB;
	return { raiseDb: isSilent ? 0 : raiseDb, problem: recordingProblem(level) };
});

/** The optional output field, spread into an operation's output struct. */
export const RecordingWarningField = {
	/** Recording again would sound better: what's wrong, and how to do it. Never a failure. */
	recordingWarning: Schema.optionalKey(Schema.String),
};

const HOW = "Record again somewhere quiet, with the phone about a hand's width from your mouth.";

const WARNINGS: Readonly<Record<RecordingProblem, string>> = {
	noisy: `The sound behind your voice is loud enough to make your words hard to follow in the video. ${HOW} If that sound is music you put there, make it quieter, or record your voice without it.`,
	faint: `Your voice can hardly be heard in this recording. ${HOW}`,
};

/** The field as a value: `{}` or `{ recordingWarning }`, spread into a result. */
export const recordingWarningOf = (problem: RecordingProblem | undefined) =>
	problem === undefined ? {} : { recordingWarning: WARNINGS[problem] };

/** The user's choice, before the steps that go on with the recording: the next one costs money. */
export const recordAgainStep: NextStep = userStep(
	undefined,
	"tell them what recordingWarning says and ask: record again, or use this one as it is? If they record again, import the new file the same way. Go on to the next step only once they choose this one",
);

/** The warning as a line of a result's text. */
export const recordingWarningLines = (warning: string | undefined): ReadonlyArray<string> =>
	warning === undefined ? [] : [`Warning: ${warning}`];
