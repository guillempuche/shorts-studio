// The image beats' part of a draft's ffmpeg graph. Each image is read once and upscaled on its
// own, then every still goes through one zoompan, which moves each for exactly its beat's frames.
// One looping input per beat held about 130 MB each for the whole run; a still now costs about
// 28 MB (docs/research/render-memory.md). The frames are the same as with one chain per beat.

import {
	type ImageBeat,
	isClipBeat,
	MAX_ZOOM,
	motionCurve,
	type RenderBeat,
	type Travel,
} from "@shorts-studio/domain/render/numbers";
import type { Motion } from "@shorts-studio/domain/story/numbers";
import { type Focus, FRAME, framesOf } from "@shorts-studio/manifest";

/** Each image is upscaled before the zoom: zoompan on a full-size frame visibly jitters. */
const UPSCALE = { width: 2496, height: 4448 } as const;

/** A number the way ffmpeg's filters get it: six decimals. */
export const fixed = (n: number): string => n.toFixed(6);
/** A zoom written the way earlier versions did, so their drafts' commands stay the same. */
const zoomLiteral = (zoom: number): string => (zoom === 1 ? "1" : fixed(zoom));

/**
 * One axis of the view: the room left by the zoom, times where the curve puts the view in it.
 * `runsOn` keeps it within the image while the beat is drawn on past its end.
 */
const position = (axis: "iw" | "ih", travel: Travel, t: string, runsOn: boolean): string => {
	if (travel.from === 0.5 && travel.to === 0.5) return `${axis}/2-(${axis}/zoom/2)`;
	const along = `${travel.from}+${fixed(travel.to - travel.from)}*${t}`;
	return `(${axis}-${axis}/zoom)*(${runsOn ? `clip(${along},0,1)` : along})`;
};

/** zoompan's expressions for moving one still. */
export interface MotionExpressions {
	readonly z: string;
	readonly x: string;
	readonly y: string;
}

/**
 * zoompan expressions for one beat, from the same numbers as `motionAt`. zoompan's `on` counts
 * every frame it has made, so a beat whose still starts at output frame `firstFrame` counts its
 * own frames from `on-firstFrame`. x and y always stay within [0, size − size/zoom], so the view
 * never leaves the image. A beat that `runsOn` under a crossfade keeps moving past its last
 * frame, its zoom held between 1 and `1 + MAX_ZOOM` and its view within the image.
 */
export const motionExpressions = (
	motion: Motion,
	frames: number,
	firstFrame = 0,
	runsOn = false,
): MotionExpressions => {
	const curve = motionCurve(motion, frames);
	const frame = firstFrame === 0 ? "on" : `(on-${firstFrame})`;
	const t = `(${frame}/${Math.max(1, frames - 1)})`;
	const { from, to, ease } = curve.zoom;
	const change = to - from;
	const zoom =
		ease === "none"
			? zoomLiteral(from)
			: `${zoomLiteral(from)}${change < 0 ? "-" : "+"}${fixed(Math.abs(change))}*${
					ease === "punch" ? `min(${frame}/${curve.punchFrames},1)` : t
				}`;
	// Only a linear zoom keeps changing past the beat's last frame: a punch stops at its own frames.
	const z = runsOn && ease === "linear" ? `clip(${zoom},1,${fixed(1 + MAX_ZOOM)})` : zoom;
	return { z, x: position("iw", curve.x, t, runsOn), y: position("ih", curve.y, t, runsOn) };
};

/**
 * One expression that is `leaves[in]` for zoompan's input frame `in`, the still being moved. A
 * balanced tree of `if(lt(in,…))`, so it nests ⌈log₂ n⌉ deep: ffmpeg refuses about 97 nested
 * `if`s or 100 summed terms, fewer than a long post's beats. `first` is the `in` of
 * `leaves[0]`, for the halves the tree recurses into.
 */
export const byStill = (leaves: ReadonlyArray<string>, first = 0): string => {
	const [leaf] = leaves;
	if (leaf === undefined || leaves.every((other) => other === leaf)) return leaf ?? "";
	const half = Math.ceil(leaves.length / 2);
	return `if(lt(in,${first + half}),${byStill(leaves.slice(0, half), first)},${byStill(leaves.slice(half), first + half)})`;
};

/**
 * An image beat's input: the image read once. Only its first frame is used, so an animated image
 * can't push later beats' stills along.
 */
export const imageInput = (beat: ImageBeat): ReadonlyArray<string> => ["-i", beat.image];

/**
 * The filter that cuts a picture to 9:16 around `focus`, before it's scaled: what stays is the
 * same shape as the frame, so nothing is stretched. Whole even numbers, so a 4:2:0 draft and an
 * RGB preview cut the same pixels; at least 2, for a picture a few pixels wide.
 */
