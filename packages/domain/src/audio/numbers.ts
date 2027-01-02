// Loudness: the voice-over's, a recording's, and music's under a voice or on its own (docs/research/sound.md).

/** A voice-over's loudness (docs/research/sound.md). */
export const VOICE = {
	/** The joined voice-over's loudness, in LUFS: the mix's target. */
	lufs: -14,
} as const;

/** Music, under a voice or on its own (docs/research/sound.md). */
export const MUSIC = {
	/** A track on its own is set to the mix's loudness, in LUFS. */
	lufs: -14,
	/** A bed sits this far under the voice, in LU. */
	underVoiceLu: 12,
	/** How the bed ducks while the voice speaks: an ffmpeg sidechain compressor's settings. */
	duck: { threshold: 0.05, ratio: 4, attackMs: 20, releaseMs: 300 },
} as const;

/** Speech recorded elsewhere, brought up to the voice-over's loudness (docs/research/sound.md). */
export const RECORDING = {
	/** Speech this close to the voice-over's loudness, in LU, is loud enough as it is. */
	withinLu: 1,
	/** How far under the voice the background must stay, in LU: nearer, the words are hard to follow. */
	backgroundUnderLu: 15,
	/** The recording is judged in pieces this long, in ms: short enough to fall between words. */
	pieceMs: 50,
	/** With fewer pieces (a second) there are no pauses to hear a background in. */
	minPieces: 20,
	/**
	 * The background is the level the quietest twentieth of the pieces lie under. It counts only when
	 * it's steady: of the pieces less than `withinLu` over it, `steadyShare` come at least
	 * `steadyPieces` in a row. Speech with its pauses cut out dips only for an instant.
	 */
	background: { quietest: 0.05, withinLu: 3, steadyPieces: 4, steadyShare: 0.6 },
	/**
	 * A knock or a laugh: pieces this far over the voice's middle level, in LU, in at most this share
	 * of it. More than that is someone speaking louder. The voice's own pieces reach about 7 over.
	 */
	event: { overVoiceLu: 9, maxShare: 0.15 },
	/** Raised peaks are held here, in dBFS, as the voice-over's are. */
	peakDb: -1,
	/** How the limiter that holds them moves. */
	limiter: { attackMs: 5, releaseMs: 50 },
} as const;
