import { Result, Schema } from "effect";
import { describe, expect, it } from "vitest";
import {
	approvalOf,
	changesSinceApproval,
	Mark,
	Post,
	type PublishedCarousel,
	stageOf,
} from "./post.ts";

const post = (fields: Partial<Post> = {}): Post => ({
	manifestVersion: 1,
	slug: "2026-11-04-stage",
	createdAt: "2026-11-04T09:00:00.000Z",
	revision: 1,
	...fields,
});

const draft = (hash: string) => ({
	file: "draft.mp4",
	hash,
	inputHash: "x",
	rendererVersion: 1,
	durationSec: 4,
});

describe("stageOf", () => {
	it("should count a review only for the draft it was made on", () => {
		// GIVEN a draft the user approved
		const approved = post({
			draft: draft("d1"),
			review: { decision: "approve", at: "2026-11-04T20:00:00.000Z", draftHash: "d1" },
		});

		// WHEN the draft is rendered again, so its hash changes
		const rendered = post({ ...approved, draft: draft("d2") });

		// THEN the first is approved and the new draft waits for a review
		expect(stageOf(approved)).toBe("approved");
		expect(stageOf(rendered)).toBe("draft");
	});

	it("should count a script approval only for the script that was approved", () => {
		// GIVEN a script approved, then edited
		const edited = post({ script: { file: "script.md", hash: "new", approvedHash: "old" } });

		// THEN the post waits for the user to approve the new script
		expect(stageOf(edited)).toBe("script-ready");
	});

	it("should count a script approval only for the audio and prompts that were approved", () => {
		// GIVEN a post with audio and two prompted beats, as the user approved it
		const audio = {
			file: "audio/audio.m4a",
			hash: "a1",
			origin: "mine",
			kind: "speech",
			durationSec: 4,
			source: "voice.m4a",
		} as const;
		const door = { index: 0, start: 0, end: 2, text: "one", prompt: "a red door" };
		const sky = { index: 1, start: 2, end: 4, text: "two", prompt: "a blue sky" };
		const ready = post({
			script: { file: "script.md", hash: "s" },
			audio,
			beats: { inputHash: "b", items: [door, sky] },
		});
		const approved = post({
			...ready,
			script: { file: "script.md", hash: "s", ...approvalOf(ready) },
		});

		// WHEN beat 1's prompt changes, or new audio is imported
		const reprompted = post({
			...approved,
			beats: { inputHash: "b", items: [door, { ...sky, prompt: "fire" }] },
		});
		const newAudio = post({ ...approved, audio: { ...audio, hash: "a2" } });

		// THEN only the post as approved counts as approved, and each change is named
		expect(stageOf(approved)).toBe("assets");
		expect(changesSinceApproval(approved)).toEqual([]);
		expect(stageOf(reprompted)).toBe("script-ready");
		expect(changesSinceApproval(reprompted)).toEqual(["the prompt of beat 1"]);
		expect(stageOf(newAudio)).toBe("script-ready");
		expect(changesSinceApproval(newAudio)).toEqual(["the audio"]);
	});
});

describe("changesSinceApproval, with characters", () => {
	const script = { file: "script.md", hash: "s" };
	const beats = (characters: ReadonlyArray<ReadonlyArray<string> | undefined>) => ({
		inputHash: "b",
		items: characters.map((names, index) => ({
			index,
			start: index,
			end: index + 1,
			text: "",
			prompt: "p",
			...(names === undefined ? {} : { characters: [...names] }),
		})),
	});
	const approvedAs = (current: Post): Post => ({
		...current,
		script: { ...script, ...approvalOf(current) },
	});

	it("should keep a post approved before characters existed approved", () => {
		// GIVEN a post approved by an earlier version: no approvedCharacters, beats naming none
		const older: Post = post({
			script: { ...script, approvedHash: "s", approvedPrompts: ["p", "p"] },
			beats: beats([undefined, []]),
		});

		// WHEN what changed since its approval is asked
		// THEN nothing did
		expect(changesSinceApproval(older)).toEqual([]);
	});

	it("should name the beats whose characters changed since approval, in any order", () => {
		// GIVEN a post approved with maria on beat 1
		const approved = approvedAs(post({ script, beats: beats([[], ["maria", "leo"]]) }));

		// WHEN beat 1 lists them the other way round, then beat 0 gets leo
		const reordered: Post = { ...approved, beats: beats([[], ["leo", "maria"]]) };
		const recast: Post = { ...approved, beats: beats([["leo"], ["maria", "leo"]]) };

		// THEN the order doesn't count, and beat 0's new character does
		expect(changesSinceApproval(reordered)).toEqual([]);
		expect(changesSinceApproval(recast)).toEqual(["the characters of beat 0"]);
	});
});

