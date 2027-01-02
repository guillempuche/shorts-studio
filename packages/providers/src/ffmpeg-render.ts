// The ffmpeg command for a draft: per beat, a still moving the way its story moment calls for
// (ffmpeg-stills.ts) or a clip cropped at its focus, cut exactly on the beat boundaries, captions
// burned in, and the post's audio underneath, with any clip's own sound mixed under it.
// 1080×1920 at 30 fps.

import { MUSIC } from "@shorts-studio/domain/audio/numbers";
import {
	CLIP,
	type ClipBeat,
	isClipBeat,
	type RenderBeat,
} from "@shorts-studio/domain/render/numbers";
import { FRAME, frameOf, framesOf } from "@shorts-studio/manifest";
import type { StillPicture } from "@shorts-studio/usecases/render/ports";
import { filterPath } from "./ass-fonts.ts";
import { extensionsOf, stillFinishStatements, worldLookStatements } from "./ffmpeg-looks.ts";
import { cropToFrame, fixed, imageInput, movingStills, pieceLabels } from "./ffmpeg-stills.ts";

/** Bump when beats move, cut or encode differently: it blocks exporting older approvals. */
export const RENDERER_VERSION = 2;

/**
 * Bump when the ASS template in captions.ts or its timing changes; "ass-1" snaps to frames,
 * "ass-2" draws from the look's font files and colours, the hook scaled with the text.
 */
export const ASS_VERSION = "ass-2";

/**
 * What is drawn over the beats: nothing, an ASS file (libass) with the folder of the font files it
 * names, or a text layer read from stdin.
 */
export type TextInput =
	| { readonly kind: "none" }
	| { readonly kind: "ass"; readonly file: string; readonly fontsDir: string }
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
	if (text.kind === "ass") {
		return `[vcat]subtitles=filename=${text.file}:fontsdir=${filterPath(text.fontsDir)}[vout]`;
	}
	if (text.kind === "none") return "[vcat]null[vout]";
	return (
		`[${layerIndex}:v]format=yuva420p[text];` +
		`[vcat][text]overlay=x=0:y=${text.band.top}:format=yuv420:eof_action=endall[vout]`
	);
};

/**
 * How long an input is read: its beat's frames, any it's drawn on under a crossfade, and a little
 * more, so trim has them all.
 */
const readFor = (beat: RenderBeat, extension: number): string =>
	((framesOf(beat) + extension) / FRAME.fps + 0.1).toFixed(3);

/** A clip's working copy starts at the clip's start. A held one is read to its end. */
const clipInput = (beat: ClipBeat, extension: number): ReadonlyArray<string> => [
	...(beat.clip.hold ? [] : ["-t", readFor(beat, extension)]),
	"-i",
	beat.clip.file,
];

/**
 * The working copy (30 fps, at least 1080×1920) cut to exactly its beat's frames and cropped at
 * its focus, as `[v{i}]`. A held clip repeats its last frame for as long as the beat needs. Under
 * a crossfade out it plays on for `extension` frames, repeating its last if it ends first.
 */
const clipPicture = (beat: ClipBeat, i: number, extension: number): string => {
	const { width, height } = FRAME;
	const { focus, hold } = beat.clip;
	const pad = hold
		? "tpad=stop_mode=clone:stop=-1,"
		: extension > 0
			? `tpad=stop_mode=clone:stop=${extension},`
			: "";
	return (
		`[${i}:v]${pad}` +
		`trim=end_frame=${framesOf(beat) + extension},setpts=PTS-STARTPTS,` +
		`crop=${width}:${height}:(iw-${width})*${fixed(focus.x)}:(ih-${height})*${fixed(focus.y)},` +
		"setsar=1" +
		`[v${i}]`
	);
};

/** A clip beat's own sound, cut to its beat, quieter, and moved to where the beat starts. */
const clipSound = (beat: ClipBeat, i: number): string =>
	`[${i}:a]atrim=end=${fixed(framesOf(beat) / FRAME.fps)},asetpts=PTS-STARTPTS,` +
	`volume=${CLIP.underDb}dB,adelay=${Math.round((frameOf(beat.start) * 1000) / FRAME.fps)}:all=1[a${i}]`;

/**
 * The music bed (input `index`), cut to the video, ducked by the voice (`[key]`) while it speaks.
 * It was set `MUSIC.underVoiceLu` under the voice when it was made, so it isn't turned down here.
 */
const bedSound = (index: number, seconds: number): ReadonlyArray<string> => {
	const { threshold, ratio, attackMs, releaseMs } = MUSIC.duck;
	return [
		`[${index}:a]atrim=end=${fixed(seconds)},asetpts=PTS-STARTPTS[bed]`,
		`[bed][key]sidechaincompress=threshold=${threshold}:ratio=${ratio}:attack=${attackMs}:release=${releaseMs}[ducked]`,
	];
};

