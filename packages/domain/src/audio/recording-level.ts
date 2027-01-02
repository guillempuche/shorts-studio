// Speech recorded elsewhere: how far to raise it so it's as loud as a voice-over made here, and when
// its background is so near the voice that recording again would sound better.

import type { VoiceLevel } from "@shorts-studio/kernel";
import { RECORDING, VOICE } from "./numbers.ts";

/**
 * How much louder to make speech at this level, in dB: up to the voice-over's loudness, or until its
 * background would come too near it. 0 when it's loud enough, or too faint to measure.
 */
export const raiseFor = ({ lufs, backgroundLufs }: VoiceLevel): number => {
	if (!Number.isFinite(lufs)) return 0;
	const loudestBackground = VOICE.lufs - RECORDING.backgroundUnderLu;
	const raise = Math.min(VOICE.lufs - lufs, loudestBackground - backgroundLufs);
	return raise > RECORDING.withinLu ? raise : 0;
};

/** What makes speech hard to follow however loud it's played: nothing to hear, or the background. */
export type RecordingProblem = "faint" | "noisy";

export const recordingProblem = ({
	lufs,
	backgroundLufs,
}: VoiceLevel): RecordingProblem | undefined => {
	if (!Number.isFinite(lufs)) return "faint";
	return lufs - backgroundLufs < RECORDING.backgroundUnderLu ? "noisy" : undefined;
};
