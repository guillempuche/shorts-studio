// The ffmpeg command for a draft: one still per beat moving the way its story moment calls for,
// cut exactly on the beat boundaries, captions burned in, and the post's audio underneath.
// 1080×1920 at 30 fps.

import {
	FRAME,
	framesOf,
	type Motion,
	motionCurve,
	type RenderBeat,
	type Travel,
} from "@shorts-studio/domain/direction";

/** Bump when beats move, cut or encode differently: it blocks exporting older approvals. */
export const RENDERER_VERSION = 2;

/** Bump when the ASS template in captions.ts or its timing changes; "ass-1" snaps to frames. */
export const ASS_VERSION = "ass-1";

/** Each image is upscaled before the zoom: zoompan on a full-size frame visibly jitters. */
const UPSCALE = { width: 2496, height: 4448 } as const;

const fixed = (n: number): string => n.toFixed(6);
/** A zoom written the way earlier versions did, so their drafts' commands stay the same. */
const zoomLiteral = (zoom: number): string => (zoom === 1 ? "1" : fixed(zoom));

/** One axis of the view: the room left by the zoom, times where the curve puts the view in it. */
const position = (axis: "iw" | "ih", travel: Travel, t: string): string =>
	travel.from === 0.5 && travel.to === 0.5
		? `${axis}/2-(${axis}/zoom/2)`
		: `(${axis}-${axis}/zoom)*(${travel.from}+${fixed(travel.to - travel.from)}*${t})`;

/**
 * zoompan expressions for one beat, from the same numbers as `motionAt`. `on` counts output
 * frames from 0; x and y always stay within [0, size − size/zoom], so the view never leaves the
 * image.
 */
export const motionExpressions = (
	motion: Motion,
	frames: number,
): { readonly z: string; readonly x: string; readonly y: string } => {
	const curve = motionCurve(motion, frames);
	const t = `(on/${Math.max(1, frames - 1)})`;
	const { from, to, ease } = curve.zoom;
	const change = to - from;
	const z =
		ease === "none"
			? zoomLiteral(from)
			: `${zoomLiteral(from)}${change < 0 ? "-" : "+"}${fixed(Math.abs(change))}*${
					ease === "punch" ? `min(on/${curve.punchFrames},1)` : t
				}`;
	return { z, x: position("iw", curve.x, t), y: position("ih", curve.y, t) };
};

/** What is drawn over the beats: nothing, an ASS file (libass), or a text layer read from stdin. */
export type TextInput =
	| { readonly kind: "none" }
	| { readonly kind: "ass"; readonly file: string }
	| { readonly kind: "layer"; readonly band: { readonly top: number; readonly height: number } };

/** A text layer arrives as raw RGBA pictures of its band on stdin, one per frame. */
const layerInput = (height: number): ReadonlyArray<string> => [
	"-f",
	"rawvideo",
	"-pix_fmt",
	"rgba",
	"-s",
	`${FRAME.width}x${height}`,
	"-framerate",
	String(FRAME.fps),
	"-i",
	"pipe:0",
];

/**
 * The filter that draws the text over `[vcat]`. The layer is blended in the video's own 4:2:0
 * format and only over its band: blending whole RGBA frames added 26–35 s to a 66 s draft. When
 * the layer ends early, the video ends with it (`endall`) rather than going on without text.
 */
const textFilter = (text: TextInput, layerIndex: number): string => {
	if (text.kind === "ass") return `[vcat]subtitles=filename=${text.file}[vout]`;
	if (text.kind === "none") return "[vcat]null[vout]";
	return (
		`[${layerIndex}:v]format=yuva420p[text];` +
		`[vcat][text]overlay=x=0:y=${text.band.top}:format=yuv420:eof_action=endall[vout]`
	);
};

/**
 * The ffmpeg arguments for a sequence of beats. Without `audio` the output is silent. `text` says
 * what is drawn over them: nothing for CapCut clips and a draft with no text.
 */
export const renderArgs = (
	beats: ReadonlyArray<RenderBeat>,
	audio: string | undefined,
	text: TextInput,
	output: string,
): ReadonlyArray<string> => {
	const inputs = beats.flatMap((beat) => [
		"-loop",
		"1",
		"-framerate",
		String(FRAME.fps),
		"-t",
		(framesOf(beat) / FRAME.fps + 0.1).toFixed(3),
		"-i",
		beat.image,
	]);
	const zoomed = beats.map((beat, i) => {
		const frames = framesOf(beat);
		const { z, x, y } = motionExpressions(beat.motion, frames);
		return (
			`[${i}:v]scale=${UPSCALE.width}:${UPSCALE.height},` +
			`zoompan=z='${z}':x='${x}':y='${y}':d=1:s=${FRAME.width}x${FRAME.height}:fps=${FRAME.fps},` +
			`trim=end_frame=${frames},setpts=PTS-STARTPTS,setsar=1[v${i}]`
		);
	});
	const concat = `${beats.map((_, i) => `[v${i}]`).join("")}concat=n=${beats.length}:v=1:a=0[vcat]`;
	// Inputs are numbered in order: the beats, then the audio, then the text layer.
	const audioIndex = beats.length;
	const layerIndex = beats.length + (audio === undefined ? 0 : 1);
	return [
		"-hide_banner",
		"-loglevel",
		"error",
		"-y",
		...inputs,
		...(audio === undefined ? [] : ["-i", audio]),
		...(text.kind === "layer" ? layerInput(text.band.height) : []),
		"-filter_complex",
		[...zoomed, concat, textFilter(text, layerIndex)].join(";"),
		"-map",
		"[vout]",
		...(audio === undefined ? ["-an"] : ["-map", `${audioIndex}:a`]),
		"-c:v",
		"libx264",
		"-preset",
		"medium",
		"-crf",
		"20",
		"-pix_fmt",
		"yuv420p",
		"-r",
		String(FRAME.fps),
		...(audio === undefined ? [] : ["-c:a", "aac", "-b:a", "192k", "-shortest"]),
		"-movflags",
		"+faststart",
		output,
	];
};

/**
 * The captions and hook alone, for CapCut: the text layer padded to the full frame, everything
 * but the text transparent, in ProRes 4444, which keeps the alpha. As many frames as are written.
 */
export const overlayArgs = (
	band: { readonly top: number; readonly height: number },
	output: string,
): ReadonlyArray<string> => [
	"-hide_banner",
	"-loglevel",
	"error",
	"-y",
	...layerInput(band.height),
	"-vf",
	`pad=${FRAME.width}:${FRAME.height}:0:${band.top}:color=black@0`,
	"-c:v",
	"prores_ks",
	"-profile:v",
	"4444",
	"-pix_fmt",
	"yuva444p10le",
	"-r",
	String(FRAME.fps),
	output,
];
