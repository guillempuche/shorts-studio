import { describe, expect, it } from "vitest";
import {
	audioSoundWarning,
	draftSoundWarning,
	publishSoundNote,
	soundOfFinal,
} from "./borrowed-sound.ts";
import type { Origin } from "./origin.ts";
import type { Post, PublishedEntry } from "./post.ts";

const REEL = { hash: "reel", origin: "others" } as const;
const OWN = { hash: "own", origin: "mine" } as const;

const audio = ({ hash, origin }: { readonly hash: string; readonly origin: Origin }) => ({
	file: "audio/audio.m4a",
	hash,
	origin,
	kind: "speech" as const,
	durationSec: 10,
	source: "audio.m4a",
});

const draft = (sound?: NonNullable<Post["draft"]>["sound"]) => ({
	file: "draft.mp4",
	hash: "draft",
	inputHash: "in",
	rendererVersion: 1,
	durationSec: 10,
	...(sound === undefined ? {} : { sound }),
});

const final = (hash: string) => ({ file: "final.mp4", hash, at: "2026-12-30T09:00:00.000Z" });

const review = (decision: "approve" | "fix") => ({
	decision,
	at: "2026-12-30T09:30:00.000Z",
	draftHash: "draft",
});

const publishedOn = (...platforms: ReadonlyArray<PublishedEntry["platform"]>) =>
	platforms.map((platform) => ({ platform, url: "https://x", at: "2026-12-30T10:00:00.000Z" }));

const post = (fields: Partial<Post> = {}): Post => ({
	manifestVersion: 1,
	slug: "2026-12-30-sound",
	createdAt: "2026-12-30T09:00:00.000Z",
	revision: 1,
	...fields,
});

const warns = (given: Post): boolean => draftSoundWarning(given).soundWarning !== undefined;

describe("draftSoundWarning", () => {
	it.each<[string, Partial<Post>, boolean]>([
		["someone else's audio and no draft yet", { audio: audio(REEL) }, true],
		["the user's own audio", { audio: audio(OWN), draft: draft(OWN) }, false],
		["AI's audio", { audio: audio({ hash: "ai", origin: "ai" }) }, false],
		["no audio at all", {}, false],
		["a draft over someone else's audio", { audio: audio(REEL), draft: draft(REEL) }, true],
		[
			"a draft over someone else's audio, with the user's own imported since",
			{ audio: audio(OWN), draft: draft(REEL) },
			true,
		],
		[
			"a draft over the user's own audio, with someone else's imported since",
			{ audio: audio(REEL), draft: draft(OWN) },
			false,
		],
		[
			"a draft whose audio the user has since said is theirs",
			{ audio: audio({ ...REEL, origin: "mine" }), draft: draft(REEL) },
			false,
		],
		[
			"a draft whose audio the user has since said is someone else's",
			{ audio: audio({ ...OWN, origin: "others" }), draft: draft(OWN) },
			true,
		],
		["a draft from before it recorded its sound", { audio: audio(REEL), draft: draft() }, true],
		[
			"an archived post",
			{ audio: audio(REEL), draft: draft(REEL), archivedAt: "2026-12-30T11:00:00.000Z" },
			false,
		],
	])("should judge a post with %s", (_, fields, expected) => {
		// GIVEN a post with those fields
		// WHEN its video's sound is judged
		// THEN it warns only when that video plays someone else's sound
		expect(warns(post(fields))).toBe(expected);
	});

	it("should say what to do, and that the user's own voice goes silent too", () => {
		// GIVEN a draft over someone else's sound
		const given = post({ audio: audio(REEL), draft: draft(REEL) });

		// WHEN its warning is read
		const { soundWarning } = draftSoundWarning(given);

		// THEN it gives the way out and its cost
		expect(soundWarning).toContain("add the original there");
		expect(soundWarning).toContain("your own voice included");
	});

	it.each([
		["creator", true],
		["explorer", true],
		["storyteller", false],
	] as const)("should name the CapCut export only to who uses it: %s", (mode, named) => {
		// GIVEN a post in that mode, over someone else's sound
		const given = post({ mode, audio: audio(REEL) });

		// WHEN its warning is read
		const { soundWarning } = draftSoundWarning(given);

		// THEN only someone who exports to CapCut hears that it leaves the sound out
		expect(soundWarning?.includes("CapCut")).toBe(named);
	});

	it("should not say the CapCut export leaves out a sound the post no longer has", () => {
		// GIVEN a draft over someone else's sound, and the user's own audio imported since
		const given = post({ audio: audio(OWN), draft: draft(REEL) });

		// WHEN its warning is read
		const { soundWarning } = draftSoundWarning(given);

		// THEN it warns about the draft, and says nothing of an export that would use the new audio
		expect(soundWarning).toContain("someone else's sound");
		expect(soundWarning).not.toContain("CapCut");
	});
});

