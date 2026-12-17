import type { ClipBeat } from "@shorts-studio/domain/render/numbers";
import { DEFAULT_MOTION } from "@shorts-studio/domain/story/numbers";
import type { StillPicture } from "@shorts-studio/usecases/render/ports";
import { describe, expect, it } from "vitest";
import { NO_PICTURE_COLOUR, renderArgs, stillArgs } from "./ffmpeg-render.ts";

const twoBeats = [
	{ start: 0, end: 2, image: "images/beat-00.jpg", motion: DEFAULT_MOTION },
	{ start: 2, end: 4, image: "images/beat-01.jpg", motion: DEFAULT_MOTION },
];

const filterOf = (args: ReadonlyArray<string>): string =>
	args[args.indexOf("-filter_complex") + 1] ?? "";

const clipBeat = (start: number, end: number, clip: Partial<ClipBeat["clip"]> = {}): ClipBeat => ({
	start,
	end,
	clip: { file: "clips/walk.mp4", focus: { x: 0.5, y: 0.5 }, sound: "mute", hold: false, ...clip },
});

describe("renderArgs", () => {
	it("should burn the captions and keep the post's audio", () => {
		// GIVEN two beats, the post's audio and captions
		// WHEN the ffmpeg arguments are built
		const args = renderArgs(
			twoBeats,
			"audio/audio.m4a",
			{ kind: "ass", file: "captions.ass", fontsDir: "/cache/fonts/0123" },
			"out.mp4",
		);

		// THEN the beats are joined and the captions filter runs last
		const filter = filterOf(args);
		expect(filter).toContain("[s0][s1]concat=n=2:v=1:a=0,zoompan=");
		expect(filter).toContain("[v0]concat=n=1:v=1:a=0,settb=1/30,setpts=N[vcat]");
		expect(
			filter.endsWith("[vcat]subtitles=filename=captions.ass:fontsdir=/cache/fonts/0123[vout]"),
		).toBe(true);
		// AND the audio, the input after the images, is mapped into the output
		expect(args).toContain("2:a");
		expect(args.at(-1)).toBe("out.mp4");
	});

	it("should cut the output to the video's length, with no -shortest", () => {
		// GIVEN beats over 4 s and the post's audio
		// WHEN the arguments are built
		const args = renderArgs(twoBeats, "audio/audio.m4a", { kind: "none" }, "out.mp4").join(" ");

		// THEN the output ends with the video's 4 s, so nothing waits to line the streams up
		expect(args).toContain("-c:a aac -b:a 192k -t 4.000000 -movflags");
		expect(args).toContain("-y -i images/beat-00.jpg -i images/beat-01.jpg -i audio/audio.m4a");
		expect(args).not.toContain("-shortest");
	});

	it("should make a silent video without captions when neither is given", () => {
		// GIVEN two beats and no audio or captions, as for a CapCut clip
		// WHEN the ffmpeg arguments are built
		const args = renderArgs(twoBeats, undefined, { kind: "none" }, "clip.mp4");

		// THEN nothing is burned in and the output has no audio track
		expect(filterOf(args).endsWith("[vcat]null[vout]")).toBe(true);
		expect(args).toContain("-an");
		expect(args).not.toContain("-shortest");
	});

	it("should read each image once and move every still with one zoompan", () => {
		// GIVEN two image beats: a punch-in, then a pan
		const beats = [
			{
				start: 0,
				end: 1.4,
				image: "images/beat-00.jpg",
				motion: { type: "push-punch", ratePctPerSec: 0 },
			},
			{
				start: 1.4,
				end: 3.9,
				image: "images/beat-01.png",
				motion: { type: "pan-left", ratePctPerSec: 2.5 },
			},
		] as const;

		// WHEN the arguments for a draft are built
		const draft = renderArgs(
			beats,
			"audio/audio.m4a",
			{ kind: "ass", file: "captions.ass", fontsDir: "fonts" },
			"draft.mp4",
		);

		// THEN each image is an input read once, its first frame upscaled, and one zoompan moves the
		// punch-in for 42 frames, then the pan for 75 counted from its own first frame. Approved
		// drafts still export: the export checks the post's inputs and RENDERER_VERSION, and the
		// frames are the same (ffmpeg-render.integration.test.ts)
		expect(draft.join(" ")).toBe(
			"-hide_banner -loglevel error -y -i images/beat-00.jpg -i images/beat-01.png -i audio/audio.m4a -filter_complex [0:v]trim=end_frame=1,scale=2496:4448,setsar=1[s0];[1:v]trim=end_frame=1,scale=2496:4448,setsar=1[s1];[s0][s1]concat=n=2:v=1:a=0,zoompan=z='if(lt(in,1),1+0.120000*min(on/14,1),1.080000)':x='if(lt(in,1),iw/2-(iw/zoom/2),(iw-iw/zoom)*(0.85+-0.700000*((on-42)/74)))':y='ih/2-(ih/zoom/2)':d='if(lt(in,1),42,75)':s=1080x1920:fps=30,setsar=1[v0];[v0]concat=n=1:v=1:a=0,settb=1/30,setpts=N[vcat];[vcat]subtitles=filename=captions.ass:fontsdir=fonts[vout] -map [vout] -map 2:a -c:v libx264 -preset medium -crf 20 -pix_fmt yuv420p -r 30 -c:a aac -b:a 192k -t 3.900000 -movflags +faststart draft.mp4",
		);
	});

	it("should crop a clip beat at its focus for exactly its frames, with no motion", () => {
		// GIVEN an image beat, then a clip beat from 2 s to 3.234 s focused left of centre
		const args = renderArgs(
			[twoBeats[0] as (typeof twoBeats)[number], clipBeat(2, 3.234, { focus: { x: 0.2, y: 0.5 } })],
			"audio/audio.m4a",
			{ kind: "none" },
			"out.mp4",
		);

		// WHEN the clip's part of the filter is read
		const clip =
			filterOf(args)
				.split(";")
				.find((part) => part.startsWith("[1:v]")) ?? "";

		// THEN it's cut to round(3.234·30) − round(2·30) = 37 frames and cropped at the focus
		expect(clip).toBe(
			"[1:v]trim=end_frame=37,setpts=PTS-STARTPTS,crop=1080:1920:(iw-1080)*0.200000:(ih-1920)*0.500000,setsar=1[v1]",
		);
		expect(clip).not.toContain("zoompan");
		// AND its working copy is read just past its beat, and the post's audio goes out as it is
		expect(args.join(" ")).toContain("-t 1.333 -i clips/walk.mp4");
		expect(args).toContain("2:a");
	});

	it("should count a clip beat's input before the audio and the text layer", () => {
		// GIVEN an image beat and a clip beat whose sound plays, the post's audio and a text layer
		const args = renderArgs(
			[twoBeats[0] as (typeof twoBeats)[number], clipBeat(2, 4, { sound: "under" })],
			"audio/audio.m4a",
			{ kind: "layer", band: { top: 400, height: 900 } },
			"out.mp4",
		);

		// WHEN the arguments are built
		const filter = filterOf(args);

		// THEN the audio is input 2 and the text layer, read from stdin, input 3
		expect(filter).toContain("[2:a]anull[base]");
		expect(filter).toContain("[3:v]format=yuva420p[text]");
		expect(args.join(" ")).toContain("-i audio/audio.m4a -f rawvideo");
	});

	it("should hold a held clip's last frame for the rest of its beat", () => {
		// GIVEN a held clip beat
		// WHEN the arguments are built
		const args = renderArgs([clipBeat(0, 5, { hold: true })], undefined, { kind: "none" }, "o.mp4");

		// THEN its last frame is repeated, it's still cut to the beat, and the whole copy is read
		expect(filterOf(args)).toMatch(/^\[0:v\]tpad=stop_mode=clone:stop=-1,trim=end_frame=150,/);
		expect(args.join(" ")).toContain("-y -i clips/walk.mp4");
	});

	it("should mix a clip's own sound under the post's audio, from its beat's start", () => {
		// GIVEN an image beat and a clip beat from 2 s whose sound plays under
		const args = renderArgs(
			[twoBeats[0] as (typeof twoBeats)[number], clipBeat(2, 4, { sound: "under" })],
			"audio/audio.m4a",
			{ kind: "none" },
			"out.mp4",
		);

		// WHEN the arguments are built
		const filter = filterOf(args);

		// THEN the clip's sound is cut to its beat, lowered and delayed to 2 s
		expect(filter).toContain(
			"[1:a]atrim=end=2.000000,asetpts=PTS-STARTPTS,volume=-14dB,adelay=2000:all=1[a1]",
		);
		// AND mixed under the post's audio without lowering it, then limited
		expect(filter).toContain("[2:a]anull[base]");
		expect(filter).toContain(
			"[base][a1]amix=inputs=2:duration=first:normalize=0,alimiter=limit=0.97[aout]",
		);
		expect(args).toContain("[aout]");
		expect(args).not.toContain("2:a");
	});

	it("should give a silent job a clip's sound over silence as long as the video", () => {
		// GIVEN one clip beat of 2 s whose sound plays, and no post audio, as for a CapCut clip
		// WHEN the arguments are built
		const args = renderArgs(
			[clipBeat(0, 2, { sound: "under" })],
			undefined,
			{ kind: "none" },
			"c.mp4",
		);

		// THEN the sound is mixed over 2 s of silence and encoded
		expect(filterOf(args)).toContain("anullsrc=r=48000:cl=stereo:d=2.000000[base]");
		expect(args).not.toContain("-an");
		expect(args).toContain("aac");
	});

	it("should leave a muted clip's sound out", () => {
		// GIVEN a clip beat whose sound is muted, and no post audio
		// WHEN the arguments are built
		const args = renderArgs([clipBeat(0, 2)], undefined, { kind: "none" }, "c.mp4");

		// THEN the video is silent
		expect(filterOf(args)).not.toContain(":a]");
		expect(args).toContain("-an");
	});

	it("should cut each beat to exactly its own frames", () => {
		// GIVEN a beat from 0 to 1.234 s
		// WHEN the ffmpeg arguments are built
		const beat = { start: 0, end: 1.234, image: "a.jpg", motion: DEFAULT_MOTION };
		const args = renderArgs([beat], undefined, { kind: "none" }, "o.mp4");

		// THEN the beat's still is moved for round(1.234 × 30) = 37 frames
		expect(filterOf(args)).toContain(":d='37':");
	});
});

