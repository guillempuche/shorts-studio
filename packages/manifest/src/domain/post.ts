// `post.json`: the one file that records everything about a post.
//
// Commands write it; a hand edit is checked on the next read. Every generated output is saved
// with an `inputHash`, the hash of everything it was made from. A change to any of those
// inputs (a new prompt, a re-cut beat) then marks it stale. The stage is worked out from this
// file, never stored: see `stageOf`.

import { hashOf } from "@shorts-studio/kernel";
import { Schema, Struct } from "effect";
import { CENTRE, Focus } from "./beat-media.ts";
import { BrandName } from "./brand-name.ts";
import { CaptionEdits } from "./caption-edits.ts";
import { Carousel, CarouselPlatform } from "./carousel.ts";
import {
	ApprovedPictures,
	CharacterName,
	ContinuityStepAside,
	Reference,
	type Reference as ReferenceType,
	referencesOf,
} from "./characters.ts";
import { BeatClip } from "./clip.ts";
import { PostCopy } from "./copy.ts";
import { Covers } from "./cover.ts";
import { Decision, Via, ViaFields } from "./decision.ts";
import { Mode } from "./mode.ts";
import { frameOf, Moment, MotionType } from "./numbers.ts";
import { Origin } from "./origin.ts";
import { DraftBeat, ReviewedNote, replaceWaiting, WaitingNotes } from "./review-notes.ts";
import { BeatFlag } from "./safety-flag.ts";
import { Reading } from "./stats.ts";
import { ApprovedWorldPictures, WorldName, worldNameOf, worldReferencesOf } from "./world.ts";

export const MANIFEST_VERSION = 1;
export const SCHEMA_URL =
	"https://raw.githubusercontent.com/guillempuche/shorts-studio/main/schemas/post.schema.json";

export const Platform = Schema.Literals(["instagram", "tiktok", "youtube", "other"]);
export type Platform = typeof Platform.Type;
export const Kind = Schema.Literals(["speech", "music"]);

/**
 * Whether the user turned on the platform's AI label when they uploaded. It's the user's act in
 * the platform's app; shorts-studio only records their answer.
 */
export const AiLabel = Schema.Literals(["on", "off"]);
export type AiLabel = typeof AiLabel.Type;

/**
 * Where the post went up. `aiLabel` is absent, meaning unknown rather than off, when it wasn't
 * asked for: the post had no parts made by AI, or was published before the label was asked for.
 */
export const PublishedEntry = Schema.Struct({
	platform: Platform,
	url: Schema.String,
	at: Schema.String,
	aiLabel: Schema.optionalKey(AiLabel),
	/** How it did there, one reading per day, oldest first (`post stats`). */
	stats: Schema.optionalKey(Schema.Array(Reading)),
});
export type PublishedEntry = typeof PublishedEntry.Type;

/** What a post puts on a platform. One post may put both on the same one. */
export const Publishable = Schema.Literals(["video", "carousel"]);
export type Publishable = typeof Publishable.Type;

/**
 * Where the post's carousel went up. What was posted is kept here, not looked up in `carousel`,
 * whose slides may change or go afterwards.
 */
export const PublishedCarousel = Schema.Struct({
	...PublishedEntry.fields,
	platform: CarouselPlatform,
	/** The render that went up (`CarouselRender.id`). */
	render: Schema.String,
	/** How many slides it had. */
	slides: Schema.Int,
	/** Its first slide's title. */
	hook: Schema.String,
});
export type PublishedCarousel = typeof PublishedCarousel.Type;

const Generated = {
	file: Schema.String,
	hash: Schema.String,
	inputHash: Schema.String,
};

/** The audio a video played when it was made: which file, and whose sound it was said to be then. */
export const PlayedSound = Schema.Struct({ hash: Schema.String, origin: Origin });
export type PlayedSound = typeof PlayedSound.Type;

export const Word = Schema.Struct({
	text: Schema.String,
	start: Schema.Finite,
	end: Schema.Finite,
});
export type Word = typeof Word.Type;

/** What a transcription returns, and what `transcript.json` holds: language, text, word timings. */
export const Transcript = Schema.Struct({
	language: Schema.String,
	text: Schema.String,
	words: Schema.Array(Word),
});
export type Transcript = typeof Transcript.Type;

/**
 * Where a paid request's media is, saved from its result before the download: the provider keeps
 * a result for less time than its media, so a download cut short is fetched again from here.
 */