/** How long the video is: its beats' frames, at 30 fps. */
const videoSeconds = (beats: ReadonlyArray<RenderBeat>): number =>
	beats.reduce((sum, beat) => sum + framesOf(beat), 0) / FRAME.fps;

/**
 * The output cut to the video's length. `-shortest` ended it the same way, 15 ms sooner, but held
 * about 1 GB of frames to line the streams up. Cut here, not where the audio is read: an input
 * `-t` changed which sample rate a clip's mixed sound brought the audio to.
 */
const cutToVideo = (beats: ReadonlyArray<RenderBeat>): ReadonlyArray<string> => [
	"-t",
	fixed(videoSeconds(beats)),
];

/**
 * The audio filters when some clip beat plays its own sound or music goes under the voice: all of
 * it under the post's audio (or silence as long as the video), mixed at full level, with a limiter
 * so the sum never clips. Undefined when neither: the post's audio then goes out as it is.
 */
const soundMix = (
	beats: ReadonlyArray<RenderBeat>,
	audio: string | undefined,
	musicIndex: number | undefined,
): ReadonlyArray<string> | undefined => {
	const sounding = beats.flatMap((beat, i) =>
		isClipBeat(beat) && beat.clip.sound === "under" ? [{ beat, i }] : [],
	);
	if (sounding.length === 0 && musicIndex === undefined) return undefined;
	const seconds = videoSeconds(beats);
	const source =
		audio === undefined
			? `anullsrc=r=48000:cl=stereo:d=${fixed(seconds)}`
			: `[${beats.length}:a]anull`;
	// The voice is also the key the bed ducks under.
	const base = musicIndex === undefined ? `${source}[base]` : `${source},asplit=2[base][key]`;
	const under = [
		...(musicIndex === undefined ? [] : ["[ducked]"]),
		...sounding.map(({ i }) => `[a${i}]`),
	];
	return [
		base,
		...(musicIndex === undefined ? [] : bedSound(musicIndex, seconds)),
		...sounding.map(({ beat, i }) => clipSound(beat, i)),
		`[base]${under.join("")}amix=inputs=${under.length + 1}:duration=first:normalize=0,alimiter=limit=0.97[aout]`,
	];
};

/**
 * The ffmpeg arguments for a sequence of beats. Without `audio` the output is silent unless a clip
 * plays its own sound. `text` says what is drawn over them: nothing for CapCut clips and a draft
 * with no text. `music` goes under the audio, ducked while the voice speaks.
 */
