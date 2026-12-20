// A world's look over a draft's joined beats: each beat's finish (grade, grain, glow) and the cut
// into it (crossfade, dip to white). Every filter runs over the whole draft and `enable` switches it
// on over its beats' frames only, so the number of filters depends on the fixed lists rather than
// the beats, and every other frame stays bit for bit as it was.
//
// A crossfade needs the outgoing beat for 9 frames past its end, so the joined stream is longer
// than the draft: the beat is drawn on (`extensionsOf`), and the cuts fold the stream back to the
// draft's frames, every beat starting on its own. One `maskedmerge` does every crossfade, and
// another every dip: an `xfade` per crossfade held about 22 MB each until the end
// (docs/research/render-memory.md).

import type { Finish } from "@shorts-studio/domain/manifest/beat-media";
import { type Glow, Grade, type Grain } from "@shorts-studio/domain/manifest/looks";
import { FRAME, framesOf } from "@shorts-studio/domain/manifest/numbers";
import type { Cut } from "@shorts-studio/domain/manifest/world-motion";
import { cutsOf, DRAFT_LOOK, type RenderBeat } from "@shorts-studio/domain/render/numbers";

/** Frames `from` to `to`, both included. */
export interface Range {
	readonly from: number;
	readonly to: number;
}

/**
 * 1 on any frame `variable` that falls in `ranges` (sorted, apart), else 0. A balanced tree of
 * `if(lt(…))`, so it nests ⌈log₂ n⌉ deep: ffmpeg refuses about 97 nested `if`s.
 */
export const inRanges = (ranges: ReadonlyArray<Range>, variable: string): string => {
	const half = Math.ceil(ranges.length / 2);
	const [only] = ranges;
	const split = ranges[half];
	if (split === undefined)
		return only === undefined ? "0" : `between(${variable},${only.from},${only.to})`;
	return `if(lt(${variable},${split.from}),${inRanges(ranges.slice(0, half), variable)},${inRanges(ranges.slice(half), variable)})`;
};

/** `ranges` sorted, with ranges that touch or overlap joined, so the trees stay small. */
const joined = (ranges: ReadonlyArray<Range>): ReadonlyArray<Range> =>
	[...ranges]
		.sort((a, b) => a.from - b.from)
		.reduce<Array<Range>>((out, range) => {
			const last = out.at(-1);
			if (last !== undefined && range.from <= last.to + 1) {
				out[out.length - 1] = { from: last.from, to: Math.max(last.to, range.to) };
			} else {
				out.push(range);
			}
			return out;
		}, []);

/** `enable` over `ranges`. */
const enabledOver = (ranges: ReadonlyArray<Range>): string =>
	`enable='${inRanges(joined(ranges), "n")}'`;

/** The frames each beat is drawn on past its end, under the crossfade into the next beat. */
export const extensionsOf = (beats: ReadonlyArray<RenderBeat>): ReadonlyArray<number> => {
	const cuts = cutsOf(beats);
	return beats.map((_, i) => (cuts[i + 1] === "crossfade" ? DRAFT_LOOK.crossfadeFrames : 0));
};

/** Each beat's frames in the joined stream, its extension included. */
const piecesOf = (
	beats: ReadonlyArray<RenderBeat>,
	extensions: ReadonlyArray<number>,
): ReadonlyArray<Range> => {
	let at = 0;
	return beats.map((beat, i) => {
		const range = { from: at, to: at + framesOf(beat) + (extensions[i] ?? 0) - 1 };
		at = range.to + 1;
		return range;
	});
};

/** Each beat's first frame in the draft. */
const startsOf = (beats: ReadonlyArray<RenderBeat>): ReadonlyArray<number> => {
	let at = 0;
	return beats.map((beat) => {
		const start = at;
		at += framesOf(beat);
		return start;
	});
};

/** The filters of one grade, each still to be given its `enable`. */
export const gradeFilters = (grade: Grade): ReadonlyArray<string> => {
	const { contrast, saturation, u, v, lumaScale, lumaLift } = DRAFT_LOOK.grades[grade];
	const eq = [
		...(contrast === undefined ? [] : [`contrast=${contrast}`]),
		...(saturation === undefined ? [] : [`saturation=${saturation}`]),
	];
	const offset = (n: number) => (n < 0 ? `val-${-n}` : `val+${n}`);
	const lut = [
		...(lumaScale === undefined ? [] : [`y=val*${lumaScale}+${lumaLift ?? 0}`]),
		...(u === undefined ? [] : [`u=${offset(u)}`]),
		...(v === undefined ? [] : [`v=${offset(v)}`]),
	];
	return [
		...(eq.length === 0 ? [] : [`eq=${eq.join(":")}`]),
		...(lut.length === 0 ? [] : [`lutyuv=${lut.join(":")}`]),
	];
};

/** Luma grain at `grain`'s strength, with a fixed seed so it's the same every run. */
const grainFilter = (grain: Grain): string =>
	`noise=c0s=${DRAFT_LOOK.grain[grain]}:c0f=t:all_seed=${DRAFT_LOOK.grain.seed}`;