export const SavedMedia = Schema.Struct({
	url: Schema.String,
	/** The provider's safety checker flagged the image. */
	flagged: Schema.optionalKey(Schema.Literal(true)),
});
export type SavedMedia = typeof SavedMedia.Type;

/** Where a request's media is, as `post.json` keeps it: the flag only when it's set. */
export const savedMediaOf = (media: {
	readonly url: string;
	readonly flagged?: boolean | undefined;
}): SavedMedia => ({
	url: media.url,
	...(media.flagged === true ? { flagged: true as const } : {}),
});

/** A paid request that was submitted but whose result isn't saved yet. */
export const Pending = Schema.Struct({
	provider: Schema.String,
	model: Schema.String,
	requestId: Schema.String,
	/** Saved from the submit reply, so running again checks this request instead of paying again. */
	statusUrl: Schema.String,
	responseUrl: Schema.String,
	inputHash: Schema.String,
	seed: Schema.Int,
	ledgerId: Schema.String,
	/** The beat's prompt it was sent for, without the brand's style. Older requests don't have it. */
	prompt: Schema.optionalKey(Schema.String),
	/** What was reserved for it, for its attempt's record. Older requests don't have it. */
	usd: Schema.optionalKey(Schema.Finite),
	/**
	 * The styles it was sent with, its world's then the brand's, for its attempt's record. Older
	 * requests don't have it.
	 */
	style: Schema.optionalKey(Schema.String),
	/** The world it was made in, if any. */
	world: Schema.optionalKey(WorldName),
	/** What its world asked it to leave out, as sent. */
	avoid: Schema.optionalKey(Schema.Array(Schema.String)),
	/** Sent by `image generate --try`: once fetched, it's an attempt beside the current image. */
	tried: Schema.optionalKey(Schema.Literal(true)),
	/** Sent by `world offer`: once fetched, a look offered for the opening beat. */
	offered: Schema.optionalKey(Schema.Literal(true)),
	/** Why the previous beat's image wasn't sent to a continuing beat for the model's sake. */
	continuity: Schema.optionalKey(ContinuityStepAside),
	/** The experiment its attempt is tagged with (`--experiment`). */
	experiment: Schema.optionalKey(Schema.String),
	/** The reference pictures it was sent with; none when absent. */
	references: Schema.optionalKey(Schema.Array(Reference)),
	/** Where its image is, once its result was read. */
	media: Schema.optionalKey(SavedMedia),
});

export type Pending = typeof Pending.Type;

/**
 * A paid clip request (`clip animate`), saved before waiting like an image's. It stays on the beat
 * until its clip is on the beat, so a run cut short at any point fetches or converts it free.
 */
export const ClipRequest = Schema.Struct({
	provider: Schema.String,
	model: Schema.String,
	requestId: Schema.String,
	statusUrl: Schema.String,
	responseUrl: Schema.String,
	ledgerId: Schema.String,
	usd: Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0)),
	/** The motion prompt it was sent with. */
	prompt: Schema.String,
	/** What the beat's image showed when it was sent (`shownImageHash`). */
	image: Schema.String,
	/** Where that image was cropped, for its attempt's record. */
	focus: Schema.optionalKey(Focus),
	/** The length asked for, in seconds: what's reserved and paid for. */
	askedSec: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
	/** As `AiClip.inputHash`: what the clip on the beat will be matched by. */
	inputHash: Schema.String,
	/** Where its video is, once its result was read. */
	media: Schema.optionalKey(SavedMedia),
	/** Set once the video is downloaded and recorded: only converting it is left. */
	attempt: Schema.optionalKey(Schema.String),
});
export type ClipRequest = typeof ClipRequest.Type;

/**
 * A beat the user chose in review to turn into AI video. It names the beat by its first and last
 * frame, so it counts across renders while the beat keeps them, and never for a beat cut
 * differently that took its number.
 */
export const Mark = Schema.Struct({
	/** The beat's number when it was marked, for messages. */
	beat: Schema.Int,
	firstFrame: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
	lastFrame: Schema.Int,
	at: Schema.String,
}).check(
	Schema.makeFilter((mark) =>
		mark.lastFrame >= mark.firstFrame
			? undefined
			: { path: ["lastFrame"], issue: "a beat's last frame can't come before its first" },
	),
);
export type Mark = typeof Mark.Type;

