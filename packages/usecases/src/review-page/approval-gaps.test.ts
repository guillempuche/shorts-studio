import { rmSync } from "node:fs";
import { join } from "node:path";
import type { Beat, Context, LibraryVoice, Post, RunMode } from "@shorts-studio/manifest";
import {
	characterFolder,
	mapBeats,
	pictureFileName,
	postDir,
	readPost,
	updatePost,
	worldFile,
	worldPicturesFolder,
} from "@shorts-studio/manifest";
import { testContext } from "@shorts-studio/manifest/test";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { audioVoice } from "../operations/audio-voice.ts";
import { scriptApprove, scriptSet } from "../operations/script.ts";
import { fakeVoiceMaker } from "../test/audio-makers.ts";
import { seedCharacter } from "../test/characters.ts";
import { fakeImageMaker, fakePorts, run, runFailure } from "../test/fakes.ts";
import { generateImages, leaveRequestSaved } from "../test/images.ts";
import {
	type PostFields,
	readyForImages,
	SAVED_SCRIPT,
	seedPost,
	withDraft,
} from "../test/posts.ts";
import { seedWorld, seedWorldPictures } from "../test/worlds.ts";
import { approvalAgainOf } from "./approval-gaps.ts";

const SLUG = "2026-12-30-again";
const YES: RunMode = { dryRun: false, confirmed: true };

const approve = (ctx: Context) => run(scriptApprove.run({ post: SLUG }, ctx, YES));
const postOf = (ctx: Context): Promise<Post> => Effect.runPromise(readPost(ctx, SLUG));
const againOf = async (ctx: Context) => run(approvalAgainOf(ctx, await postOf(ctx)));
const generate = (ctx: Context) => run(generateImages(ctx, SLUG, { model: "fake-cast" }));

/**
 * A post in the world daylight, which has a picture, whose beat 1 shows maria, who has two, its
 * script approved with all of them.
 */
const approvedWithPictures = async (fields: PostFields = readyForImages()) => {
	const ctx = testContext();
	seedWorld(ctx, "daylight", { style: "soft daylight" });
	seedWorldPictures(ctx, "daylight", "window");
	const maria = seedCharacter(ctx, "maria", "front", "side");
	await seedPost(ctx, SLUG, { script: SAVED_SCRIPT, ...fields, world: "daylight" });
	await change(ctx, (post) => ({
		...post,
		...(post.beats === undefined
			? {}
			: {
					beats: {
						...post.beats,
						items: post.beats.items.map((beat) =>
							beat.index === 1 ? { ...beat, characters: ["maria"] } : beat,
						),
					},
				}),
	}));
	await approve(ctx);
	return { ctx, maria };
};

const change = (ctx: Context, to: (post: Post) => Post) =>
	Effect.runPromise(updatePost(ctx, SLUG, "test", (post) => Effect.succeed(to(post))));

const removePicture = (ctx: Context, name: string, hash: string | undefined) =>
	rmSync(join(characterFolder(ctx, name), pictureFileName(hash as string)));

/** An AI clip made from the image with this hash. */
const aiClipOf = (image: string): NonNullable<Beat["clip"]> => ({
	file: "clips/beat-00.mp4",
	hash: "c",
	sourceHash: "s",
	source: "beat-00.mp4",
	from: 0,
	frames: 60,
	hasSound: false,
	focus: { x: 0.5, y: 0.5 },
	sound: "mute",
	origin: "ai",
	ai: {
		provider: "fake",
		model: "fake-video",
		prompt: "she waves",
		image,
		attempt: "0123456789ab",
		askedSec: 2,
		inputHash: "c",
	},
});