/**
 * A glow from `input` to `output`: a blurred copy screened over the luma, the sharp frame's chroma
 * kept. `blend` takes its first input as is in `normal` mode at full opacity.
 */
const glowStatements = (glow: Glow, enable: string, input: string, output: string, tag: string) => {
	const { sigma, opacity } = DRAFT_LOOK.glow[glow];
	return [
		`${input}split[${tag}s][${tag}b]`,
		`[${tag}b]gblur=sigma=${sigma}:${enable}[${tag}g]`,
		`[${tag}s][${tag}g]blend=c0_mode=screen:c0_opacity=${opacity}:c1_mode=normal:c1_opacity=1:c2_mode=normal:c2_opacity=1:${enable}${output}`,
	];
};

/** The frames of `beats` whose finish has `pick`, by value, in the order values first appear. */
const finishRanges = <A extends string>(
	beats: ReadonlyArray<RenderBeat>,
	pieces: ReadonlyArray<Range>,
	pick: (beat: RenderBeat) => A | undefined,
): ReadonlyArray<readonly [A, ReadonlyArray<Range>]> => {
	const rangesByValue = new Map<A, Array<Range>>();
	beats.forEach((beat, i) => {
		const value = pick(beat);
		const piece = pieces[i];
		if (value === undefined || piece === undefined) return;
		rangesByValue.set(value, [...(rangesByValue.get(value) ?? []), piece]);
	});
	return [...rangesByValue];
};

/**
 * A mask as long as the draft: each frame `weights` names at its weight (0–1), every other black.
 * Built at full size with one constant `lutyuv` per weight, which writes the same raw value in
 * either colour range: a small mask scaled up had `scale` convert its range on drafts of images
 * alone, and blended 97 % to 4 % instead of 90 % to 10 %.
 */
const maskSource = (weights: ReadonlyMap<number, number>, frames: number): string => {
	const byValue = new Map<number, Array<Range>>();
	for (const [frame, weight] of weights) {
		const value = Math.round(weight * 255);
		byValue.set(value, [...(byValue.get(value) ?? []), { from: frame, to: frame }]);
	}
	const steps = [...byValue]
		.sort(([a], [b]) => a - b)
		.map(([value, ranges]) => `lutyuv=y=${value}:u=${value}:v=${value}:${enabledOver(ranges)}`);
	return (
		`color=c=black:s=${FRAME.width}x${FRAME.height}:r=${FRAME.fps},trim=end_frame=${frames},` +
		`format=yuv420p,${steps.join(",")},setsar=1`
	);
};

/** One crossfade's frames: the outgoing beat's extension, the incoming head it lies under, the window. */
interface Crossfade {
	readonly extension: Range;
	readonly head: Range;
	/** The window in the draft, from the incoming beat's first frame. */
	readonly start: number;
}

/**
 * Every crossfade at once: the joined stream split in two, one without the extensions (each
 * beat where the draft has it) and one without the heads under them (the outgoing beats running
 * on). Both are the draft's frames long and differ only in the windows, where one `maskedmerge`
 * blends them by a mask of the outgoing beat's weight.
 */
const crossfadeStatements = (
	crossfades: ReadonlyArray<Crossfade>,
	frames: number,
	input: string,
	output: string,
): ReadonlyArray<string> => {
	const length = DRAFT_LOOK.crossfadeFrames;
	// The outgoing beat's weight steps down from 0.9 to 0.1, so no frame of the window is all one beat.
	const weights = new Map(
		crossfades.flatMap(({ start }) =>
			Array.from({ length }, (_, j) => [start + j, 1 - (j + 1) / (length + 1)] as const),
		),
	);
	const windows = crossfades.map(({ start }) => ({ from: start, to: start + length - 1 }));
	return [
		`${input}split=2[xm][xt]`,
		`[xm]select='not(${inRanges(
			crossfades.map((c) => c.extension),
			"n",
		)})',setpts=N[xmain]`,
		`[xt]select='not(${inRanges(
			crossfades.map((c) => c.head),
			"n",
		)})',setpts=N[xtail]`,
		`${maskSource(weights, frames)}[xmask]`,
		`[xmain][xtail][xmask]maskedmerge=${enabledOver(windows)}${output}`,
	];
};

/**
 * Every dip to white at once: white over the outgoing beat's last frames, rising to all white on
 * its last, then falling away over the incoming beat's first.
 */
const dipStatements = (
	starts: ReadonlyArray<number>,
	frames: number,
	input: string,
	output: string,
): ReadonlyArray<string> => {
	const length = DRAFT_LOOK.dipFrames;
	// A beat short enough to be dipped into and out of has frames in both dips: the whiter wins.
	const weights = new Map<number, number>();
	for (const start of starts) {
		const dip = [
			...Array.from({ length }, (_, j) => [start - length + j, (j + 1) / length] as const),
			...Array.from({ length }, (_, j) => [start + j, (length - j) / (length + 1)] as const),
		];
		for (const [frame, weight] of dip) {
			weights.set(frame, Math.max(weight, weights.get(frame) ?? 0));
		}
	}
	const windows = starts.map((start) => ({ from: start - length, to: start + length - 1 }));
	return [
		`color=c=white:s=${FRAME.width}x${FRAME.height}:r=${FRAME.fps},trim=end_frame=${frames},format=yuv420p,setsar=1[dwhite]`,
		`${maskSource(weights, frames)}[dmask]`,
		`${input}[dwhite][dmask]maskedmerge=${enabledOver(windows)}${output}`,
	];
};