export const BeatImage = Schema.Struct({
	...Generated,
	provider: Schema.String,
	model: Schema.String,
	seed: Schema.Int,
	source: Schema.Literals(["generated", "imported"]),
	/** Who made an imported image: `ai` for one made by AI elsewhere, such as a Midjourney download. */
	origin: Schema.optionalKey(Origin),
	/** The world it was made in; none for an image made in none, or before worlds. */
	world: Schema.optionalKey(Schema.String),
	/** The beat's prompt it was made from, without the brand's style. Older images don't have it. */
	prompt: Schema.optionalKey(Schema.String),
	/** Its line in the post's history.jsonl. Images made before history was kept don't have one. */
	attempt: Schema.optionalKey(Schema.String),
	/** The user chose it with `attempt pick`, so `image generate` keeps it like an imported one. */
	picked: Schema.optionalKey(Schema.Literal(true)),
	/** The reference pictures it was made from; none when absent. */
	references: Schema.optionalKey(Schema.Array(Reference)),
	/** Why the previous beat's image wasn't sent with it for the model's sake, though it continues. */
	continuity: Schema.optionalKey(ContinuityStepAside),
	/**
	 * Where a picture that isn't 9:16 is cropped. None for a 9:16 one, nor for one imported before
	 * crops existed, which the draft still stretches.
	 */
	focus: Schema.optionalKey(Focus),
});

/**
 * What a beat's image shows, as one hash: its file's, with its crop when it has one. What was made
 * from it (a cover, an AI clip) records this, so moving the crop puts that out of date too.
 */
export const shownImageHash = (image: Pick<typeof BeatImage.Type, "hash" | "focus">): string =>
	image.focus === undefined ? image.hash : hashOf(image.hash, image.focus);

/**
 * Whether an AI clip that recorded `made` shows what `image` shows now. One from before crops
 * recorded the file's hash alone, and was sent the picture's centre.
 */
export const isMadeFrom = (
	image: Pick<typeof BeatImage.Type, "hash" | "focus">,
	made: string,
): boolean =>
	made === shownImageHash(image) ||
	(made === image.hash && image.focus?.x === CENTRE.x && image.focus.y === CENTRE.y);

/** Whether AI made a beat's image: generated here, or imported from an AI made elsewhere. */
export const isAiImage = (image: Pick<typeof BeatImage.Type, "source" | "origin">): boolean =>
	image.source === "generated" || image.origin === "ai";

export const Beat = Schema.Struct({
	index: Schema.Int,
	start: Schema.Finite,
	end: Schema.Finite,
	text: Schema.String,
	/** The story moment: sets the beat's length range and default motion (packages/domain/src/story/numbers.ts). */
	moment: Schema.optionalKey(Moment),
	/** Replaces the moment's motion type. */
	motion: Schema.optionalKey(MotionType),
	prompt: Schema.optionalKey(Schema.String),
	/** The characters it shows, whose approved reference pictures go with its image request. */
	characters: Schema.optionalKey(Schema.Array(CharacterName)),
	/** Its own world, in place of the post's: its style, avoid list, model and pictures. */
	world: Schema.optionalKey(WorldName),
	/** Changed by `image generate --reroll`, so the same prompt gives a new image. */
	seed: Schema.optionalKey(Schema.Int),
	/** Drawn from the beat before's current image, sent as one of its reference pictures. */
	continues: Schema.optionalKey(Schema.Boolean),
	image: Schema.optionalKey(BeatImage),
	pending: Schema.optionalKey(Pending),
	/** Its last planned image request came back flagged by the provider's safety checker. */
	flagged: Schema.optionalKey(BeatFlag),
	/** Video shown in place of the image: no image or prompt needed, and no motion. */
	clip: Schema.optionalKey(BeatClip),
	clipRequest: Schema.optionalKey(ClipRequest),
});
export type Beat = typeof Beat.Type;

/** A post's folder name, which is also its slug: lowercase letters, digits and dashes. */
export const Slug = Schema.String.check(Schema.isPattern(/^[a-z0-9][a-z0-9-]{0,99}$/u));

/** What a page edit changed. */
export const PageEditKind = Schema.Literals(["script", "hook", "prompt", "captions"]);
export type PageEditKind = typeof PageEditKind.Type;