describe("renderArgs with a music bed", () => {
	it("should only add the bed to the audio: the pictures, their inputs and the text stay as they were", () => {
		// GIVEN two beats, the voice-over, captions as a text layer, with and without a bed
		const layer = { kind: "layer", band: { top: 1200, height: 400 } } as const;
		const without = renderArgs(twoBeats, "audio/voice.m4a", layer, "draft.mp4");
		const withBed = renderArgs(twoBeats, "audio/voice.m4a", layer, "draft.mp4", "audio/music.m4a");

		// THEN the bed is the last input, after the text layer, so no other input moves
		const inputs = (args: ReadonlyArray<string>) =>
			args.flatMap((arg, i) => (args[i - 1] === "-i" ? [arg] : []));
		expect(inputs(withBed)).toEqual([...inputs(without), "audio/music.m4a"]);
		// AND every picture filter is the same; only the audio mix is added
		const videoPart = (args: ReadonlyArray<string>) =>
			filterOf(args)
				.split(";")
				.filter((part) => !/(\[\d+:a\]|anull|amix|sidechain|\[bed\]|\[key\])/u.test(part));
		expect(videoPart(withBed)).toEqual(videoPart(without));
		// AND the bed ducks under the voice, mixed and limited into the output
		expect(filterOf(withBed)).toContain("[2:a]anull,asplit=2[base][key]");
		expect(filterOf(withBed)).toContain("[4:a]atrim=end=4.000000,asetpts=PTS-STARTPTS[bed]");
		expect(filterOf(withBed)).toContain("[bed][key]sidechaincompress=");
		expect(filterOf(withBed)).toContain(
			"[base][ducked]amix=inputs=2:duration=first:normalize=0,alimiter=limit=0.97[aout]",
		);
		expect(withBed).toContain("[aout]");
	});
});
describe("stillArgs", () => {
	const image: StillPicture = {
		kind: "image",
		file: "/posts/p/images/beat-01.jpg",
		view: { zoom: 1.08, x: 0.25, y: 0.5 },
	};
	const filterOf = (args: ReadonlyArray<string>) => args[args.indexOf("-filter_complex") + 1] ?? "";

	it("should draw a world's finish over the picture in yuv, as the draft does, and nothing without one", () => {
		// GIVEN the same image without a finish, and faded with a soft glow
		const plain = filterOf(stillArgs(image, { kind: "none" }, 0, 540, "/p/frame.jpg"));
		const finished = filterOf(
			stillArgs(
				{ ...image, finish: { grade: "faded", glow: "soft" } },
				{ kind: "none" },
				0,
				540,
				"/p/frame.jpg",
			),
		);

		// WHEN their filters are compared
		// THEN the plain one has no look, and the finished one grades and glows in yuv before the text
		expect(plain).not.toContain("lutyuv");
		expect(finished).toContain("[unfinished]format=yuv420p[fyuv]");
		expect(finished).toContain("lutyuv=y=val*0.84+22");
		expect(finished).toContain("gblur=sigma=18");
		expect(finished).toContain("[pic]settb=1/30");
	});

	it("should crop the image to the view zoompan takes, then time the frame for libass", () => {
		// GIVEN an image at zoom 1.08, its view a quarter across, under ASS captions
		// WHEN its still at frame 369 is asked for, 540 wide
		const args = stillArgs(
			image,
			{ kind: "ass", file: "captions.ass", fontsDir: "/cache/fonts/abc" },
			369,
			540,
			"/posts/p/previews/frame.jpg",
		);

		// THEN it crops in RGB to that view and scales to the frame
		expect(filterOf(args)).toContain(
			"format=rgb24,crop=w=iw/1.080000:h=ih/1.080000:x=(iw-ow)*0.250000:y=(ih-oh)*0.500000,scale=1080:1920",
		);
		// AND libass gets the frame's own time, then the picture is 540×960
		expect(filterOf(args)).toContain(
			"settb=1/30,setpts=369,subtitles=filename=captions.ass:fontsdir=",
		);
		expect(filterOf(args)).toContain("[shown]scale=540:960[out]");
		// AND it writes one JPEG frame
		expect(args.slice(-7)).toEqual([
			"-frames:v",
			"1",
			"-q:v",
			"2",
			"-update",
			"1",
			"/posts/p/previews/frame.jpg",
		]);
	});

	it("should hold the one Takumi band over the frame, where the draft's overlay would end", () => {
		// GIVEN a text band read from stdin
		// WHEN a still is asked for, as a PNG
		const args = stillArgs(
			image,
			{ kind: "layer", band: { top: 600, height: 700 } },
			40,
			1080,
			"/out/frame.png",
		);

		// THEN the band is one raw RGBA picture on stdin, held with eof_action=repeat
		expect(args).toContain("pipe:0");
		expect(filterOf(args)).toContain("overlay=x=0:y=600:eof_action=repeat[shown]");
		expect(filterOf(args)).not.toContain("endall");
		// AND a PNG takes no JPEG quality
		expect(args).not.toContain("-q:v");
	});

	it("should seek a clip to its frame before reading it, and crop at its focus", () => {
		// GIVEN a clip at 1.5 s, focused low and left
		const clip: StillPicture = {
			kind: "clip",
			file: "/posts/p/clips/c.mp4",
			second: 1.5,
			focus: { x: 0.2, y: 0.8 },
		};

		// WHEN its still is asked for
		const args = stillArgs(clip, { kind: "none" }, 45, 540, "/out/frame.jpg");

		// THEN it seeks before the input, and crops 1080×1920 at the focus
		expect(args.slice(4, 8)).toEqual(["-ss", "1.500000", "-i", "/posts/p/clips/c.mp4"]);
		expect(filterOf(args)).toContain("crop=1080:1920:(iw-1080)*0.200000:(ih-1920)*0.800000");
	});

	it("should draw a grey frame for a beat with nothing to show", () => {
		// GIVEN no picture
		// WHEN its still is asked for
		const args = stillArgs({ kind: "none" }, { kind: "none" }, 0, 540, "/out/frame.jpg");

		// THEN the input is a grey frame
		expect(args).toContain(`color=c=${NO_PICTURE_COLOUR}:s=1080x1920:r=30`);
	});
});
