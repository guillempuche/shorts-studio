// The part of world's schema that post.json stores, kept with the manifest so every context
// that reads a post can decode it. The rules that use it are in packages/domain/src/world.ts.

import { Schema } from "effect";
import type { WorldReference } from "./characters.ts";

/** Lowercase letters, digits and dashes, so it is a safe file name on every file system. */
export const WorldName = Schema.String.check(
	Schema.isPattern(/^[a-z0-9][a-z0-9-]{0,39}$/u, {
		message: "a world's name is lowercase letters, digits and dashes, such as soft-daylight",
	}),
).annotate({ description: "A world in the data folder's worlds/<name>.json." });

export type WorldName = typeof WorldName.Type;

/** Each world the beats use, with its picture hashes as `script approve` recorded them. */
export const ApprovedWorldPictures = Schema.Record(WorldName, Schema.Array(Schema.String));

export type ApprovedWorldPictures = typeof ApprovedWorldPictures.Type;

/**
 * The world a beat uses: its own, else its post's. A post's world is set when it's created (the
 * brand's default when none is given), so a later default never changes an existing post.
 */
export const worldNameOf = (
	post: { readonly world?: WorldName | undefined },
	beat: { readonly world?: WorldName | undefined },
): WorldName | undefined => beat.world ?? post.world;

/**
 * The pictures of `world` a beat in it sends, from what the user approved, sorted by hash. A world
 * the approval doesn't have sends nothing: the approval check refuses the beat first.
 */
export const worldReferencesOf = (
	world: WorldName | undefined,
	approved: ApprovedWorldPictures | undefined,
): ReadonlyArray<WorldReference> =>
	world === undefined || approved === undefined || !Object.hasOwn(approved, world)
		? []
		: [...(approved[world] ?? [])].sort().map((hash) => ({ world, hash }));