/**
 * The filters that take the joined beats `input` (with their extensions) to the draft's frames
 * `output`, finished and cut. Undefined when no beat has a finish or a cut that can be drawn: the
 * draft's graph then stays exactly as before worlds had looks.
 */
export const worldLookStatements = (
	beats: ReadonlyArray<RenderBeat>,
	input: string,
	output: string,
): ReadonlyArray<string> | undefined => {
	const cuts = cutsOf(beats);
	const finished = beats.some((beat) => beat.finish !== undefined);
	if (!finished && cuts.every((cut) => cut === undefined)) return undefined;

	const extensions = extensionsOf(beats);
	const pieces = piecesOf(beats, extensions);
	const frames = beats.reduce((sum, beat) => sum + framesOf(beat), 0);
	return chained(
		[...finishStages(beats, pieces), ...cutStages(beats, cuts, pieces, frames)],
		input,
		output,
	);
};

/**
 * A still's finish, drawn as the draft draws its beat's: in yuv, with the same filters over its one
 * frame, so a cover or a preview shows the video's grade, grain and glow.
 */
export const stillFinishStatements = (
	finish: Finish,
	input: string,
	output: string,
): ReadonlyArray<string> => {
	const beat: RenderBeat = {
		start: 0,
		end: 1 / FRAME.fps,
		image: "",
		motion: { type: "hold", ratePctPerSec: 0 },
		finish,
	};
	return [
		`${input}format=yuv420p[fyuv]`,
		...chained(finishStages([beat], [{ from: 0, to: 0 }]), "[fyuv]", output),
	];
};

/** `stages` one after another: the first reads `input`, each the one before, the last writes `output`. */
const chained = (
	stages: ReadonlyArray<Stage>,
	input: string,
	output: string,
): ReadonlyArray<string> =>
	stages.flatMap((stage, k) =>
		stage(k === 0 ? input : `[wl${k}]`, k === stages.length - 1 ? output : `[wl${k + 1}]`),
	);

/** One step of the look: its filters from the `input` label to the `output` label. */
type Stage = (input: string, output: string) => ReadonlyArray<string>;

/** Grades in the list's order, then grain, in one chain; then each glow. */
const finishStages = (
	beats: ReadonlyArray<RenderBeat>,
	pieces: ReadonlyArray<Range>,
): ReadonlyArray<Stage> => {
	const grades = new Map(finishRanges(beats, pieces, (beat) => beat.finish?.grade));
	// In the list's order, so the graph doesn't depend on which beat comes first.
	const filters = [
		...Grade.literals.flatMap((grade) => {
			const ranges = grades.get(grade);
			return ranges === undefined
				? []
				: gradeFilters(grade).map((filter) => `${filter}:${enabledOver(ranges)}`);
		}),
		...finishRanges(beats, pieces, (beat) => beat.finish?.grain).map(
			([grain, ranges]) => `${grainFilter(grain)}:${enabledOver(ranges)}`,
		),
	];
	const glows = finishRanges(beats, pieces, (beat) => beat.finish?.glow).map(
		([glow, ranges]): Stage =>
			(input, output) =>
				glowStatements(glow, enabledOver(ranges), input, output, `g${glow}`),
	);
	return [
		...(filters.length === 0
			? []
			: [(input: string, output: string) => [`${input}${filters.join(",")}${output}`]]),
		...glows,
	];
};

/** The crossfades, then the dips, each one stage for every cut of its kind. */
const cutStages = (
	beats: ReadonlyArray<RenderBeat>,
	cuts: ReadonlyArray<Cut | undefined>,
	pieces: ReadonlyArray<Range>,
	frames: number,
): ReadonlyArray<Stage> => {
	const starts = startsOf(beats);
	const length = DRAFT_LOOK.crossfadeFrames;
	const crossfades = cuts.flatMap((cut, i): ReadonlyArray<Crossfade> => {
		const before = pieces[i - 1];
		const piece = pieces[i];
		const start = starts[i];
		if (cut !== "crossfade" || before === undefined || piece === undefined || start === undefined) {
			return [];
		}
		return [
			{
				extension: { from: before.to - length + 1, to: before.to },
				head: { from: piece.from, to: piece.from + length - 1 },
				start,
			},
		];
	});
	const dips = cuts.flatMap((cut, i) => (cut === "dip-white" ? [starts[i] ?? 0] : []));
	return [
		...(crossfades.length === 0
			? []
			: [
					(input: string, output: string) => crossfadeStatements(crossfades, frames, input, output),
				]),
		...(dips.length === 0
			? []
			: [(input: string, output: string) => dipStatements(dips, frames, input, output)]),
	];
};
