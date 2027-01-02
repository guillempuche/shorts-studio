// Bringing audio into a post: your own export, a saved reel's audio, a track made in the Suno,
// Fish Audio or ElevenLabs apps, or an AI voiceover. Someone else's audio is only a guide track:
// publish with the platform's in-app sound.
//
// Whatever comes in, audio or video, is converted to one format, in a file named from its content
// (`audio/audio-<hash>.m4a`). New audio changes the audio's hash: the transcript records the hash
// it was made from, so `freshnessOf` counts it out of date, and the beats and draft built from it.
// Speech too quiet to hear well is made as loud as a voice-over in that file, so everything that
// plays it agrees; the file the user gave stays as it was.

import { join } from "node:path";
import {
	agentStep,
	cliOf,
	fail,
	inputFile,
	isLink,
	MediaTools,
	type NextStep,
	RELATIVE_PATH,
	typed,
	userStep,
} from "@shorts-studio/kernel";
import {
	audioSoundWarning,
	defineOperation,
	Kind,
	modeOf,
	Origin,
	type Post,
	p,
	postDir,
	type RunMode,
	readPost,
	refuseArchived,
	SoundWarningField,
	soundWarningLines,
	updatePost,
} from "@shorts-studio/manifest";
import { Effect, Schema } from "effect";
import { keepAudio } from "../audio/audio-file.ts";
import {
	levelSpeech,
	RecordingWarningField,
	recordAgainStep,
	recordingWarningLines,
	recordingWarningOf,
} from "../audio/recording.ts";
import {
	audioLengthWarnings,
	LengthWarningsField,
	lengthWarningLines,
} from "../length-warnings.ts";
import { NextFields, nextFields, nextOf } from "./post.ts";

/**
 * Why new audio needs the post's full slug: on the wrong post, its transcript, beats and draft would
 * be out of date, and no command puts the earlier audio back.
 */
export const replacesAudio = (post: Post): string | undefined =>
	post.audio === undefined ? undefined : "it already has audio";

const SAVE_THE_VIDEO = "save the video in its app, if the app lets them, get it onto this computer";
const ADD_WHEN_POSTING = "they can add it in the app when posting, with no file";

/** When the file step fits, and what happens to the sound of someone else's video. */
const savedFileNote = (post: Post, origin: Origin): string => {
	// A storyteller's approved draft is the finished video, and a draft plays the post's audio.
	if (modeOf(post) === "storyteller")
		return `only for a video of their own: they ${SAVE_THE_VIDEO} and tell you where it is. Someone else's sound would stay in the finished video: ${ADD_WHEN_POSTING}`;

	const note = `only if it's theirs, or the pictures must follow that very sound: they ${SAVE_THE_VIDEO} and tell you where it is. If they only want the sound on the finished post, ${ADD_WHEN_POSTING}`;
	switch (origin) {
		case "mine":
			return `${note}; use origin others if it isn't theirs`;
		case "others":
			return `${note}; the CapCut export leaves it out`;
		case "ai":
			return note;
	}
};

/**
 * What to do with a link to a reel, in place of downloading it: ask what they liked, then make
 * something new. The very sound comes from a file they saved. Over MCP the download is left out: an
 * agent that sees a command passes it on, and most people have no terminal.
 */
const linkSteps = (
	post: Post,
	{ origin, kind }: { readonly origin: Origin; readonly kind: typeof Kind.Type },
	download: string,
	via: RunMode["via"],
): ReadonlyArray<NextStep> => [
	userStep(
		undefined,
		"ask only what they haven't said yet: is it their own video, or one they like? What do they like: the look, the music, the pace or the words? A screenshot in the chat helps you see the look",
	),
	post.script === undefined && post.audio === undefined
		? agentStep(
				"script_set",
				{ post: post.slug, text: "<script>" },
				{
					note: "once they've answered: a new script, then new music and pictures in that spirit",
				},
			)
		: agentStep(
				"post_create",
				{ post: "<new-name>" },
				{
					note: "once they've answered: this post already has its story, so something new goes in a post of its own",
				},
			),
	agentStep(
		"source_import",
		{ post: post.slug, file: "<saved-file>", origin, kind },
		{ or: true, note: savedFileNote(post, origin) },
	),
	...(via === "mcp"
		? []
		: [
				{
					...userStep(
						download,
						"downloads the link and imports its audio: only if they say they use a terminal. An agent that has one may run it for them",
					),
					or: true,
				},
			]),
];

