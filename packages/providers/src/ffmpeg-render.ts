/**
 * The ffmpeg command for a draft: one still per beat moving the way its story moment calls for,
 * cut exactly on the beat boundaries, captions burned in, and the post's audio underneath.
 * 1080×1920 at 30 fps.
 */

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

/**
 * The ffmpeg arguments for a sequence of beats. Without `audio` the output is silent; without
 * `captionsAss` (an ASS file) nothing is burned in, as for CapCut clips and a draft with no text.
 */
export const renderArgs = (
	beats: ReadonlyArray<RenderBeat>,
	audio: string | undefined,
	captionsAss: string | undefined,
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
	const captions =
		captionsAss === undefined
			? "[vcat]null[vout]"
			: `[vcat]subtitles=filename=${captionsAss}[vout]`;
	return [
		"-hide_banner",
		"-loglevel",
		"error",
		"-y",
		...inputs,
		...(audio === undefined ? [] : ["-i", audio]),
		"-filter_complex",
		[...zoomed, concat, captions].join(";"),
		"-map",
		"[vout]",
		...(audio === undefined ? ["-an"] : ["-map", `${beats.length}:a`]),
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
