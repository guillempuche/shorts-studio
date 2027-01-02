// How loud a recording of speech is and what is heard behind it, and the filter that makes it louder.

import { RECORDING } from "@shorts-studio/domain/audio/numbers";
import type { VoiceLevel } from "@shorts-studio/kernel";

/** One voice on both sides, as a voice-over is: a mono file measures 3 LU lower than it sounds. */
const STEREO = "aformat=channel_layouts=stereo";

/** Fast enough that the limiter sees the peaks between samples, which players turn back into sound. */
const LIMITER_HZ = 192_000;

/**
 * Makes speech `raiseDb` louder by the same amount throughout, holding the peaks that would pass
 * `RECORDING.peakDb`. The limiter's sound comes out late by as long as it looks ahead, so that much
 * is added at the end and cut from the start; its `latency` option does the same, but the ffmpeg of
 * older Linux distributions lacks it.
 */
export const raiseFilter = (raiseDb: number): string => {
	const { attackMs, releaseMs } = RECORDING.limiter;
	// The sample coming in is one of those it looks at.
	const lateSamples = (attackMs * LIMITER_HZ) / 1000 - 1;
	return [
		STEREO,
		`volume=${raiseDb.toFixed(2)}dB`,
		`aresample=${LIMITER_HZ}`,
		`apad=pad_len=${lateSamples}`,
		`alimiter=limit=${RECORDING.peakDb}dB:level=0:attack=${attackMs}:release=${releaseMs}`,
		`atrim=start_sample=${lateSamples}`,
		"asetpts=PTS-STARTPTS",
		"aresample=44100",
	].join(",");
};

/** What loudness is measured at, so a piece of `pieceMs` is a whole number of samples. */
const MEASURE_HZ = 48_000;

/**
 * Loudness counts both channels and weighs low and high sound by the ear (ITU-R BS.1770). The pieces
 * get that weighting from two filters, and this turns their RMS, an average of both, into LUFS.
 */
const RMS_TO_LUFS = 2.3;

const PIECE_KEY = "lavfi.astats.Overall.RMS_level";

/**
 * ffmpeg's arguments to measure `file`: the loudness of it all comes in its summary on stderr, and
 * the level of each short piece on stdout.
 */
export const voiceLevelArgs = (file: string): ReadonlyArray<string> => {
	const filter = [
		STEREO,
		// Loudness is measured over 0.4 s: silence after a shorter word makes it that long.
		"apad=whole_dur=0.4",
		// Its line for every 0.1 s goes to a level that isn't shown; the summary still is.
		"ebur128=framelog=verbose",
		"highpass=f=38",
		"treble=g=4:f=1500",
		`aresample=${MEASURE_HZ}`,
		`asetnsamples=n=${(RECORDING.pieceMs * MEASURE_HZ) / 1000}:p=0`,
		"astats=metadata=1:reset=1",
		`ametadata=mode=print:key=${PIECE_KEY}:file=-`,
	].join(",");
	return ["-hide_banner", "-nostats", "-i", file, "-vn", "-af", filter, "-f", "null", "-"];
};

/** ebur128 prints this, its floor, when no part is loud enough to count. */
const UNMEASURED_LUFS = -70;

/** Pieces under this hold digital silence, not a room's. */
const NO_SOUND_LUFS = -90;

const decibels = (text: string): number =>
	text.endsWith("inf") || text.endsWith("nan") ? Number.NEGATIVE_INFINITY : Number.parseFloat(text);

const isSound = (lufs: number): boolean => lufs > NO_SOUND_LUFS;

/** The level that `share` of `levels` lie under. */
const levelAt = (levels: ReadonlyArray<number>, share: number): number =>
	levels.toSorted((a, b) => a - b)[Math.floor(share * (levels.length - 1))] ??
	Number.NEGATIVE_INFINITY;