describe("Post", () => {
	const decode = Schema.decodeUnknownResult(Post);
	const transcript = {
		file: "transcript.json",
		hash: "t",
		inputHash: "ti",
		provider: "fake",
		model: "m",
		language: "en",
	};
	const image = {
		file: "images/beat-00.jpg",
		hash: "i",
		inputHash: "ii",
		provider: "fake",
		model: "m",
		seed: 1,
		source: "generated",
	};
	const withBeats = (extra: { sourceHash?: string; prompt?: string; audioHash?: string }) => ({
		...post(),
		transcript: {
			...transcript,
			...(extra.audioHash === undefined ? {} : { audioHash: extra.audioHash }),
		},
		beats: {
			inputHash: "b",
			...(extra.sourceHash === undefined ? {} : { sourceHash: extra.sourceHash }),
			items: [
				{
					index: 0,
					start: 0,
					end: 2,
					text: "one",
					prompt: "a red door",
					image: { ...image, ...(extra.prompt === undefined ? {} : { prompt: extra.prompt }) },
				},
			],
		},
	});

	it("should read a post that records what its outputs were made from", () => {
		// GIVEN a post with the audio's hash, the plan's source and the image's prompt
		const result = decode(withBeats({ audioHash: "a", sourceHash: "s", prompt: "a red door" }));

		// THEN it decodes with each of them
		expect(Result.isSuccess(result)).toBe(true);
		const decoded = Result.getOrThrow(result);
		expect(decoded.transcript?.audioHash).toBe("a");
		expect(decoded.beats?.sourceHash).toBe("s");
		expect(decoded.beats?.items[0]?.image?.prompt).toBe("a red door");
	});

	it("should read a platform published before the AI label was asked for, with no label", () => {
		// GIVEN a post published on instagram before the label was recorded
		const published = post({
			published: [{ platform: "instagram", url: "https://x.com/1", at: "2026-11-04T10:00:00Z" }],
		});

		// WHEN it is decoded
		const decoded = Result.getOrThrow(decode(published));

		// THEN its entry has no label: unknown, not off
		expect(decoded.published?.[0]?.aiLabel).toBeUndefined();
	});

	it("should refuse an AI label other than on or off", () => {
		// GIVEN a hand-edited label
		const edited = post({
			published: [{ platform: "tiktok", url: "https://x.com/1", at: "2026-11-04T10:00:00Z" }],
		});
		const entry = { ...edited.published?.[0], aiLabel: "maybe" };

		// WHEN it is decoded
		const decoded = decode({ ...edited, published: [entry] });

		// THEN it fails
		expect(Result.isFailure(decoded)).toBe(true);
	});

	it("should read a post made before outputs recorded what they were made from", () => {
		// GIVEN a post without those fields
		// WHEN it is decoded
		// THEN it decodes all the same
		expect(Result.isSuccess(decode(withBeats({})))).toBe(true);
	});
});

describe("Mark", () => {
	it("should refuse a mark whose last frame comes before its first", () => {
		// GIVEN a hand-edited mark from frame 60 back to frame 30, and a mark from 60 to 119
		const decode = Schema.decodeUnknownResult(Mark);
		const at = "2026-12-05T09:00:00.000Z";

		// WHEN each is read
		const backwards = decode({ beat: 1, firstFrame: 60, lastFrame: 30, at });
		const forwards = decode({ beat: 1, firstFrame: 60, lastFrame: 119, at });

		// THEN the backwards one is refused, naming its last frame
		expect(Result.isFailure(backwards)).toBe(true);
		if (Result.isFailure(backwards)) {
			expect(backwards.failure.message).toContain("last frame can't come before its first");
		}
		expect(Result.isSuccess(forwards)).toBe(true);
	});
});

describe("a posted carousel", () => {
	const posted: PublishedCarousel = {
		platform: "tiktok",
		url: "https://tiktok.com/@a/photo/1",
		at: "2026-11-04T18:00:00.000Z",
		render: "r1",
		slides: 5,
		hook: "One",
	};
	const photo = {
		file: "images/slide-a.jpg",
		hash: "p",
		width: 10,
		height: 10,
		source: "file" as const,
		sourceHash: "s",
	};
	const withSlide = (ai?: boolean) => ({
		platforms: ["tiktok" as const],
		slides: [
			{
				role: "hook" as const,
				title: "One",
				layout: "photo-bottom",
				photo: { ...photo, ...(ai === undefined ? {} : { ai }) },
			},
		],
	});
	const strictly = Schema.decodeUnknownSync(Post, { onExcessProperty: "error" });

	it("should read back as written, and a post from before it as it was", () => {
		// GIVEN a post with the record and a picture's ai, and one with neither
		const now = post({ carousel: withSlide(false), publishedCarousels: [posted] });
		const before = post({ carousel: withSlide() });

		// WHEN each is read, refusing keys no field takes
		// THEN nothing is lost or unknown
		expect(strictly(now)).toEqual(now);
		expect(strictly(before)).toEqual(before);
	});

	it("should make a carousel-only post posted, its slides removed or not, and leave a video's stage", () => {
		// GIVEN the record on a carousel-only post, on one whose slides are gone, and beside a draft
		const beside = post({ draft: draft("d1"), beats: { inputHash: "b", items: [] } });

		// WHEN their stages are worked out
		// THEN only the ones with no video side are posted
		expect(stageOf(post({ carousel: withSlide(), publishedCarousels: [posted] }))).toBe("posted");
		expect(stageOf(post({ publishedCarousels: [posted] }))).toBe("posted");
		expect(stageOf({ ...beside, publishedCarousels: [posted] })).toBe("draft");
	});
});