describe("a picture changed since the approval", () => {
	it("should hold up the next step when a world gets a picture before its images are made", async () => {
		// GIVEN an approved post with no images, whose world then gets a picture
		const { ctx } = await approvedWithPictures();
		seedWorldPictures(ctx, "daylight", "door");

		// WHEN what changed is worked out
		const found = await againOf(ctx);

		// THEN it names the world, waits for the user, and remakes nothing, as nothing is made
		expect(found).toEqual({
			again: { changed: [{ kind: "world", name: "daylight" }], remakes: [] },
			waits: true,
		});
	});

	it("should wait for nothing once every image is made, naming those approving would remake", async () => {
		// GIVEN every image made, then a picture added to the world
		const { ctx } = await approvedWithPictures();
		await generate(ctx);
		seedWorldPictures(ctx, "daylight", "door");

		// WHEN what changed is worked out
		const found = await againOf(ctx);

		// THEN nothing waits for it, and approving would remake both beats, the opening included
		expect(found).toMatchObject({ waits: false, again: { remakes: [0, 1] } });
	});

	it("should name only what the next images wait for as remade when one image is missing", async () => {
		// GIVEN only the opening made, then one of maria's pictures removed
		const { ctx, maria } = await approvedWithPictures();
		await run(generateImages(ctx, SLUG, { model: "fake-cast", beat: "0" }));
		removePicture(ctx, "maria", maria[0]);

		// WHEN what changed is worked out
		const found = await againOf(ctx);

		// THEN beat 1 waits for maria, and the opening, which doesn't show her, stays as it is
		expect(found).toEqual({
			again: { changed: [{ kind: "character", name: "maria" }], remakes: [] },
			waits: true,
		});
	});

	it("should name a beat whose image is paid for and not fetched, as approving pays for it again", async () => {
		// GIVEN beat 1 made and beat 0 paid for and not fetched, then a picture added to the world
		const { ctx } = await approvedWithPictures();
		const maker = fakeImageMaker();
		const ports = fakePorts({ imageMaker: maker });
		await run(generateImages(ctx, SLUG, { model: "fake-cast", beat: "1" }), ports);
		await leaveRequestSaved(ctx, SLUG, maker, ports, { model: "fake-cast", beat: "0" });
		seedWorldPictures(ctx, "daylight", "door");

		// WHEN what changed is worked out
		const found = await againOf(ctx);

		// THEN both would be made again, and nothing waits, as beat 0 is only fetched
		expect(found).toMatchObject({ waits: false, again: { remakes: [0, 1] } });
	});

	it("should not wait for a beat the safety checker flagged, which a run skips", async () => {
		// GIVEN beat 1 made and beat 0 flagged, then a picture added to the world
		const { ctx } = await approvedWithPictures();
		const maker = fakeImageMaker();
		const ports = fakePorts({ imageMaker: maker });
		maker.flag.add(1);
		await run(generateImages(ctx, SLUG, { model: "fake-cast" }), ports);
		seedWorldPictures(ctx, "daylight", "door");

		// WHEN what changed is worked out
		const found = await againOf(ctx);

		// THEN nothing waits, as the next run stops at nothing and sends nothing
		expect(found).toMatchObject({ waits: false, again: { remakes: [1] } });
		await run(generateImages(ctx, SLUG, { model: "fake-cast" }), ports);
		expect(maker.submits).toHaveLength(2);
	});

	it("should name the beat after a flagged one, which approving sends again", async () => {
		// GIVEN beat 0, with maria, whose reroll was flagged beside its earlier image, beat 1
		// carrying on from that image, and one of maria's pictures gone since
		const { ctx, maria } = await approvedWithPictures();
		await change(ctx, (post) =>
			mapBeats(post, (beat) =>
				beat.index === 0
					? { ...beat, characters: ["maria"] }
					: { ...beat, characters: [], continues: true },
			),
		);
		await approve(ctx);
		const maker = fakeImageMaker();
		const ports = fakePorts({ imageMaker: maker });
		await run(generateImages(ctx, SLUG, { model: "fake-cast" }), ports);
		maker.flag.add(3);
		await run(generateImages(ctx, SLUG, { model: "fake-cast", beat: "0", reroll: true }), ports);
		removePicture(ctx, "maria", maria[0]);

		// WHEN what changed is worked out, then the user approves again and the images are priced
		const found = await againOf(ctx);
		await approve(ctx);
		const plan = await run(generateImages(ctx, SLUG, { model: "fake-cast" }, true), ports);

		// THEN nothing waits, and beat 1, which has an image, is named as made again after beat 0
		expect(found).toMatchObject({ waits: false, again: { remakes: [1] } });
		expect(
			plan.planned.filter(({ action }) => action === "generate").map(({ beat }) => beat),
		).toEqual([0, 1]);
	});

	it("should wait when a beat to make again carries on into one that shows the changed picture", async () => {
		// GIVEN beat 1, with maria, carrying on from beat 0, whose image is gone, as is her picture
		const { ctx, maria } = await approvedWithPictures();
		await change(ctx, (post) =>
			mapBeats(post, (beat) => ({ ...beat, continues: beat.index === 1 })),
		);
		await approve(ctx);
		await generate(ctx);
		const opening = (await postOf(ctx)).beats?.items[0]?.image?.file as string;
		rmSync(join(postDir(ctx, SLUG), opening));
		removePicture(ctx, "maria", maria[0]);

		// WHEN what changed is worked out
		// THEN it waits for the user, as the run that makes both stops at maria
		expect(await againOf(ctx)).toMatchObject({ waits: true });
		expect((await runFailure(generateImages(ctx, SLUG, { model: "fake-cast" }))).code).toBe(
			"needs-approval",
		);
	});

	/** Both beats made, beat 1 carrying on from beat 0, which shows maria and an AI clip of its image. */
	const withClipCarriedOn = async () => {
		const { ctx, maria } = await approvedWithPictures();
		await change(ctx, (post) =>
			mapBeats(post, (beat) =>
				beat.index === 0
					? { ...beat, characters: ["maria"] }
					: { ...beat, characters: [], continues: true },
			),
		);
		await approve(ctx);
		await generate(ctx);
		await change(ctx, (post) =>
			mapBeats(post, (beat) =>
				beat.index === 0 && beat.image !== undefined
					? { ...beat, clip: aiClipOf(beat.image.hash) }
					: beat,
			),
		);
		return { ctx, maria };
	};

	it("should name a beat with an AI clip whose image the next one carries on from", async () => {
		// GIVEN such a post, and one of maria's pictures replaced since
		const { ctx, maria } = await withClipCarriedOn();
		removePicture(ctx, "maria", maria[0]);

		// WHEN what changed is worked out, then the user approves again and the images are priced
		const found = await againOf(ctx);
		await approve(ctx);
		const plan = await run(generateImages(ctx, SLUG, { model: "fake-cast" }, true));

		// THEN the page named the beats that run would pay for
		expect(plan.planned?.map(({ beat }) => beat)).toEqual([0, 1]);
		expect(found).toMatchObject({ waits: false, again: { remakes: [0, 1] } });
	});

	it("should wait when the image such a clip was made from is gone too", async () => {
		// GIVEN such a post, whose opening's image and one of maria's pictures are gone
		const { ctx, maria } = await withClipCarriedOn();
		const opening = (await postOf(ctx)).beats?.items[0]?.image?.file as string;
		rmSync(join(postDir(ctx, SLUG), opening));
		removePicture(ctx, "maria", maria[0]);

		// WHEN what changed is worked out
		// THEN it waits for the user, as a plain run stops at maria
		expect(await againOf(ctx)).toMatchObject({ waits: true });
		expect((await runFailure(generateImages(ctx, SLUG, { model: "fake-cast" }))).code).toBe(
			"needs-approval",
		);
	});

	it("should count a picture a character gained among the reasons to make images again", async () => {
		// GIVEN every image made, then a picture added to maria and one to the world
		const { ctx } = await approvedWithPictures();
		await change(ctx, (post) => mapBeats(post, (beat) => ({ ...beat, world: "plain" }) as never));
		seedWorld(ctx, "plain", { style: "plain" });
		await approve(ctx);
		await generate(ctx);
		seedCharacter(ctx, "maria", "front", "side", "back");
		seedWorldPictures(ctx, "plain", "wall");

		// WHEN what changed is worked out
		const found = await againOf(ctx);

		// THEN only the world is named as changed, and approving remakes maria's beat too
		expect(found?.again.changed).toEqual([{ kind: "world", name: "plain" }]);
		expect(found?.again.remakes).toEqual([0, 1]);
	});

	it("should find nothing when a character only gains a picture, as the approved ones still go", async () => {
		// GIVEN an approved post, then a third picture of maria
		const { ctx } = await approvedWithPictures();
		seedCharacter(ctx, "maria", "back");

		// WHEN what changed is worked out
		// THEN there's nothing to approve, and the images are made
		expect(await againOf(ctx)).toBeUndefined();
		await generate(ctx);
	});

	it("should find nothing once the added picture is gone again", async () => {
		// GIVEN a picture added to the world, then removed
		const { ctx } = await approvedWithPictures();
		const [added] = seedWorldPictures(ctx, "daylight", "door");
		expect(await againOf(ctx)).toBeDefined();
		rmSync(join(worldPicturesFolder(ctx, "daylight"), pictureFileName(added as string)));

		// WHEN what changed is worked out
		// THEN there's nothing left to approve
		expect(await againOf(ctx)).toBeUndefined();
	});

	it("should find nothing when the world's file is gone, which an approval doesn't fix", async () => {
		// GIVEN an approved post whose world is then removed
		const { ctx } = await approvedWithPictures();
		rmSync(worldFile(ctx, "daylight"));

		// WHEN what changed is worked out
		// THEN it isn't asked for
		expect(await againOf(ctx)).toBeUndefined();
	});

	it("should name a character left with no picture, remaking nothing", async () => {
		// GIVEN every image made, then all of maria's pictures removed
		const { ctx, maria } = await approvedWithPictures();
		await generate(ctx);
		for (const hash of maria) removePicture(ctx, "maria", hash);

		// WHEN what changed is worked out
		const found = await againOf(ctx);

		// THEN she's named, and no beat, since the approval would be refused
		expect(found?.again).toEqual({
			changed: [{ kind: "character", name: "maria" }],
			remakes: [],
		});
	});

	it("should let the images be made once the user approves again", async () => {
		// GIVEN a picture added to the world after the approval
		const { ctx } = await approvedWithPictures();
		seedWorldPictures(ctx, "daylight", "door");

		// WHEN the script is approved again
		await approve(ctx);

		// THEN nothing is left to approve, and the run that refused goes through
		expect(await againOf(ctx)).toBeUndefined();
		await run(generateImages(ctx, SLUG, { model: "fake-cast", beat: "0" }));
	});
});