/** An edit the user made and confirmed on the review page: its record in post.json. */
export const PageEdit = Schema.Struct({
	at: Schema.String,
	what: PageEditKind,
	/** The beat whose prompt changed. */
	beat: Schema.optionalKey(Schema.Int),
	/** The passkey that signed it, or `computer`. */
	passkey: Schema.String,
	batch: Schema.String,
});
export type PageEdit = typeof PageEdit.Type;

export const Post = Schema.Struct({
	$schema: Schema.optionalKey(Schema.String),
	manifestVersion: Schema.Literal(MANIFEST_VERSION),
	slug: Slug,
	createdAt: Schema.String,
	/** Goes up by one on every write. Each write re-reads the file under the post's lock first. */
	revision: Schema.Int,
	/** The brand profile every command on the post draws, prompts and speaks with. Unset: brand.json. */
	brand: Schema.optionalKey(BrandName),
	/**
	 * The world its beats use unless one names another: `post create --world`, else the brand's
	 * default when the post was created, so a later default never changes it.
	 */
	world: Schema.optionalKey(WorldName),
	/**
	 * How the person works on this post, from `post create --mode` or their config at creation, so
	 * a later change of config never changes it. Unset: `creator`, as for posts made before modes.
	 */
	mode: Schema.optionalKey(Mode),
	/** The post `post fork` made this one from, by slug. */
	forkedFrom: Schema.optionalKey(Slug),
	/** The look the user picked from `world offer`'s images of the opening beat (`world pick`). */
	lookPicked: Schema.optionalKey(
		Schema.Struct({
			world: WorldName,
			/** The offered attempt that became the opening beat's image. */
			attempt: Schema.String,
			at: Schema.String,
			...ViaFields,
		}),
	),
	brief: Schema.optionalKey(
		Schema.Struct({
			title: Schema.optionalKey(Schema.String),
			notes: Schema.optionalKey(Schema.String),
		}),
	),
	script: Schema.optionalKey(
		Schema.Struct({
			file: Schema.String,
			hash: Schema.String,
			/** The script hash that was approved; a later edit needs a new approval. */
			approvedHash: Schema.optionalKey(Schema.String),
			/** The audio hash when it was approved, if there was audio. New audio needs approving. */
			approvedAudio: Schema.optionalKey(Schema.String),
			/** Each beat's image prompt as approved, in order ("" for none). */
			approvedPrompts: Schema.optionalKey(Schema.Array(Schema.String)),
			/**
			 * Each beat's characters as approved, in order. Absent when no beat named one, as for
			 * scripts approved before characters existed.
			 */
			approvedCharacters: Schema.optionalKey(Schema.Array(Schema.Array(CharacterName))),
			/** The pictures of each character the beats name, as approved: exactly what's sent. */
			approvedPictures: Schema.optionalKey(ApprovedPictures),
			/**
			 * Each beat's world as approved, in order ("" for none). Absent when no beat had one, as
			 * for scripts approved before worlds existed.
			 */
			approvedWorlds: Schema.optionalKey(Schema.Array(Schema.String)),
			/** The pictures of each world the beats use, as approved: exactly what's sent. */
			approvedWorldPictures: Schema.optionalKey(ApprovedWorldPictures),
			/**
			 * Whether each beat continues from the one before, in order, as approved: the link, not the
			 * picture. Absent when no beat continued, as for scripts approved before continuity.
			 */
			approvedContinues: Schema.optionalKey(Schema.Array(Schema.Boolean)),
			approvedAt: Schema.optionalKey(Schema.String),
			/** Where the approval came from: `ViaFields`, prefixed, since they sit among the script's. */
			approvedVia: Schema.optionalKey(Via),
			approvedPasskey: Schema.optionalKey(Schema.String),
			approvedBatch: Schema.optionalKey(Schema.String),
			/**
			 * Each voice the script names, as `provider:voiceId`, when it was approved: a voice that
			 * changes in the library afterwards needs approving again before it speaks.
			 */
			approvedVoices: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
			/** On-screen title for the first seconds of the draft (3–7 words). */
			hook: Schema.optionalKey(Schema.String),
			/** What the script's header asks for: a voice-over, its language, and music (packages/domain/src/spoken.ts). */
			spoken: Schema.optionalKey(
				Schema.Struct({
					voice: Schema.optionalKey(Schema.String),
					/** Every voice the script speaks with, its own first. */
					voices: Schema.Array(Schema.String),
					language: Schema.optionalKey(Schema.String),
					music: Schema.optionalKey(Schema.String),
				}),
			),
		}),
	),
	audio: Schema.optionalKey(
		Schema.Struct({
			file: Schema.String,
			hash: Schema.String,
			origin: Origin,
			kind: Kind,
			durationSec: Schema.Finite,
			source: Schema.String,
			/** Its line in history.jsonl, when `audio voice` or `audio music` made it. */
			attempt: Schema.optionalKey(Schema.String),
			/**
			 * The approved script it was read or made from, by hash: it's what the user approved, so it
			 * doesn't count as new audio to approve again.
			 */
			fromScript: Schema.optionalKey(Schema.String),
		}),
	),
	/** Music under the voice-over (`audio music --under`), mixed into the draft and its own track in CapCut. */
	music: Schema.optionalKey(
		Schema.Struct({
			file: Schema.String,
			hash: Schema.String,
			origin: Origin,
			durationSec: Schema.Finite,
			source: Schema.String,
			attempt: Schema.optionalKey(Schema.String),
			fromScript: Schema.optionalKey(Schema.String),
			/** The voice-over it was made for, by attempt: a new voice-over needs a new bed. */
			forVoice: Schema.optionalKey(Schema.String),
		}),
	),
	transcript: Schema.optionalKey(
		Schema.Struct({
			...Generated,
			provider: Schema.String,
			model: Schema.String,
			language: Schema.String,
			/** The hash of the audio it was made from. Older transcripts don't have it. */
			audioHash: Schema.optionalKey(Schema.String),
		}),
	),
	/** Spelling fixes, dropped words and caption breaks, by word number: `caption fix`, `caption break`. */
	captionEdits: Schema.optionalKey(CaptionEdits),
	beats: Schema.optionalKey(
		Schema.Struct({
			inputHash: Schema.String,
			/**
			 * What the beats were cut from (the transcript, or the audio for music), before any
			 * re-cut by moment. Older plans don't have it.
			 */
			sourceHash: Schema.optionalKey(Schema.String),
			items: Schema.Array(Beat),
		}),
	),
	draft: Schema.optionalKey(
		Schema.Struct({
			...Generated,
			/** The video renderer's version, part of the post's own inputs (`inputHash`). */
			rendererVersion: Schema.Int,
			durationSec: Schema.Finite,
			/**
			 * How the draft's text was drawn. A different look renders the draft again, but never
			 * blocks exporting an approved one. Drafts from before the split don't have it: their
			 * `inputHash` mixes the look into the post's own inputs.
			 */
			look: Schema.optionalKey(
				Schema.Struct({
					text: Schema.Literals(["ass", "takumi"]),
					textVersion: Schema.String,
					hash: Schema.String,
				}),
			),
			/**
			 * Each beat's frames as this draft showed them, so notes and the review page name the beat
			 * that was on screen even after the beats are cut again. Older drafts don't have them.
			 */
			beats: Schema.optionalKey(Schema.Array(DraftBeat)),
			/**
			 * Some beat was rendered with its world's draft hints. While a world can't be read, only a
			 * draft with hints counts as out of date: one without can't have been changed by it.
			 */
			hinted: Schema.optionalKey(Schema.Literal(true)),
			/** The post's audio can be another by now. Older drafts don't have it. */
			sound: Schema.optionalKey(PlayedSound),
		}),
	),
	/** Notes taken on the draft or the slides that wait for the user's review to take them in. */
	waitingNotes: Schema.optionalKey(WaitingNotes),
	aiGenerated: Schema.optionalKey(Schema.Boolean),
	/** The user's evening check of the draft whose hash it names. */
	review: Schema.optionalKey(
		Schema.Struct({
			decision: Decision,
			at: Schema.String,
			draftHash: Schema.String,
			note: Schema.optionalKey(Schema.String),
			beatNotes: Schema.optionalKey(
				Schema.Array(Schema.Struct({ beat: Schema.Int, note: Schema.String })),
			),
			/** Notes tied to a frame (the review page, `--note-at`), each with its draft's hash. */
			notes: Schema.optionalKey(Schema.Array(ReviewedNote)),
			/** Beats chosen for AI video before marks were kept by frame: count only for this review. */
			animate: Schema.optionalKey(Schema.Array(Schema.Int)),
			...ViaFields,
		}),
	),
	/** Beats the user chose in review to turn into AI video (`post review --animate`). */
	marks: Schema.optionalKey(Schema.Array(Mark)),
	/** Edits the user made and confirmed on the review page, oldest first. */
	pageEdits: Schema.optionalKey(Schema.Array(PageEdit)),
	/** The finished video, after polishing (usually in CapCut). */
	final: Schema.optionalKey(
		Schema.Struct({
			file: Schema.String,
			hash: Schema.String,
			at: Schema.String,
			/** Its length, measured when it was recorded; missing on posts finalized before it was kept. */
			durationSec: Schema.optionalKey(Schema.Finite),
			/**
			 * Its draft's, when it's that same file: what another file plays can't be known. For a draft
			 * from before drafts recorded theirs, the audio the post had when this was finalized.
			 */
			sound: Schema.optionalKey(PlayedSound),
		}),
	),
	/** Where the video went up, one entry per platform: it means the video is out. */
	published: Schema.optionalKey(Schema.Array(PublishedEntry)),
	/** Where the carousel went up, one entry per platform. It says nothing about the video. */
	publishedCarousels: Schema.optionalKey(Schema.Array(PublishedCarousel)),
	/** Each platform's caption, hashtags and cover hook (`copy set`). */
	copy: Schema.optionalKey(PostCopy),
	/** Slides people swipe through, from the post's own pictures, reviewed per platform. */
	carousel: Schema.optionalKey(Carousel),
	/** Each platform's cover, as `cover render` last drew it. */
	covers: Schema.optionalKey(Covers),
	archivedAt: Schema.optionalKey(Schema.String),
});
export type Post = typeof Post.Type;

