// Measures the memory and time renders take, so `render.slots` can be set from numbers
// (docs/research/render-memory.md). macOS only: it reads `/usr/bin/time -l`'s peak memory
// footprint, which counts the memory macOS compresses, where the resident size doesn't.
//   node scripts/measure-render.ts drafts         the looping and joined graphs over drafts of
//                                                 30, 60 and 90 s with 10, 25 and 40 beats (~1 h)
//   node scripts/measure-render.ts slots          each job that holds a render slot, and 1–4
//                                                 drafts at once (~15 min)
//   node scripts/measure-render.ts crossfades     90 s drafts of 40 and 100 beats, every beat
//                                                 crossfading in, against none (~10 min)
//   node scripts/measure-render.ts -- <command>   one command: its own peak and each ffmpeg's
// The media is made in a temporary folder and removed afterwards. Run it on an idle machine.

import { execFileSync, spawn } from "node:child_process";
import {
	chmodSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { cpus, tmpdir, totalmem } from "node:os";
import { join } from "node:path";
import type { MotionType } from "../packages/domain/src/manifest/numbers.ts";
import type { RenderBeat } from "../packages/domain/src/render/numbers.ts";
import { renderArgs, type TextInput } from "../packages/providers/src/ffmpeg-render.ts";
import { legacyRenderArgs } from "../packages/providers/src/test/legacy-render.ts";
import { runSlotJob, SLOT_JOBS, type SlotJob } from "../packages/providers/src/test/slot-jobs.ts";

/** What one measured run took. Peaks are in bytes. */
interface Measured {
	readonly seconds: number;
	readonly ownPeak: number;
	/** The largest of the ffmpeg runs it started through `PATH`, or 0. */
	readonly ffmpegPeak: number;
}

const gb = (bytes: number): string => (bytes / 1e9).toFixed(2);

const ffmpeg = (args: ReadonlyArray<string>, cwd: string) =>
	execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...args], { cwd });

const peakOf = (report: string): number =>
	Number(/(\d+)\s+peak memory footprint/.exec(report)?.[1] ?? Number.NaN);

/**
 * A folder holding an `ffmpeg` that runs the real one under `/usr/bin/time -l`, each run writing
 * its report into `reports/`, so a command's ffmpeg runs are measured wherever they start.
 */
const ffmpegShim = (dir: string): string => {
	const real = execFileSync("sh", ["-c", "command -v ffmpeg"], { encoding: "utf8" }).trim();
	const bin = join(dir, "shim");
	mkdirSync(join(bin, "reports"), { recursive: true });
	writeFileSync(
		join(bin, "ffmpeg"),
		`#!/bin/sh\nexec /usr/bin/time -l -o "${bin}/reports/$$" "${real}" "$@"\n`,
	);
	chmodSync(join(bin, "ffmpeg"), 0o755);
	return bin;
};

/** Runs `command` under `/usr/bin/time -l`, with the shim first on `PATH`. */
const measure = async (
	shim: string,
	command: string,
	args: ReadonlyArray<string>,
	cwd: string,
): Promise<Measured> => {
	const reports = join(shim, "reports");
	for (const old of readdirSync(reports)) rmSync(join(reports, old));
	const own = join(shim, "own.txt");
	const started = performance.now();
	const code = await new Promise<number | null>((done) =>
		spawn("/usr/bin/time", ["-l", "-o", own, command, ...args], {
			cwd,
			stdio: ["ignore", "ignore", "inherit"],
			env: { ...process.env, PATH: `${shim}:${process.env["PATH"]}` },
		}).on("close", done),
	);
	if (code !== 0) throw new Error(`${command} exited with ${code}`);
	const ffmpegPeaks = readdirSync(reports).map((file) =>
		peakOf(readFileSync(join(reports, file), "utf8")),
	);
	return {
		seconds: (performance.now() - started) / 1000,
		ownPeak: peakOf(readFileSync(own, "utf8")),
		ffmpegPeak: Math.max(0, ...ffmpegPeaks),
	};
};

const ASS_HEADER = [
	"[Script Info]",
	"ScriptType: v4.00+",
	"PlayResX: 1080",
	"PlayResY: 1920",
	"",
	"[V4+ Styles]",
	"Format: Name, Fontname, Fontsize, PrimaryColour, OutlineColour, BorderStyle, Outline, Alignment",
	"Style: Default,Arial,90,&H00FFFFFF,&H00000000,1,6,2",
	"",
	"[Events]",
	"Format: Layer, Start, End, Style, Text",
];

/** An ASS time: h:mm:ss.cc. */
const assTime = (seconds: number): string =>
	`0:${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}.00`;