describe("the post's stage", () => {
	const review = (decision: "approve" | "reject" | "fix") => ({
		decision,
		draftHash: "d1",
		at: "2026-12-30T10:00:00.000Z",
	});

	it.each([
		["a draft waits for review", {}],
		["a draft was approved", { review: review("approve") }],
		["a draft was rejected", { review: review("reject") }],
	])("should wait for nothing while %s", async (_, fields) => {
		// GIVEN a post at that stage, whose images no longer fit their beats
		const { ctx } = await approvedWithPictures(withDraft());
		await change(ctx, (post) => ({ ...post, ...fields }) as Post);

		// WHEN its world gets a picture
		seedWorldPictures(ctx, "daylight", "door");

		// THEN it's offered, and holds nothing up
		expect(await againOf(ctx)).toMatchObject({ waits: false });
	});

	it("should wait for the user once they asked for fixes to the draft", async () => {
		// GIVEN a draft sent back for fixes, whose images no longer fit their beats
		const { ctx } = await approvedWithPictures(withDraft());
		await change(ctx, (post) => ({ ...post, review: review("fix") }) as Post);

		// WHEN its world gets a picture
		seedWorldPictures(ctx, "daylight", "door");

		// THEN the images still to make wait for the approval
		expect(await againOf(ctx)).toMatchObject({ waits: true });
	});

	const AT = "2026-12-30T10:00:00.000Z";
	const final = { file: "final.mp4", hash: "f", at: AT };

	it.each<[string, Partial<Post>]>([
		["final", { final }],
		["posted", { final, published: [{ platform: "tiktok", url: "https://x", at: AT }] }],
		["archived", { archivedAt: AT }],
	])("should find nothing once the post is %s", async (_, fields) => {
		// GIVEN a post nothing more is made for
		const { ctx } = await approvedWithPictures(withDraft());
		await change(ctx, (post) => ({ ...post, ...fields }));

		// WHEN its world gets a picture
		seedWorldPictures(ctx, "daylight", "door");

		// THEN nothing is asked
		expect(await againOf(ctx)).toBeUndefined();
	});
});