describe("a draft made after the finished video", () => {
	it.each<[string, Partial<Post>, boolean]>([
		["waiting for the user's review", { final: final("edited") }, true],
		["sent back for a fix", { final: final("edited"), review: review("fix") }, true],
		["approved already", { final: final("edited"), review: review("approve") }, false],
		["that is the finished video itself", { final: final("draft") }, false],
		["of a published post", { final: final("edited"), published: publishedOn("tiktok") }, true],
		["of a post published with no final video", { published: publishedOn("tiktok") }, true],
	])("should warn while it's still to be approved: one %s", (_, fields, expected) => {
		// GIVEN a finished post with a draft over someone else's sound
		const given = post({ audio: audio(REEL), draft: draft(REEL), ...fields });

		// WHEN that draft's sound is judged
		// THEN it warns until the user approves it, and never speaks for the finished video
		expect(warns(given)).toBe(expected);
	});

	it("should warn about someone else's audio brought into a finished post", () => {
		// GIVEN a finished post, over the user's own sound until now
		const given = post({ audio: audio(REEL), draft: draft(OWN), final: final("draft") });

		// WHEN the import's warning is worked out
		// THEN it warns, before anything is rendered with it
		expect(audioSoundWarning(given).soundWarning).toBeDefined();
	});
});

describe("audioSoundWarning", () => {
	it("should judge the audio just brought in, not the draft from before it", () => {
		// GIVEN a draft over the user's own audio, and someone else's audio imported after it
		const given = post({ audio: audio(REEL), draft: draft(OWN) });

		// WHEN the import's warning is worked out
		// THEN it warns, though the draft plays the user's own sound
		expect(audioSoundWarning(given).soundWarning).toBeDefined();
		expect(warns(given)).toBe(false);
	});
});

describe("a final video", () => {
	it("should keep its draft's sound when it's the draft, and nothing when it's another file", () => {
		// GIVEN a draft over someone else's sound
		const given = post({ audio: audio(REEL), draft: draft(REEL) });

		// WHEN that draft, and a video edited elsewhere, become the final one
		// THEN only the draft's sound is known
		expect(soundOfFinal(given, "draft")).toEqual(REEL);
		expect(soundOfFinal(given, "edited")).toBeUndefined();
	});

	it.each<[string, Partial<Post>, boolean]>([
		["the draft itself", { final: { ...final("draft"), sound: REEL } }, true],
		["the draft, finalized before drafts recorded their sound", { final: final("draft") }, true],
		["a video edited elsewhere", { final: final("edited") }, false],
		[
			"the draft, with another draft rendered since",
			{ final: { ...final("older"), sound: REEL }, audio: audio(OWN), draft: draft(OWN) },
			true,
		],
		["the approved draft, published with no final", { published: publishedOn("tiktok") }, true],
		[
			"the draft, published everywhere",
			{
				final: { ...final("draft"), sound: REEL },
				published: publishedOn("instagram", "tiktok", "youtube"),
			},
			false,
		],
		[
			"the draft, with its audio since said to be the user's",
			{
				final: { ...final("draft"), sound: REEL },
				audio: audio({ ...REEL, origin: "mine" }),
			},
			false,
		],
	])("should speak in the step to publish, and only there: %s", (_, fields, expected) => {
		// GIVEN a finished post with its draft approved, over someone else's sound unless said otherwise
		const given = post({
			audio: audio(REEL),
			draft: draft(REEL),
			review: review("approve"),
			...fields,
		});

		// WHEN its answers are worked out
		// THEN the step to publish says it only while it matters, and the field never does
		expect(publishSoundNote(given) !== undefined).toBe(expected);
		expect(warns(given)).toBe(false);
	});
});
