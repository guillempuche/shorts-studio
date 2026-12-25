// The seed a beat's image is made with. post.json keeps it, and a forked post keeps its beats'
// seeds, so the same prompt draws the same picture.

import type { Beat } from "@shorts-studio/domain/post";
import { hashOf } from "@shorts-studio/kernel";

// 2^31 - 1: seeds stay within a signed 32-bit integer.
export const SEED_LIMIT = 2_147_483_647;

/** A fixed default seed for each beat, so running again without --reroll gives the same image. */
export const defaultSeed = (slug: string, index: number): number =>
	Number.parseInt(hashOf(slug, index).slice(0, 8), 16) % SEED_LIMIT;

/** The seed a beat's image is made with: its own, else its default. */
export const seedOf = (slug: string, beat: Beat): number =>
	beat.seed ?? defaultSeed(slug, beat.index);