/** The record of `post`'s carousel on `platform`, if it went up there. */
export const publishedCarouselOn = (
	post: Post,
	platform: Platform,
): PublishedCarousel | undefined =>
	post.publishedCarousels?.find((entry) => entry.platform === platform);

/** Whether the post has a carousel, or had one that went up. */
export const hasCarousel = (post: Post): boolean =>
	post.carousel !== undefined || (post.publishedCarousels ?? []).length > 0;

/** A post that's only a carousel: no script, audio or beats, so no video steps either. */
export const isCarouselOnly = (post: Post): boolean =>
	hasCarousel(post) &&
	post.script === undefined &&
	post.audio === undefined &&
	post.beats === undefined;

/** `post` with `change` applied to each of its beats; a post without beats comes back as is. */
export const mapBeats = (post: Post, change: (beat: Beat) => Beat): Post =>
	post.beats === undefined
		? post
		: { ...post, beats: { ...post.beats, items: post.beats.items.map(change) } };

/** `post` with the notes waiting on its draft or slides (`part`) replaced by `notes`. */
export const withWaitingNotes = <K extends keyof WaitingNotes>(
	post: Post,
	part: K,
	notes: NonNullable<WaitingNotes[K]>,
): Post => {
	const { waitingNotes: before, ...rest } = post;
	const waitingNotes = replaceWaiting(before, part, notes);
	return waitingNotes === undefined ? rest : { ...rest, waitingNotes };
};