/** How loud pieces are together: their energies' average. */
const combinedLufs = (levels: ReadonlyArray<number>): number =>
	10 * Math.log10(levels.reduce((sum, lufs) => sum + 10 ** (lufs / 10), 0) / levels.length);

/** The steady level in the pauses; -Infinity when they're silent, or too short to hear one. */
const backgroundOf = (pieces: ReadonlyArray<number>): number => {
	const { quietest, withinLu, steadyPieces, steadyShare } = RECORDING.background;
	const level = levelAt(pieces, quietest);
	if (!isSound(level)) return Number.NEGATIVE_INFINITY;

	let quiet = 0;
	let steady = 0;
	let inARow = 0;
	for (const piece of pieces) {
		inARow = piece <= level + withinLu ? inARow + 1 : 0;
		if (inARow > 0) quiet += 1;
		// Once enough are in a row, the ones before count too.
		if (inARow === steadyPieces) steady += steadyPieces;
		else if (inARow > steadyPieces) steady += 1;
	}

	return steady / quiet >= steadyShare ? level : Number.NEGATIVE_INFINITY;
};

/** Pieces this far under the loudest fifth are pauses, not the voice. */
const PAUSE_UNDER_LU = 25;

/** Loudness leaves out what is this far under the average (ITU-R BS.1770). */
const GATE_LU = 10;

/** A difference smaller than this between the two ways to measure isn't a knock. */
const SAME_LU = 2;

/**
 * The voice's loudness: `whole`, the recording's, unless a knock or a laugh makes up much of it.
 * One can be 30 LU over a soft voice, and then the whole says nothing of how soft the voice is.
 */
const voiceOf = (whole: number, pieces: ReadonlyArray<number>, backgroundLufs: number): number => {
	const loudestPause = levelAt(pieces, 0.8) - PAUSE_UNDER_LU;
	const speaking = pieces.filter((piece) => piece > loudestPause);

	const { overVoiceLu, maxShare } = RECORDING.event;
	const loudestVoice = levelAt(speaking, 0.5) + overVoiceLu;
	const events = speaking.filter((piece) => piece > loudestVoice).length;
	if (events > maxShare * speaking.length) return whole;

	// Events are brought down to the voice's loudest, so they no longer decide the average.
	const held = pieces.filter(isSound).map((piece) => Math.min(piece, loudestVoice));
	const gate = combinedLufs(held) - GATE_LU;
	const voice = combinedLufs(held.filter((piece) => piece > gate));

	// Few words in a long room's noise: what was taken for the voice is the noise.
	if (voice - backgroundLufs < RECORDING.backgroundUnderLu) return whole;
	return whole - voice > SAME_LU ? voice : whole;
};

/** What `voiceLevelArgs` measured, or undefined when ffmpeg printed no loudness. */
export const voiceLevelOf = (printed: {
	readonly stdout: string;
	readonly stderr: string;
}): VoiceLevel | undefined => {
	const loudness = /Integrated loudness:\s+I:\s+(-?(?:[\d.]+|inf|nan)) LUFS/u.exec(printed.stderr);
	if (loudness?.[1] === undefined) return undefined;
	const whole = decibels(loudness[1]);
	const pieces = [...printed.stdout.matchAll(/RMS_level=(\S+)/gu)].map(
		([, rms = ""]) => decibels(rms) + RMS_TO_LUFS,
	);
	// Silence at either end isn't the room's.
	const heard = pieces.slice(pieces.findIndex(isSound), pieces.findLastIndex(isSound) + 1);
	if (whole <= UNMEASURED_LUFS) {
		return { lufs: Number.NEGATIVE_INFINITY, backgroundLufs: Number.NEGATIVE_INFINITY };
	}
	if (heard.length < RECORDING.minPieces) {
		return { lufs: whole, backgroundLufs: Number.NEGATIVE_INFINITY };
	}
	const backgroundLufs = backgroundOf(heard);
	return { lufs: voiceOf(whole, heard, backgroundLufs), backgroundLufs };
};