/** Images like generated ones, clip working copies, 90 s of audio and captions, in `dir`. */
const makeMedia = (dir: string): void => {
	for (let seed = 1; seed <= 40; seed++) {
		const noise = `gradients=s=1344x2400:seed=${seed}:n=6,noise=alls=25:all_seed=${seed}`;
		ffmpeg(
			["-f", "lavfi", "-i", noise, "-frames:v", "1", "-q:v", "2", `image-${seed - 1}.jpg`],
			dir,
		);
	}
	for (let k = 0; k < 10; k++) {
		const source = `testsrc2=s=1080x1920:r=30:d=4,hue=h=${k * 36}`;
		ffmpeg(["-f", "lavfi", "-i", source, "-pix_fmt", "yuv420p", `clip-${k}.mp4`], dir);
	}
	ffmpeg(["-f", "lavfi", "-i", "sine=f=220:d=90", "audio.m4a"], dir);
	const captions = Array.from(
		{ length: 45 },
		(_, k) => `Dialogue: 0,${assTime(k * 2)},${assTime(k * 2 + 2)},Default,Caption ${k + 1}`,
	);
	writeFileSync(join(dir, "captions.ass"), [...ASS_HEADER, ...captions].join("\n"));
	// libass loads every file in its font folder, so it gets one of its own, as drafts do.
	mkdirSync(join(dir, "fonts"));
};

const MOTIONS: ReadonlyArray<MotionType> = [
	"push-punch",
	"push-slow",
	"pull-back",
	"pan-left",
	"drift-up",
];

/** `count` equal beats over `seconds`, every `clipEvery`-th one a held clip when it's set. */
const beatsOf = (seconds: number, count: number, clipEvery = 0): ReadonlyArray<RenderBeat> =>
	Array.from({ length: count }, (_, k) => {
		const start = (k * seconds) / count;
		const end = ((k + 1) * seconds) / count;
		if (clipEvery > 0 && k % clipEvery === clipEvery - 1) {
			const file = `clip-${k % 10}.mp4`;
			return { start, end, clip: { file, focus: { x: 0.5, y: 0.5 }, sound: "mute", hold: true } };
		}
		const motion = { type: MOTIONS[k % MOTIONS.length] ?? "hold", ratePctPerSec: 3 };
		return { start, end, image: `image-${k % 40}.jpg`, motion };
	});

const CAPTIONS: TextInput = { kind: "ass", file: "captions.ass", fontsDir: "fonts" };

/** Both graphs over each draft, with audio and captions: the research note's first table. */
const measureDrafts = async (dir: string, shim: string): Promise<void> => {
	const drafts = [
		...[30, 60, 90].flatMap((seconds) =>
			[10, 25, 40].map((beats) => ({ seconds, beats, clipEvery: 0 })),
		),
		{ seconds: 66, beats: 23, clipEvery: 0 },
		{ seconds: 66, beats: 46, clipEvery: 0 },
		{ seconds: 60, beats: 20, clipEvery: 2 },
	];
	console.log(
		"| Draft | Beats | Clips | Graph | Peak | Time |\n| --- | --- | --- | --- | --- | --- |",
	);
	for (const { seconds, beats, clipEvery } of drafts) {
		const post = beatsOf(seconds, beats, clipEvery);
		const clips = clipEvery === 0 ? 0 : Math.floor(beats / clipEvery);
		const graphs = [
			["looping", legacyRenderArgs(post, "audio.m4a", CAPTIONS, "out.mp4")],
			["joined", renderArgs(post, "audio.m4a", CAPTIONS, "out.mp4")],
		] as const;
		for (const [graph, args] of graphs) {
			const run = await measure(shim, "ffmpeg", args, dir);
			rmSync(join(dir, "out.mp4"));
			console.log(
				`| ${seconds} s | ${beats} | ${clips} | ${graph} | ${gb(run.ffmpegPeak)} GB | ${run.seconds.toFixed(0)} s |`,
			);
		}
	}
};

/**
 * Drafts whose every beat crossfades in, with and without worlds' finishes on every other beat,
 * against the same drafts cut hard: the research note's crossfade table.
 */