/** A beat without its pending image request. */
export const withoutPending = (beat: Beat): Beat => Struct.omit(beat, ["pending"]);

export const Stage = Schema.Literals([
	"idea",
	"script-ready",
	"script-approved",
	"assets",
	"draft",
	"needs-fix",
	"rejected",
	"approved",
	"final",
	"posted",
	"archived",
]);
export type Stage = typeof Stage.Type;

/** Each beat's image prompt, in order, as an approval records them. */
const promptsOf = (post: Post): ReadonlyArray<string> =>
	(post.beats?.items ?? []).map((b) => b.prompt ?? "");

/** Each beat's characters, in order; none at all when no beat names one. */
const charactersOf = (post: Post): ReadonlyArray<ReadonlyArray<string>> | undefined => {
	const beats = post.beats?.items ?? [];
	return beats.some((b) => (b.characters ?? []).length > 0)
		? beats.map((b) => b.characters ?? [])
		: undefined;
};

/** Each beat's world, in order ("" for none); none at all when no beat has one. */
const worldsOf = (post: Post): ReadonlyArray<string> | undefined => {
	const worlds = (post.beats?.items ?? []).map((b) => worldNameOf(post, b) ?? "");
	return worlds.some((world) => world !== "") ? worlds : undefined;
};

/** Whether each beat continues, in order; none at all when no beat does. */
const continuesOf = (post: Post): ReadonlyArray<boolean> | undefined => {
	const continues = (post.beats?.items ?? []).map((b) => b.continues === true);
	return continues.some(Boolean) ? continues : undefined;
};

