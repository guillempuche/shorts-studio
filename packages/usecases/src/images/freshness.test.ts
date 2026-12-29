// What picking a look changes in the rest of a post, by the rule that says an image is out of date.

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type Beat, mapBeats, type Post } from "@shorts-studio/domain/post";
import { describe, expect, it } from "vitest";
import { seedOf } from "../manifest/beat-seed.ts";
import { postDir } from "../post-store.ts";
import { testContext } from "../test/context.ts";
import { approvedAsIs, seedPost } from "../test/posts.ts";
import { type LookShown, pickEffects } from "./freshness.ts";

const SLUG = "2026-12-29-looks";

/** The opening's image now, and a look with another picture in each world. */
const NOW_SHOWN: LookShown = { world: "daylight", hash: "h0" };
const DAYLIGHT: LookShown = { world: "daylight", hash: "other" };
const DREAM: LookShown = { world: "dream", hash: "dream" };

const CLIP: NonNullable<Beat["clip"]> = {
	file: "clips/1.mp4",
	hash: "c",
	sourceHash: "s",
	source: "beach.mov",
	from: 0,
	frames: 30,
	hasSound: false,
	focus: { x: 0.5, y: 0.5 },
	sound: "mute",
	origin: "mine",
};

type Image = NonNullable<Beat["image"]>;
/** A beat after the opening; `image: false` has none, and fields replace those of a fresh one. */
type Later = Omit<Partial<Beat>, "image"> & { readonly image?: false | Partial<Image> };

/** An approved post in daylight whose images all fit, with `later` after its opening. */
const approvedPost = async (later: ReadonlyArray<Later>) => {
	const ctx = testContext();
	const beats = [{} as Later, ...later].map(({ image, ...fields }, index) => {
		const beat: Beat = {
			index,
			start: index,
			end: index + 1,
			text: "",
			prompt: `p${index}`,
			...fields,
		};
		if (image === false) return beat;
		const made: Image = {
			file: `images/${index}.jpg`,
			hash: `h${index}`,
			inputHash: `i${index}`,
			provider: "fal",
			model: "fake-cast",
			seed: seedOf(SLUG, beat),
			prompt: `p${index}`,
			source: "generated",
			world: "daylight",
			...(beat.continues ? { references: [{ beat: index - 1, hash: `h${index - 1}` }] } : {}),
			...image,
		};
		return { ...beat, image: made };
	});
	const post = await seedPost(
		ctx,
		SLUG,
		approvedAsIs({
			world: "daylight",
			script: { file: "script.md", hash: "s" },
			beats: { inputHash: "b", items: beats },
		}),
	);
	mkdirSync(join(postDir(ctx, SLUG), "images"), { recursive: true });
	for (const { image } of beats) {
		if (image !== undefined) writeFileSync(join(postDir(ctx, SLUG), image.file), "x");
	}
	return { ctx, post };
};

describe("pickEffects", () => {
	it("should undo the approval and redraw pictures only for another world than the post's", async () => {
		// GIVEN beat 1 drawn in the post's world
		const { ctx, post } = await approvedPost([{}]);

		// WHEN another daylight and dream are offered
		const effects = pickEffects(ctx, post, [DAYLIGHT, DREAM]);

		// THEN only dream undoes anything
		expect(effects).toEqual({
			unapproves: ["dream"],
			redraws: [{ worlds: ["dream"], beats: [1] }],
			ownWorld: [],
		});
	});

	it("should undo the approval for the post's own world too when the opening had another", async () => {
		// GIVEN an approved post in daylight whose only beat, the opening, is in ink
		const { ctx, post } = await approvedPost([]);
		const inInk: Post = mapBeats(post, (beat) => ({ ...beat, world: "ink" }));
		const approved: Post = { ...inInk, ...approvedAsIs(inInk) };

		// WHEN daylight and ink are offered
		const { unapproves } = pickEffects(ctx, approved, [DAYLIGHT, { world: "ink", hash: "ink" }]);

		// THEN daylight moves the opening, and ink leaves it as approved
		expect(unapproves).toEqual(["daylight"]);
	});

	it.each<[string, Later, ReadonlyArray<number>]>([
		["a picture made in the post's world", {}, [1]],
		["no picture", { image: false }, []],
		["a picture the user brought", { image: { source: "imported" } }, []],
		["a picture the user picked", { image: { picked: true } }, []],
		["a world of its own", { world: "ink", image: { world: "ink" } }, []],
		["a picture already out of date", { image: { prompt: "an earlier prompt" } }, []],
		["a clip", { clip: CLIP }, []],
	])("should say what another world does to a beat with %s", async (_, beat, redrawn) => {
		// GIVEN the beat after the opening
		const { ctx, post } = await approvedPost([beat]);

		// WHEN dream is offered
		const { redraws } = pickEffects(ctx, post, [DREAM]);

		// THEN it's drawn again only when its picture fits now and wouldn't after the pick
		expect(redraws.flatMap(({ beats }) => beats)).toEqual(redrawn);
	});

	it("should redraw the beats that carry on from the opening, whatever the look's world", async () => {
		// GIVEN beats 1 and 2 each carrying on from the one before, and beat 3 on its own
		const { ctx, post } = await approvedPost([{ continues: true }, { continues: true }, {}]);

		// WHEN another daylight and dream are offered
		const { redraws } = pickEffects(ctx, post, [DAYLIGHT, DREAM]);

		// THEN daylight redraws the chain, and dream every beat
		expect(redraws).toEqual([
			{ worlds: ["daylight"], beats: [1, 2] },
			{ worlds: ["dream"], beats: [1, 2, 3] },
		]);
	});

	it("should redraw nothing when the look is the opening's image now", async () => {
		// GIVEN a beat that carries on from the opening
		const { ctx, post } = await approvedPost([{ continues: true }]);

		// WHEN the opening's image is offered
		const effects = pickEffects(ctx, post, [NOW_SHOWN]);

		// THEN picking it changes nothing
		expect(effects).toEqual({ unapproves: [], redraws: [], ownWorld: [] });
	});

	it.each<[string, Partial<Image>, ReadonlyArray<number>]>([
		["redraw it when the user picked it", { picked: true }, [1]],
		["leave it when it was made without the opening", { continuity: "model", references: [] }, []],
	])("should follow what a carried-on picture was made from: %s", async (_, image, redrawn) => {
		// GIVEN a beat that carries on from the opening
		const { ctx, post } = await approvedPost([{ continues: true, image }]);

		// WHEN another look in the post's world is offered
		const { redraws } = pickEffects(ctx, post, [DAYLIGHT]);

		// THEN only a picture made from the opening's is drawn again
		expect(redraws.flatMap(({ beats }) => beats)).toEqual(redrawn);
	});

	it("should redraw a beat drawn before the opening had a picture to carry on from", async () => {
		// GIVEN an opening with no image, and beat 1 drawn without it
		const { ctx, post } = await approvedPost([{ continues: true, image: { references: [] } }]);
		const noOpening = mapBeats(post, (beat) => {
			if (beat.index !== 0) return beat;
			const { image: _, ...rest } = beat;
			return rest;
		});

		// WHEN a look not drawn yet is estimated
		const { redraws } = pickEffects(ctx, noOpening, [{ world: "daylight" }]);

		// THEN beat 1 is drawn again, now from the look
		expect(redraws).toEqual([{ worlds: ["daylight"], beats: [1] }]);
	});
});
