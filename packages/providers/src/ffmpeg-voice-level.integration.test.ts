// A quiet recording made louder by a real ffmpeg: how loud it ends, where its peaks stop, and that
// nothing in it moves. The recordings are bursts of tone, as syllables are, over noise.
// pnpm test:integration

import { execFileSync, spawnSync } from "node:child_process";
import { join } from "node:path";
import { RECORDING, VOICE } from "@shorts-studio/domain/audio/numbers";
import { raiseFor, recordingProblem } from "@shorts-studio/domain/audio/recording-level";
import { MediaTools } from "@shorts-studio/kernel";
import { tempDir } from "@shorts-studio/manifest/test";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { ffmpegLayer } from "./ffmpeg.ts";
import { providerContext, providerOf } from "./test/context.ts";

const media = () => providerOf(MediaTools, ffmpegLayer, providerContext());

/** A burst every half second, 0.3 s long, of a tone with overtones, at `peak` of full scale. */
const syllables = (peak: number): string =>
	`${peak}*lt(mod(t,0.5),0.3)*sin(PI*mod(t,0.5)/0.3)*(0.6*sin(2*PI*220*t)+0.3*sin(2*PI*880*t)+0.1*sin(2*PI*2500*t))`;

/** Mono at 48 kHz, as a phone records: `voice` for `seconds`, over noise at `noise` of full scale. */
const recording = (voice: string, noise: number, seconds = 8): string => {
	const file = join(tempDir(), "phone.wav");
	execFileSync("ffmpeg", [
		...["-hide_banner", "-loglevel", "error", "-y"],
		...["-f", "lavfi", "-i", `aevalsrc='${voice}':s=48000:d=${seconds}`],
		...["-f", "lavfi", "-i", `anoisesrc=c=pink:r=48000:a=${noise}:seed=3:d=${seconds}`],
		...["-filter_complex", "amix=inputs=2:normalize=0", file],
	]);
	return file;
};

/** Measures `file`, and converts it with the raise it needs. */
const imported = async (file: string) => {
	const tools = await media();
	const level = (of: string) => Effect.runPromise(tools.voiceLevel(of));
	const before = await level(file);
	const output = join(tempDir(), "audio.m4a");
	await Effect.runPromise(tools.extractAudio(file, output, raiseFor(before)));
	return { before, after: await level(output), output };
};

/** The highest peak of `file`, in dBTP, between samples too. */
const truePeak = (file: string): number => {
	const args = ["-hide_banner", "-nostats", "-i", file, "-af", "ebur128=peak=true", "-f", "null"];
	const { stderr } = spawnSync("ffmpeg", [...args, "-"], { encoding: "utf8" });
	return Number(/True peak:\s+Peak:\s+(-?[\d.]+) dBFS/u.exec(stderr)?.[1]);
};

const RATE = 16_000;

const samplesOf = (file: string): Float32Array => {
	const pcm = execFileSync(
		"ffmpeg",
		["-loglevel", "error", "-i", file, "-ac", "1", "-ar", String(RATE), "-f", "f32le", "-"],
		{ maxBuffer: 1e9 },
	);
	return new Float32Array(pcm.buffer.slice(pcm.byteOffset, pcm.byteOffset + pcm.byteLength));
};

/** How many samples later `b` is than `a`, by where they agree best, up to 50 ms either way. */
const shiftBetween = (a: Float32Array, b: Float32Array): number => {
	const from = 3 * RATE;
	const agreement = (shift: number) => {
		let sum = 0;
		for (let i = from; i < from + RATE; i++) sum += (a[i] ?? 0) * (b[i + shift] ?? 0);
		return sum;
	};
	const shifts = Array.from({ length: 1601 }, (_, i) => i - 800);
	return shifts.reduce((best, shift) => (agreement(shift) > agreement(best) ? shift : best));
};