/** Every world the beats use, once each, sorted. */
export const worldsInUse = (post: Post): ReadonlyArray<WorldName> =>
	[...new Set((post.beats?.items ?? []).flatMap((b) => worldNameOf(post, b) ?? []))].sort();

/** Every character the beats name, once each, sorted. */
export const namedCharacters = (post: Post): ReadonlyArray<string> =>
	[...new Set((post.beats?.items ?? []).flatMap((b) => b.characters ?? []))].sort();

/**
 * What `script approve` records: the script, the audio, and every beat's image prompt, characters
 * and world, so images are made only from what the user read. Kept as values, not one hash, so
 * the domain needs no hashing and `post.json` shows what was approved. The pictures' hashes need
 * reading files, so the caller adds them (`approvedPictures`, `approvedWorldPictures`).
 */
export const approvalOf = (post: Post) => {
	const characters = charactersOf(post);
	const worlds = worldsOf(post);
	const continues = continuesOf(post);
	return {
		approvedHash: post.script?.hash ?? "",
		...(post.audio === undefined ? {} : { approvedAudio: post.audio.hash }),
		approvedPrompts: promptsOf(post),
		...(characters === undefined ? {} : { approvedCharacters: characters }),
		...(worlds === undefined ? {} : { approvedWorlds: worlds }),
		...(continues === undefined ? {} : { approvedContinues: continues }),
	};
};

/**
 * The reference pictures `beat` sends, as the user approved them: its characters', then its
 * world's. A beat with neither sends none, so its references read as before worlds.
 */
export const approvedReferences = (post: Post, beat: Beat): ReadonlyArray<ReferenceType> =>
	referencesIn(post, beat, worldNameOf(post, beat));

/** The approved pictures `beat` sends when made in `world`: its characters', then the world's. */
export const referencesIn = (
	post: Post,
	beat: Beat,
	world: WorldName | undefined,
): ReadonlyArray<ReferenceType> => [
	...referencesOf(beat.characters, post.script?.approvedPictures),
	...worldReferencesOf(world, post.script?.approvedWorldPictures),
];

/** What changed since the script was approved, in words for `next`; empty while it holds. */
export const changesSinceApproval = (post: Post): ReadonlyArray<string> => {
	const script = post.script;
	if (script?.approvedHash === undefined) return [];
	const changes: Array<string> = [];
	if (script.approvedHash !== script.hash) changes.push("the script");
	// Audio made from the approved script (`audio voice`, `audio music`) is what the user approved.
	const audio = post.audio;
	const madeFromApproved =
		audio?.fromScript !== undefined && audio.fromScript === script.approvedHash;
	if (script.approvedAudio !== audio?.hash && !madeFromApproved) changes.push("the audio");
	const approvedPrompts = script.approvedPrompts ?? [];
	const currentPrompts = promptsOf(post);
	if (approvedPrompts.length !== currentPrompts.length) {
		changes.push("the beats");
	} else {
		const reprompted = (post.beats?.items ?? []).flatMap((b, i) =>
			currentPrompts[i] === approvedPrompts[i] ? [] : [b.index],
		);
		if (reprompted.length > 0) {
			changes.push(
				reprompted.length === 1
					? `the prompt of beat ${reprompted[0]}`
					: `the prompts of beats ${reprompted.join(", ")}`,
			);
		}
		const moved = movedBeats(post, script.approvedWorlds);
		if (moved.length > 0) {
			changes.push(
				moved.length === 1
					? `the world of beat ${moved[0]}`
					: `the worlds of beats ${moved.join(", ")}`,
			);
		}
		const relinked = (post.beats?.items ?? []).flatMap((b, i) =>
			(b.continues === true) === (script.approvedContinues?.[i] === true) ? [] : [b.index],
		);
		if (relinked.length > 0) {
			changes.push(
				relinked.length === 1
					? `whether beat ${relinked[0]} continues from the beat before`
					: `whether beats ${relinked.join(", ")} continue from the beat before`,
			);
		}
		const recast = recastBeats(post, script.approvedCharacters);
		if (recast.length > 0) {
			changes.push(
				recast.length === 1
					? `the characters of beat ${recast[0]}`
					: `the characters of beats ${recast.join(", ")}`,
			);
		}
	}
	return changes;
};