export const cropToFrame = ({ x, y }: Focus): string => {
	const { width, height } = FRAME;
	return (
		`crop=w='max(2,2*floor(min(iw,ih*${width}/${height})/2))':h='max(2,2*floor(min(ih,iw*${height}/${width})/2))':` +
		`x='2*floor((iw-ow)*${fixed(x)}/2)':y='2*floor((ih-oh)*${fixed(y)}/2)'`
	);
};

/**
 * Input `i`'s first frame upscaled on its own, as `[s{i}]`: the same pixels as before joining,
 * cropped first when it has a focus.
 */
const upscaledStill = (i: number, focus: Focus | undefined): string =>
	`[${i}:v]trim=end_frame=1,${focus === undefined ? "" : `${cropToFrame(focus)},`}scale=${UPSCALE.width}:${UPSCALE.height},setsar=1[s${i}]`;

/** A run of image beats with no clip between them, and where it sits in the moving stills. */
interface Stretch {
	/** The index of its first beat, which labels it `[v{beat}]`. */
	readonly beat: number;
	/** Its first frame in the moving stills, which hold only image beats' frames. */
	readonly from: number;
	readonly frames: number;
}

/**
 * The stretches of image beats between clip beats, in order. Each beat holds its frames and its
 * `extensions`, the frames it's drawn on under a crossfade into the next beat.
 */
const stretchesOf = (
	beats: ReadonlyArray<RenderBeat>,
	extensions: ReadonlyArray<number>,
): ReadonlyArray<Stretch> => {
	// `next` is the beat right after a stretch: an image beat there extends it, a clip ends it.
	const stretches: Array<Stretch & { next: number }> = [];
	let from = 0;
	beats.forEach((beat, i) => {
		if (isClipBeat(beat)) return;
		const frames = framesOf(beat) + (extensions[i] ?? 0);
		const last = stretches.at(-1);
		if (last?.next === i) {
			stretches[stretches.length - 1] = { ...last, frames: last.frames + frames, next: i + 1 };
		} else {
			stretches.push({ beat: i, from, frames, next: i + 1 });
		}
		from += frames;
	});
	return stretches;
};

/**
 * One zoompan moving each still `in` for its beat's frames, with that beat's motion, and on for
 * its extension, if any.
 */
const zoompanOf = (stills: ReadonlyArray<{ beat: ImageBeat; extension: number }>): string => {
	let firstFrame = 0;
	const moves = stills.map(({ beat, extension }) => {
		const frames = framesOf(beat);
		const runsOn = extension > 0;
		// zoompan's `d` is how many frames it makes from one input frame: here, the beat's.
		const move = {
			...motionExpressions(beat.motion, frames, firstFrame, runsOn),
			d: String(frames + extension),
		};
		firstFrame += frames + extension;
		return move;
	});
	const pick = (key: "z" | "x" | "y" | "d") => byStill(moves.map((move) => move[key]));
	return (
		`zoompan=z='${pick("z")}':x='${pick("x")}':y='${pick("y")}':d='${pick("d")}'` +
		`:s=${FRAME.width}x${FRAME.height}:fps=${FRAME.fps},setsar=1`
	);
};

/**
 * The filters for every image beat, ending in one `[v{i}]` per stretch, labelled by its first
 * beat. The stills are joined and moved once; between clips, `split` hands each stretch its own
 * frames by range. Empty when there are no image beats. `extensions` are the frames each beat is
 * drawn on past its end.
 */
export const movingStills = (
	beats: ReadonlyArray<RenderBeat>,
	extensions: ReadonlyArray<number> = [],
): ReadonlyArray<string> => {
	const stills = beats.flatMap((beat, i) => (isClipBeat(beat) ? [] : [{ beat, i }]));
	if (stills.length === 0) return [];
	const stretches = stretchesOf(beats, extensions);
	const joined =
		`${stills.map(({ i }) => `[s${i}]`).join("")}concat=n=${stills.length}:v=1:a=0,` +
		zoompanOf(stills.map(({ beat, i }) => ({ beat, extension: extensions[i] ?? 0 })));
	const [only] = stretches;
	const moved =
		stretches.length === 1 && only !== undefined
			? [`${joined}[v${only.beat}]`]
			: [
					`${joined},split=${stretches.length}${stretches.map(({ beat }) => `[m${beat}]`).join("")}`,
					...stretches.map(
						({ beat, from, frames }) =>
							`[m${beat}]trim=start_frame=${from}:end_frame=${from + frames},setpts=PTS-STARTPTS[v${beat}]`,
					),
				];
	return [...stills.map(({ beat, i }) => upscaledStill(i, beat.focus)), ...moved];
};

/** The labels a draft's beats are joined from, in order: each stretch of images, each clip. */
export const pieceLabels = (beats: ReadonlyArray<RenderBeat>): ReadonlyArray<string> => {
	const stretchStarts = new Set(stretchesOf(beats, []).map(({ beat }) => beat));
	return beats.flatMap((beat, i) => (isClipBeat(beat) || stretchStarts.has(i) ? [`[v${i}]`] : []));
};