describe("a recording made louder", () => {
	it.each([
		["quiet", 0.02],
		["very quiet", 0.004],
	])("should bring a %s one to a voice-over's loudness, its peaks held", async (_, peak) => {
		// GIVEN that recording, with hardly any noise
		const { before, after, output } = await imported(recording(syllables(peak), 0.00001));

		// THEN it was far too quiet, and now it isn't
		expect(before.lufs).toBeLessThan(-35);
		expect(Math.abs(after.lufs - VOICE.lufs)).toBeLessThanOrEqual(RECORDING.withinLu);
		// AND its peaks stop where a voice-over's do, give or take what AAC adds
		expect(truePeak(output)).toBeLessThan(RECORDING.peakDb + 0.5);
	});

	it("should move nothing and keep the length", async () => {
		// GIVEN a quiet recording that the limiter has to work on
		const file = recording(`${syllables(0.02)}+0.05*between(t,5,5.03)*sin(2*PI*300*t)`, 0.00001);

		// WHEN it's converted as it is, and raised
		const plain = join(tempDir(), "plain.m4a");
		await Effect.runPromise((await media()).extractAudio(file, plain));
		const raised = (await imported(file)).output;

		// THEN every sound is where it was, to the sample
		const [before, after] = [samplesOf(plain), samplesOf(raised)];
		expect(shiftBetween(before, after)).toBe(0);
		expect(Math.abs(after.length - before.length)).toBeLessThanOrEqual(1);
	});

	it("should raise a soft voice that one knock makes read as loud", async () => {
		// GIVEN a very quiet recording with a knock at 6 s, near full scale
		const knock = "0.9*between(t,6,6.05)*sin(2*PI*300*t)";
		const { output } = await imported(recording(`${syllables(0.01)}+${knock}`, 0.00001));

		// WHEN only what comes before the knock is measured
		const before = join(tempDir(), "before.wav");
		execFileSync("ffmpeg", ["-loglevel", "error", "-i", output, "-t", "5.5", before]);
		const voice = await Effect.runPromise((await media()).voiceLevel(before));

		// THEN the voice is heard well, if a little under a voice-over, and the knock is held
		expect(Math.abs(voice.lufs - VOICE.lufs)).toBeLessThanOrEqual(3.5);
		expect(truePeak(output)).toBeLessThan(RECORDING.peakDb + 0.5);
	});

	it("should not take speech without pauses for noise", async () => {
		// GIVEN a clean recording that dips for an instant between syllables, never resting
		const voice = "0.02*(0.15+0.85*abs(sin(2*PI*1.3*t)))*sin(2*PI*300*t)";
		const { before, after } = await imported(recording(voice, 0.000001));

		// THEN nothing is heard behind it, and it's raised all the way
		expect(before.backgroundLufs).toBe(Number.NEGATIVE_INFINITY);
		expect(Math.abs(after.lufs - VOICE.lufs)).toBeLessThanOrEqual(RECORDING.withinLu);
	});

	it("should not count silence before the first word", async () => {
		// GIVEN a quiet recording whose first 4 s are digital silence
		const file = join(tempDir(), "late.wav");
		const args = ["-loglevel", "error", "-i", recording(syllables(0.02), 0.002)];
		execFileSync("ffmpeg", [...args, "-af", "adelay=4000:all=1", file]);

		// WHEN it's raised
		const { before, after } = await imported(file);

		// THEN it's as loud as without the silence, and the noise is still heard as its background
		expect(Math.abs(after.lufs - VOICE.lufs)).toBeLessThanOrEqual(RECORDING.withinLu);
		expect(before.backgroundLufs).toBeGreaterThan(-80);
	});

	it("should stop where the noise would come too near", async () => {
		// GIVEN a quiet recording nearly as noisy as it is loud
		const { before, after } = await imported(recording(syllables(0.02), 0.01));

		// THEN it's raised, but its noise stays 15 LU under a voice-over
		expect(recordingProblem(before)).toBe("noisy");
		expect(after.lufs).toBeGreaterThan(before.lufs);
		expect(after.backgroundLufs).toBeCloseTo(VOICE.lufs - RECORDING.backgroundUnderLu, 0);
	});

	it("should measure a word shorter than loudness is measured over", async () => {
		// GIVEN one quiet word of 0.3 s
		const { before, after } = await imported(recording(syllables(0.02), 0.00001, 0.3));

		// THEN it has a loudness, no background, and comes out loud enough
		expect(before.lufs).toBeLessThan(-35);
		expect(before.backgroundLufs).toBe(Number.NEGATIVE_INFINITY);
		expect(Math.abs(after.lufs - VOICE.lufs)).toBeLessThanOrEqual(2);
	});

	it("should find nothing to measure in silence", async () => {
		// GIVEN digital silence
		// THEN it has neither loudness nor background
		expect(await Effect.runPromise((await media()).voiceLevel(recording("0", 0)))).toEqual({
			lufs: Number.NEGATIVE_INFINITY,
			backgroundLufs: Number.NEGATIVE_INFINITY,
		});
	});
});
