// Posts created and edited by hand, for tests of the store and of every context above it.

import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { hashOf } from "@shorts-studio/kernel";
import { NOW } from "@shorts-studio/kernel/test";
import { Effect } from "effect";
import type { Context } from "../application/context.ts";
import { createPost, postDir, updatePost } from "../application/post-store.ts";
import type { Post } from "../domain/post.ts";

export type PostFields = Partial<Omit<Post, "slug" | "manifestVersion" | "revision">>;

const STORY = "The story.\n";

/** A saved script, by its text's real hash: `seedPost` writes that text to script.md. */
export const SAVED_SCRIPT = { file: "script.md", hash: hashOf(STORY) } as const;

/** Creates a post with these fields, as if the commands that record them had already run. */
export const seedPost = async (
	ctx: Context,
	slug: string,
	fields: PostFields = {},
): Promise<Post> => {
	const post = await Effect.runPromise(
		createPost(ctx, { slug, createdAt: NOW.toISOString() }).pipe(
			Effect.andThen(
				updatePost(ctx, slug, "test", (post) => Effect.succeed({ ...post, ...fields })),
			),
		),
	);
	if (fields.script?.hash === SAVED_SCRIPT.hash)
		writeFileSync(join(postDir(ctx, slug), SAVED_SCRIPT.file), STORY);
	return post;
};

/** Edits a post's post.json by hand, as the user would: `edit` gets and returns its JSON. */
export const handEdit = (
	ctx: Context,
	slug: string,
	edit: (json: Record<string, unknown>) => Record<string, unknown>,
): void => {
	const file = join(postDir(ctx, slug), "post.json");
	writeFileSync(file, JSON.stringify(edit(JSON.parse(readFileSync(file, "utf8")))));
};