describe("a voice changed since the approval", () => {
	const DEEP: LibraryVoice = { provider: "fake-voices", voiceId: "v-deep", languages: ["en"] };
	const withVoice = (ctx: Context, voices: Readonly<Record<string, LibraryVoice>>): Context => ({
		...ctx,
		brand: { ...ctx.brand, voices },
	});

	const approvedWithVoice = async () => {
		const ctx = testContext({ brand: { voices: { deep: DEEP } } });
		await seedPost(ctx, SLUG);
		const text = "voice: deep\n\nYou were told sleep is for the weak.";
		await run(scriptSet.run({ post: SLUG, text, file: undefined, hook: undefined }, ctx, YES));
		await approve(ctx);
		return ctx;
	};
	const OTHER = { deep: { ...DEEP, voiceId: "v-other" } };

	it("should hold up the voice-over still to be made", async () => {
		// GIVEN an approved script with no audio, whose voice now has another id
		const ctx = withVoice(await approvedWithVoice(), OTHER);

		// WHEN what changed is worked out
		// THEN the voice-over waits for the user
		expect(await againOf(ctx)).toEqual({
			again: { changed: [{ kind: "voice", name: "deep" }], remakes: [] },
			waits: true,
		});
	});

	it("should wait for nothing once the voice-over is made, which stays", async () => {
		// GIVEN the voice-over made, then the voice changed
		const before = await approvedWithVoice();
		await run(
			audioVoice.run({ post: SLUG }, before, YES),
			fakePorts({ voiceMaker: fakeVoiceMaker() }),
		);

		// WHEN what changed is worked out
		// THEN it's offered, and nothing waits
		expect(await againOf(withVoice(before, OTHER))).toMatchObject({ waits: false });
	});

	it("should find nothing when the voice left the library, or the audio is the user's own", async () => {
		// GIVEN an approved script with a voice, then the user's own recording as its audio
		const ctx = await approvedWithVoice();
		const gone = await againOf(withVoice(ctx, {}));
		await change(ctx, (post) => ({ ...post, audio: withDraft().audio }) as Post);

		// WHEN what changed is worked out
		// THEN neither is asked for: one can't be approved, and the other is never read aloud
		expect(gone).toBeUndefined();
		expect(await againOf(withVoice(ctx, OTHER))).toBeUndefined();
	});
});
