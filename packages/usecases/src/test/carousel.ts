// Carousels for use case tests: a post whose beat images are on disk, slides over them, and the
// carousel as post.json holds it.

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Carousel } from "@shorts-studio/domain/manifest/carousel";
import type { Post } from "@shorts-studio/domain/post";
import { Effect, type Layer } from "effect";
import type { Ports } from "../app-ports.ts";
import type { Context } from "../context.ts";
import { carouselSet } from "../operations/carousel.ts";
import { postDir, readPost } from "../post-store.ts";
import { fakePorts, run } from "./fakes.ts";
import { seedPost, withDraft } from "./posts.ts";

const MODE = { dryRun: false, confirmed: true } as const;

type Role = "hook" | "point" | "proof" | "cta";

/** `n` slides, a hook first and a call to action last, each over beat 0's image unless `fields` says. */
export const slideInputs = (n = 5, fields: Record<string, unknown> = {}) =>
	Array.from({ length: n }, (_, i) => ({
		role: (i === 0 ? "hook" : i === n - 1 ? "cta" : "point") as Role,
		title: "Walk before nine",
		image: { beat: 0 },
		...fields,
	}));

/** Writes `text` at `file` in the post's folder. */
export const placeInPost = (ctx: Context, slug: string, file: string, text: string): void => {
	const path = join(postDir(ctx, slug), file);
	mkdirSync(dirname(path), { recursive: true });
	writeFileSync(path, text);
};

/** A post with a draft and two beats whose images are on disk (`images/beat-00.jpg`, `-01`). */
export const seedWithImages = async (
	ctx: Context,
	slug: string,
	fields: Partial<Post> = {},
): Promise<void> => {
	await seedPost(ctx, slug, { ...withDraft(), ...fields });
	placeInPost(ctx, slug, "images/beat-00.jpg", "beat 0's image");
	placeInPost(ctx, slug, "images/beat-01.jpg", "beat 1's image");
};

/** `carousel set` with `slides`, for both platforms unless `platforms` says. */
export const setSlides = (
	ctx: Context,
	slug: string,
	slides: ReadonlyArray<Record<string, unknown>>,
	ports: Layer.Layer<Ports> = fakePorts(),
	platforms?: string,
) =>
	run(
		carouselSet.run({ post: slug, slides: slides as never, from: undefined, platforms }, ctx, MODE),
		ports,
	);

/** The post's carousel as post.json holds it now. */
export const carouselNow = async (ctx: Context, slug: string): Promise<Carousel | undefined> =>
	(await Effect.runPromise(readPost(ctx, slug))).carousel;