export const renderArgs = (
	beats: ReadonlyArray<RenderBeat>,
	audio: string | undefined,
	text: TextInput,
	output: string,
	music?: string,
): ReadonlyArray<string> => {
	// The frames each beat is drawn on past its end, under a crossfade into the next.
	const extensions = extensionsOf(beats);
	const inputs = beats.flatMap((beat, i) =>
		isClipBeat(beat) ? clipInput(beat, extensions[i] ?? 0) : imageInput(beat),
	);
	const clipPictures = beats.flatMap((beat, i) =>
		isClipBeat(beat) ? [clipPicture(beat, i, extensions[i] ?? 0)] : [],
	);
	const pieces = pieceLabels(beats);
	// The worlds' finishes and cuts, between the joined beats and the text. None: as before.
	const look = worldLookStatements(beats, "[vlong]", "[vcat]");
	// concat puts each piece on a microsecond clock and rounds down, so after a cut a frame could
	// come just before the text layer's frame of its number and get the one before: whole frames.
	const concat = `${pieces.join("")}concat=n=${pieces.length}:v=1:a=0,settb=1/${FRAME.fps},setpts=N${look === undefined ? "[vcat]" : "[vlong]"}`;
	// Inputs are numbered in order: one per beat (an image or a clip), then the audio, then the
	// text layer, then the music last, so adding it moves no other input.
	const audioIndex = beats.length;
	const layerIndex = beats.length + (audio === undefined ? 0 : 1);
	const musicIndex = music === undefined ? undefined : layerIndex + (text.kind === "layer" ? 1 : 0);
	const mix = soundMix(beats, audio, musicIndex);
	const audioOut =
		mix !== undefined
			? ["-map", "[aout]"]
			: audio === undefined
				? ["-an"]
				: ["-map", `${audioIndex}:a`];
	const encodesAudio = mix !== undefined || audio !== undefined;
	return [
		"-hide_banner",
		"-loglevel",
		"error",
		"-y",
		...inputs,
		...(audio === undefined ? [] : ["-i", audio]),
		...(text.kind === "layer" ? layerInput(text.band.height) : []),
		...(music === undefined ? [] : ["-i", music]),
		"-filter_complex",
		[
			...movingStills(beats, extensions),
			...clipPictures,
			concat,
			...(look ?? []),
			textFilter(text, layerIndex),
			...(mix ?? []),
		].join(";"),
		"-map",
		"[vout]",
		...audioOut,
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
		...(encodesAudio ? ["-c:a", "aac", "-b:a", "192k", ...cutToVideo(beats)] : []),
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

/** A frame of nothing: what a beat with no image or clip shows. */
export const NO_PICTURE_COLOUR = "0x3a3a3a";

/** The still's input, and the filter that makes it a 1080×1920 frame as `[pic]`. */
const stillPicture = (
	source: StillPicture,
): { readonly input: ReadonlyArray<string>; readonly filter: string } => {
	const { width, height } = FRAME;
	if (source.kind === "image") {
		const { zoom, x, y } = source.view;
		// The view zoompan takes of this frame, cropped from the image itself: in RGB, so crop
		// doesn't round its corner to even pixels as it does on 4:2:0.
		return {
			input: ["-i", source.file],
			filter:
				`[0:v]format=rgb24,${source.focus === undefined ? "" : `${cropToFrame(source.focus)},`}crop=w=iw/${fixed(zoom)}:h=ih/${fixed(zoom)}:` +
				`x=(iw-ow)*${fixed(x)}:y=(ih-oh)*${fixed(y)},scale=${width}:${height},setsar=1[pic]`,
		};
	}
	if (source.kind === "clip") {
		return {
			input: ["-ss", fixed(source.second), "-i", source.file],
			filter:
				`[0:v]crop=${width}:${height}:(iw-${width})*${fixed(source.focus.x)}:` +
				`(ih-${height})*${fixed(source.focus.y)},setsar=1[pic]`,
		};
	}
	return {
		input: [
			"-f",
			"lavfi",
			"-i",
			`color=c=${NO_PICTURE_COLOUR}:s=${width}x${height}:r=${FRAME.fps}`,
		],
		filter: "[0:v]setsar=1[pic]",
	};
};

/**
 * The still's input and filters, its world's finish drawn over it when it has one. Without one,
 * as before finishes, so stills keep their arguments.
 */
const finishedStill = (
	source: StillPicture,
): { readonly input: ReadonlyArray<string>; readonly filter: string } => {
	const picture = stillPicture(source);
	if (source.kind === "none" || source.finish === undefined) return picture;
	return {
		input: picture.input,
		filter: [
			picture.filter.replace(/\[pic\]$/u, "[unfinished]"),
			...stillFinishStatements(source.finish, "[unfinished]", "[pic]"),
		].join(";"),
	};
};

/** The text over a still: libass at the frame's own time, or the one band picture held over it. */
const stillText = (text: TextInput, frame: number): string => {
	// libass gets the time ffmpeg gives each frame of the draft: the frame's number at 1/30 s.
	const timed = `[pic]settb=1/${FRAME.fps},setpts=${frame}`;
	if (text.kind === "ass") {
		return `${timed},subtitles=filename=${text.file}:fontsdir=${filterPath(text.fontsDir)}[shown]`;
	}
	if (text.kind === "none") return `${timed}[shown]`;
	// The band arrives once, at time 0: `repeat` holds it under the later frame, where the
	// draft's `endall` would end the output before it.
	return (
		`${timed}[timed];[1:v]format=rgba[text];` +
		`[timed][text]overlay=x=0:y=${text.band.top}:eof_action=repeat[shown]`
	);
};

/** A picture's height at `width`, keeping 9:16 as the frame does. */
export const heightAt = (width: number): number => Math.round((width * FRAME.height) / FRAME.width);

/**
 * The ffmpeg arguments for one frame of the draft as a picture: `source` with `text` drawn as it
 * shows on `frame`, scaled to `width`. A JPEG or a PNG by `output`'s extension.
 */
export const stillArgs = (
	source: StillPicture,
	text: TextInput,
	frame: number,
	width: number,
	output: string,
): ReadonlyArray<string> => {
	const picture = finishedStill(source);
	return [
		"-hide_banner",
		"-loglevel",
		"error",
		"-y",
		...picture.input,
		...(text.kind === "layer" ? layerInput(text.band.height) : []),
		"-filter_complex",
		`${picture.filter};${stillText(text, frame)};[shown]scale=${width}:${heightAt(width)}[out]`,
		"-map",
		"[out]",
		"-frames:v",
		"1",
		...(output.endsWith(".png") ? [] : ["-q:v", "2"]),
		"-update",
		"1",
		output,
	];
};
