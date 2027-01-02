import { describe, expect, it } from "vitest";
import { aiPartsOf, describeAiParts, hasAiParts, slidesByAi } from "./ai-parts.ts";
import type { Slide, SlidePhoto } from "./carousel.ts";
import type { Origin } from "./origin.ts";
import type { Beat, Post } from "./post.ts";

const image = (source: "generated" | "imported") => ({
	file: "images/beat.jpg",
	hash: "i",
	inputHash: "ii",
	provider: "fake",
	model: "m",
	seed: 1,
	source,
});

const clip = (origin: Origin) => ({
	file: "clips/a.mp4",
	hash: "h",
	sourceHash: "s",
	source: "walk.mov",
	from: 0,
	frames: 90,
	hasSound: false,
	focus: { x: 0.5, y: 0.5 },
	sound: "mute" as const,
	origin,
});

const beat = (index: number, fields: Partial<Beat> = {}): Beat => ({
	index,
	start: index * 2,
	end: index * 2 + 2,
	text: "words",
	...fields,
});

const audio = (origin: Origin, kind: "speech" | "music" = "speech") => ({
	file: "audio/audio.m4a",
	hash: "a",
	origin,
	kind,
	durationSec: 10,
	source: "audio.m4a",
});

const post = (fields: Partial<Post> = {}): Post => ({
	manifestVersion: 1,
	slug: "2026-12-06-ai",
	createdAt: "2026-12-06T09:00:00.000Z",
	revision: 1,
	...fields,
});

const withBeats = (items: ReadonlyArray<Beat>, fields: Partial<Post> = {}): Post =>
	post({ beats: { inputHash: "b", items }, ...fields });

describe("aiPartsOf", () => {
	it("should list beats with generated images and leave out an imported one", () => {
		// GIVEN beats 0–5 with generated images and beat 6 with an imported one
		const beats = [0, 1, 2, 3, 4, 5].map((i) => beat(i, { image: image("generated") }));
		const given = withBeats([...beats, beat(6, { image: image("imported") })]);

		// WHEN its AI parts are worked out
		const parts = aiPartsOf(given);

		// THEN beats 0–5 are made by AI and beat 6 isn't
		expect(parts.images).toEqual([0, 1, 2, 3, 4, 5]);
		expect(describeAiParts(parts)).toBe("generated images on beats 0–5");
	});

	it("should list images made in Midjourney as made by AI", () => {
		// GIVEN beats 0–3 showing Midjourney downloads, imported with origin ai, and beat 4 a photo
		const midjourney = { ...image("imported"), provider: "midjourney", origin: "ai" as const };
		const beats = [0, 1, 2, 3].map((i) => beat(i, { image: midjourney }));
		const given = withBeats([...beats, beat(4, { image: image("imported") })]);

		// WHEN its AI parts are worked out
		const parts = aiPartsOf(given);

		// THEN beats 0–3 count as made by AI, and the photo doesn't
		expect(parts.images).toEqual([0, 1, 2, 3]);
	});

	it("should list nothing when the images are imported and the audio is the user's own", () => {
		// GIVEN imported images and the user's own audio
		const given = withBeats([beat(0, { image: image("imported") })], { audio: audio("mine") });

		// WHEN its AI parts are worked out
		const parts = aiPartsOf(given);

		// THEN no part is made by AI
		expect(hasAiParts(parts)).toBe(false);
		expect(describeAiParts(parts)).toBe("");
	});

	it("should count a beat by its clip, which the video shows in place of its image", () => {
		// GIVEN a generated image under the user's own clip, and an AI clip over an imported image
		const given = withBeats([
			beat(0, { image: image("generated"), clip: clip("mine") }),
			beat(1, { image: image("imported"), clip: clip("ai") }),
		]);

		// WHEN its AI parts are worked out
		const parts = aiPartsOf(given);

		// THEN only the AI clip counts
		expect(parts.images).toEqual([]);
		expect(parts.clips).toEqual([1]);
		expect(describeAiParts(parts)).toBe("an AI clip on beat 1");
	});

	it("should name an AI voice-over and AI music under it", () => {
		// GIVEN an AI voice-over with an AI music bed
		const given = post({
			audio: audio("ai"),
			music: { file: "audio/music.m4a", hash: "m", origin: "ai", durationSec: 10, source: "x" },
		});

		// WHEN its AI parts are worked out
		const parts = aiPartsOf(given);

		// THEN both are named
		expect(describeAiParts(parts)).toBe("an AI voice-over, AI music under the voice-over");
	});

	it("should name an AI music track, and not someone else's audio", () => {
		// GIVEN an AI track, and a post with someone else's audio
		// WHEN their AI parts are worked out
		const track = aiPartsOf(post({ audio: audio("ai", "music") }));
		const others = aiPartsOf(post({ audio: audio("others") }));

		// THEN the track is named and the other audio isn't AI
		expect(describeAiParts(track)).toBe("an AI music track");
		expect(hasAiParts(others)).toBe(false);
	});

	it("should list a post with no beats and no audio as having no AI parts", () => {
		// GIVEN a post with no beats and no audio
		// WHEN its AI parts are worked out
		const parts = aiPartsOf(post());

		// THEN it has none
		expect(hasAiParts(parts)).toBe(false);
	});
});

describe("describeAiParts", () => {
	it("should join runs of beats and name single ones", () => {
		// GIVEN images on beats 0–2 and 5, out of order, and AI clips on 7 and 8
		// WHEN they are described
		const text = describeAiParts({ images: [5, 0, 1, 2], clips: [7, 8], music: false });

		// THEN runs read as ranges
		expect(text).toBe("generated images on beats 0–2, 5, AI clips on beats 7–8");
	});
});

describe("slidesByAi", () => {
	const slide = (photo?: Partial<SlidePhoto>): Slide => ({
		role: "point",
		title: "One",
		layout: "photo-bottom",
		...(photo === undefined
			? {}
			: {
					photo: {
						file: "images/slide-a.jpg",
						hash: "p",
						width: 10,
						height: 10,
						source: "file",
						sourceHash: "s",
						...photo,
					},
				}),
	});

	it("should go by what each picture records, and count no text-only slide", () => {
		// GIVEN slides that say yes, no and nothing, and one with no picture
		const slides = [slide({ ai: true }), slide({ ai: false }), slide({}), slide()];

		// WHEN they're sorted
		// THEN only the one that says nothing is unknown
		expect(slidesByAi(post({ carousel: { platforms: [], slides } }))).toEqual({
			made: [1],
			unknown: [3],
		});
	});

	it("should work out older slides from their source, while it still tells", () => {
		// GIVEN slides from before it was recorded: clip frames, a beat's image and the same beat's
		// earlier image, and an attempt
		const slides = [
			slide({ source: "clip", origin: "ai" }),
			slide({ source: "clip", origin: "mine" }),
			slide({ source: "beat", beat: 0, sourceHash: "i" }),
			slide({ source: "beat", beat: 0, sourceHash: "earlier" }),
			slide({ source: "attempt", attempt: "a" }),
		];

		// WHEN they're sorted
		const given = withBeats([beat(0, { image: image("generated") })], {
			carousel: { platforms: [], slides },
		});

		// THEN what can't be told is unknown, never taken for the user's own
		expect(slidesByAi(given)).toEqual({ made: [1, 3], unknown: [4, 5] });
	});
});