/** The beats whose world differs from the approved one; none approved counts as none. */
const movedBeats = (
	post: Post,
	approved: ReadonlyArray<string> | undefined,
): ReadonlyArray<number> =>
	(post.beats?.items ?? []).flatMap((b, i) =>
		(worldNameOf(post, b) ?? "") === (approved?.[i] ?? "") ? [] : [b.index],
	);

/** The beats whose characters differ from the approved ones; none approved counts as none named. */
const recastBeats = (
	post: Post,
	approved: ReadonlyArray<ReadonlyArray<string>> | undefined,
): ReadonlyArray<number> =>
	(post.beats?.items ?? []).flatMap((b, i) => {
		const current = [...(b.characters ?? [])].sort();
		const approvedNames = [...(approved?.[i] ?? [])].sort();
		return current.length === approvedNames.length &&
			current.every((name, j) => name === approvedNames[j])
			? []
			: [b.index];
	});

/** The user approved the script, and nothing images are made from changed since. */
export const isScriptApproved = (post: Post): boolean =>
	post.script?.approvedHash !== undefined && changesSinceApproval(post).length === 0;

/** The review counts only for the draft it was made on; a new render needs a new review. */
export const currentReview = (post: Post) =>
	post.review !== undefined && post.draft !== undefined && post.review.draftHash === post.draft.hash
		? post.review
		: undefined;

/** A mark for `beat` as it's cut now. */
export const markOf = (beat: Beat, at: string): Mark => ({
	beat: beat.index,
	firstFrame: frameOf(beat.start),
	// The beat's end is the next beat's first frame, so its own last frame is one before.
	lastFrame: frameOf(beat.end) - 1,
	at,
});

/** Whether two marks, or a mark and a beat's own, are on the same frames. */
export const sameFrames = (
	a: Pick<Mark, "firstFrame" | "lastFrame">,
	b: Pick<Mark, "firstFrame" | "lastFrame">,
): boolean => a.firstFrame === b.firstFrame && a.lastFrame === b.lastFrame;

/** Those of `beats` that are on other frames in `now` than they were in `before`, or gone from it. */
export const beatsCutAgain = (
	before: Post,
	now: Post,
	beats: ReadonlyArray<number>,
): ReadonlyArray<number> =>
	beats.filter((index) => {
		const was = before.beats?.items.find((beat) => beat.index === index);
		const is = now.beats?.items.find((beat) => beat.index === index);
		if (was === undefined || is === undefined) return was !== is;
		return !sameFrames(markOf(was, ""), markOf(is, ""));
	});

/**
 * Whether the user marked `beat` for AI video: a mark with its first and last frame, or an older
 * review's beat number while that review still counts.
 */
export const isMarked = (post: Post, beat: Beat): boolean => {
	// Only the frames are compared, so the mark's time doesn't matter.
	const cut = markOf(beat, "");
	return (
		(post.marks ?? []).some((mark) => sameFrames(mark, cut)) ||
		(currentReview(post)?.animate ?? []).includes(beat.index)
	);
};

/** Whether nothing more is made for the post: its video is final or posted, or it's archived. */
export const isFinished = (post: Post): boolean =>
	["final", "posted", "archived"].includes(stageOf(post));

/**
 * Where a post is, from what has been recorded. Only what exists and what was decided counts
 * here. The operations that use each output check whether it's still up to date, so
 * `post list` stays fast.
 */
export const stageOf = (post: Post): Stage => {
	if (post.archivedAt !== undefined) return "archived";
	if ((post.published?.length ?? 0) > 0) return "posted";
	// With a video side, the stage is the video's.
	if (isCarouselOnly(post) && (post.publishedCarousels ?? []).length > 0) return "posted";
	if (post.final !== undefined) return "final";
	const review = currentReview(post);
	if (review?.decision === "approve") return "approved";
	if (review?.decision === "fix") return "needs-fix";
	if (review?.decision === "reject") return "rejected";
	if (post.draft !== undefined) return "draft";
	const scriptApproved = isScriptApproved(post);
	if (scriptApproved && (post.audio !== undefined || post.beats !== undefined)) return "assets";
	if (scriptApproved) return "script-approved";
	if (post.script !== undefined) return "script-ready";
	return "idea";
};