const measureCrossfades = async (dir: string, shim: string): Promise<void> => {
	console.log("| Draft | Beats | Cuts | Peak | Time |\n| --- | --- | --- | --- | --- |");
	for (const beats of [40, 100]) {
		const hard = beatsOf(90, beats);
		const crossfading = hard.map((beat) => ({ ...beat, cut: "crossfade" as const }));
		const finished = crossfading.map((beat, k) =>
			k % 2 === 0
				? { ...beat, finish: { grade: "faded", grain: "fine", glow: "soft" } as const }
				: beat,
		);
		const drafts = [
			["hard", hard],
			["every beat crossfades", crossfading],
			["every beat crossfades, every other one finished", finished],
		] as const;
		for (const [cuts, post] of drafts) {
			const run = await measure(
				shim,
				"ffmpeg",
				renderArgs(post, "audio.m4a", CAPTIONS, "out.mp4"),
				dir,
			);
			rmSync(join(dir, "out.mp4"));
			console.log(
				`| 90 s | ${beats} | ${cuts} | ${gb(run.ffmpegPeak)} GB | ${run.seconds.toFixed(0)} s |`,
			);
		}
	}
};

/** A 10 s 4K HLG clip at 60 fps: the costliest kind `clip import` converts. */
const makeHlgClip = (dir: string): void => {
	const hlg = "log-level=error:colorprim=bt2020:transfer=arib-std-b67:colormatrix=bt2020nc";
	ffmpeg(
		[
			...["-f", "lavfi", "-i", "testsrc2=s=3840x2160:r=60:d=10"],
			...["-c:v", "libx265", "-preset", "ultrafast", "-pix_fmt", "yuv420p10le"],
			...["-x265-params", hlg, "hlg.mp4"],
		],
		dir,
	);
};

/** Every job that holds a render slot, then 1–4 drafts at once: the numbers behind the default. */
const measureSlots = async (dir: string, shim: string): Promise<void> => {
	makeHlgClip(dir);
	console.log("| Job | Node | ffmpeg | Together | Time |\n| --- | --- | --- | --- | --- |");
	for (const job of SLOT_JOBS) {
		const run = await measure(shim, process.execPath, [import.meta.filename, "job", job, dir], dir);
		const together = run.ownPeak + run.ffmpegPeak;
		console.log(
			`| ${job} | ${gb(run.ownPeak)} GB | ${gb(run.ffmpegPeak)} GB | ${gb(together)} GB | ${run.seconds.toFixed(0)} s |`,
		);
	}
	console.log("\n| At once | Wall time | Drafts per minute |\n| --- | --- | --- |");
	const draft = renderArgs(beatsOf(60, 25), "audio.m4a", CAPTIONS, "out.mp4");
	for (const atOnce of [1, 2, 3, 4]) {
		const started = performance.now();
		// Each run gets its own shim, so their reports don't mix, and its own output, the last
		// argument.
		await Promise.all(
			Array.from({ length: atOnce }, (_, k) =>
				measure(
					ffmpegShim(join(dir, `at-once-${k}`)),
					"ffmpeg",
					draft.with(-1, `out-${k}.mp4`),
					dir,
				),
			),
		);
		const wall = (performance.now() - started) / 1000;
		for (let k = 0; k < atOnce; k++) rmSync(join(dir, `out-${k}.mp4`));
		console.log(`| ${atOnce} | ${wall.toFixed(0)} s | ${((atOnce * 60) / wall).toFixed(2)} |`);
	}
};

const [mode, ...rest] = process.argv.slice(2);
// measureSlots runs each job in a child of this script, so its own peak is the job's alone.
if (mode === "job") {
	const [job, dir] = rest as [SlotJob, string];
	await runSlotJob(job, dir, beatsOf(90, 40));
} else {
	if (process.platform !== "darwin") {
		console.error("measure-render reads macOS's peak memory footprint, so it runs on macOS only.");
		process.exit(2);
	}
	const dir = mkdtempSync(join(tmpdir(), "shorts-measure-"));
	try {
		const shim = ffmpegShim(dir);
		const version = execFileSync("ffmpeg", ["-version"], { encoding: "utf8" }).split("\n")[0];
		console.log(`${cpus().length} cores, ${(totalmem() / 1024 ** 3).toFixed(0)} GiB, ${version}\n`);
		if (mode === "--") {
			const [command, ...args] = rest;
			if (command === undefined) throw new Error("Give the command after --.");
			const run = await measure(shim, command, args, process.cwd());
			console.log(
				`Own peak ${gb(run.ownPeak)} GB, largest ffmpeg ${gb(run.ffmpegPeak)} GB, ${run.seconds.toFixed(0)} s`,
			);
		} else {
			makeMedia(dir);
			if (mode === "drafts") await measureDrafts(dir, shim);
			else if (mode === "slots") await measureSlots(dir, shim);
			else if (mode === "crossfades") await measureCrossfades(dir, shim);
			else throw new Error("Say drafts, slots, crossfades, or -- <command>.");
		}
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}