export const sourceImport = defineOperation({
	name: "source_import",
	description:
		"Import an audio or video file as the post's audio (converted to an .m4a of its own in audio/; it returns the path). origin: mine (your own), others (a saved reel: guide track only), ai (generated). kind: speech or music. Warns, without failing, when it runs past a platform's limit (lengthWarnings), when it's someone else's sound (soundWarning), and when the user's own recording would be better made again (recordingWarning): tell the user. Quiet speech is made as loud as an AI voice by itself. Takes a file on this computer, not a link: for a link to a reel or TikTok they like, first ask what they liked and make something new. For its very sound, they save the video in its app and give you the file's path.",
	params: {
		post: p.string("Post slug"),
		file: p.string(`Path to an audio or video file; ${RELATIVE_PATH}`),
		origin: p.literals(Origin.literals, "Who made the audio"),
		kind: p.literals(
			Kind.literals,
			"speech (gets captions and beats from words) or music (beats on a grid)",
		),
	},
	output: Schema.Struct({
		file: Schema.String,
		durationSec: Schema.Finite,
		...LengthWarningsField,
		...SoundWarningField,
		...RecordingWarningField,
		...NextFields,
	}),
	surface: "cli-and-mcp",
	spends: false,
	perPost: ["file"],
	hints: { readonly: false, destructive: false, idempotent: true, openWorld: false },
	needsFullSlug: (_, post) => replacesAudio(post),
	run: Effect.fn("source_import")(function* (input, ctx, mode) {
		if (isLink(input.file)) {
			// The post first, so the steps it gives are ones that can run.
			const post = yield* readPost(ctx, input.post);
			yield* refuseArchived(post, "source import");
			const { file: url, origin, kind } = input;
			const download = cliOf("source_download", { url, post: post.slug, origin, kind });

			const fixWithoutDownload = `Ask what they liked about it and make something new. For its very sound, ${
				modeOf(post) === "storyteller"
					? "add it in the app when posting"
					: "save the video in its app and import the file"
			}`;
			return yield* fail(
				"usage",
				`${url} is a link, and source import takes a file.`,
				mode.via === "mcp"
					? `${fixWithoutDownload}.`
					: `${fixWithoutDownload}, or in a terminal: ${typed(download)}`,
				linkSteps(post, input, download, mode.via),
			);
		}
		const source = yield* inputFile(input.file, "Check the path and try again.");
		const media = yield* MediaTools;
		const streams = yield* media.audioStreams(source);
		if (streams === undefined || streams === 0) {
			return yield* fail(
				"usage",
				streams === undefined
					? `${source} isn't audio or video that ffmpeg can read.`
					: `${source} has no audio track.`,
				"Pass an audio file, or a video with sound: m4a, mp3, wav, mp4 or mov.",
			);
		}
		yield* refuseArchived(yield* readPost(ctx, input.post), "source import");
		const dir = postDir(ctx, input.post);
		// Music keeps its level: its quiet parts are meant.
		const { raiseDb, problem } =
			input.kind === "speech" ? yield* levelSpeech(source) : { raiseDb: 0, problem: undefined };
		const audio = yield* keepAudio(dir, {
			kind: "audio",
			name: source,
			make: (output) =>
				media
					.extractAudio(source, output, raiseDb)
					.pipe(
						Effect.mapError((error) =>
							fail(
								error.code,
								`${source} couldn't be converted to audio: ${error.message}`,
								error.fix,
							),
						),
					),
			silent: (peak) =>
				fail(
					"usage",
					`${source} is silent: its loudest point is ${Number.isFinite(peak) ? `${peak.toFixed(1)} dBFS` : "digital silence"}.`,
					"Check the recording's level, or that the right file was exported.",
				),
		});
		const post = yield* updatePost(ctx, input.post, "source import", (post) =>
			Effect.succeed({
				...post,
				audio: { ...audio, origin: input.origin, kind: input.kind, source },
			}),
		);
		// Nobody here can record someone else's speech again, and an AI's may come with its own music.
		const recordingWarning = recordingWarningOf(input.origin === "mine" ? problem : undefined);
		const next = yield* nextOf(ctx, post);
		return {
			file: join(dir, audio.file),
			durationSec: audio.durationSec,
			...audioLengthWarnings(post),
			...audioSoundWarning(post),
			...recordingWarning,
			...(recordingWarning.recordingWarning === undefined
				? next
				: nextFields([recordAgainStep, ...next.nextSteps])),
		};
	}),
	render: (o) =>
		[
			`Imported ${o.durationSec.toFixed(1)} s of audio to ${o.file}`,
			...lengthWarningLines(o.lengthWarnings),
			...soundWarningLines(o.soundWarning),
			...recordingWarningLines(o.recordingWarning),
			`Next: ${o.next}`,
		].join("\n"),
});
