// Whether a post's video plays someone else's sound, and what to tell the user about it. An app may
// mute or take down such a video, so they hear it before they approve it and before they post it.

import { Schema } from "effect";
import { modeOf } from "./mode.ts";
import { CopyPlatform } from "./platforms.ts";
import { currentReview, type PlayedSound, type Post, stageOf } from "./post.ts";

/** The optional output field, spread into an operation's output struct. */
export const SoundWarningField = {
	/** The video plays someone else's sound: what may happen and what the user can do. Never a failure. */
	soundWarning: Schema.optionalKey(Schema.String),
};

const SoundWarning = Schema.Struct(SoundWarningField);
type SoundWarning = typeof SoundWarning.Type;

const WHEN_POSTING =
	"If the app lets you, turn this video's own sound off when you post and add the original there. That silences everything in this video, your own voice included.";

const WARNING = `This video plays someone else's sound, which an app may mute or take down. ${WHEN_POSTING}`;

/** Once the video is final, the user takes this into the app they post with. */
const PUBLISH_NOTE =
	"the video plays someone else's sound, which an app may mute or take down: tell the user that, if the app lets them, they can turn this video's own sound off when posting and add the original there, which silences everything in it, their own voice included";

/** A draft from before drafts recorded their sound is judged by the audio there is now. */
const soundOfDraft = (post: Post): PlayedSound | undefined => post.draft?.sound ?? post.audio;

/**
 * What a final video with this hash records: the draft's sound when it is the draft. What any other
 * file plays can't be known.
 */
export const soundOfFinal = (post: Post, finalHash: string): PlayedSound | undefined => {
	const sound = finalHash === post.draft?.hash ? soundOfDraft(post) : undefined;
	// Picked field by field: the post's audio carries more than the record keeps.
	return sound === undefined ? undefined : { hash: sound.hash, origin: sound.origin };
};

const isSomeoneElses = (post: Post, played: PlayedSound | undefined): boolean => {
	// The same audio imported again only says better whose it is, and renders no new draft.
	const sound = played?.hash === post.audio?.hash ? post.audio : played;
	return sound?.origin === "others";
};

/**
 * Whether the draft, made or still to make, has yet to become the finished video. Once one is final
 * or posted, only another draft the user hasn't approved counts: the step to publish speaks for the
 * finished one, so no answer says it twice.
 */
const isDraftInProgress = (post: Post): boolean => {
	const stage = stageOf(post);
	if (stage === "archived") return false;
	if (stage !== "final" && stage !== "posted") return true;
	return (
		post.draft !== undefined &&
		post.draft.hash !== post.final?.hash &&
		currentReview(post)?.decision !== "approve"
	);
};

const warningFor = (post: Post): SoundWarning => {
	// The export goes by the audio there is now, and a storyteller's draft never goes through CapCut.
	const isLeftOut = post.audio?.origin === "others" && modeOf(post) !== "storyteller";
	return { soundWarning: isLeftOut ? `${WARNING} The CapCut export leaves it out.` : WARNING };
};

/** The field as a value for the post's draft, or for the one its audio would make: `{}` or `{ soundWarning }`. */
export const draftSoundWarning = (post: Post): SoundWarning =>
	isDraftInProgress(post) && isSomeoneElses(post, soundOfDraft(post)) ? warningFor(post) : {};

/** The same for audio just brought in, which a draft from before it doesn't play. */
export const audioSoundWarning = (post: Post): SoundWarning =>
	post.audio?.origin === "others" ? warningFor(post) : {};

/** What the step to publish says about the sound, while some platform is still to come. */
export const publishSoundNote = (post: Post): string | undefined => {
	const { final } = post;
	const played =
		final === undefined ? soundOfDraft(post) : (final.sound ?? soundOfFinal(post, final.hash));
	const published = new Set((post.published ?? []).map((entry) => entry.platform));
	const toCome = CopyPlatform.literals.some((platform) => !published.has(platform));
	return toCome && isSomeoneElses(post, played) ? PUBLISH_NOTE : undefined;
};

/** The warning as a line of a result's text. */
export const soundWarningLines = (
	warning: string | undefined,
	prefix = "Warning: ",
): ReadonlyArray<string> => (warning === undefined ? [] : [`${prefix}${warning}`]);
