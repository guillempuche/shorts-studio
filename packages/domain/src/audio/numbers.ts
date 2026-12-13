// Loudness: the voice-over's, and music's under a voice or on its own (docs/research/sound.md).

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
