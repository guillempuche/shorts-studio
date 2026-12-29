// What a cover is drawn with, and whether a recorded one still shows the post as it is: shared by
// `cover render`, which records the look it drew in, and `post show`, which compares against it.

import { existsSync } from "node:fs";
import { join } from "node:path";
import { type CoverPlatform, CoverStale, coverStaleness } from "@shorts-studio/domain/cover";
import type { Layout } from "@shorts-studio/domain/layouts";
import type { Covers } from "@shorts-studio/domain/manifest/cover";
import { resolveLook } from "@shorts-studio/domain/manifest/resolved-look";
import type { Post } from "@shorts-studio/domain/post";
import { COVER } from "@shorts-studio/domain/render/numbers";
import { textOrderOf } from "@shorts-studio/domain/text-direction";
import { fileHash, hashOf } from "@shorts-studio/kernel";
import { Effect, Result, Schema } from "effect";
import type { Context } from "./context.ts";
import { beatHintOf } from "./draft-hints.ts";
import { loadTextFonts } from "./fonts.ts";
import { layoutNamed } from "./layouts.ts";
import { postDir } from "./post-store.ts";
import { LayoutDrawer } from "./render/ports.ts";
import { wideWordsLook } from "./render/wide-words.ts";
import { finishOf } from "./render-beats.ts";

/** How a cover of `hook` in `layout` is drawn now: the drawer, the look and its font files. */
export const coverLookOf = (ctx: Context, layout: Layout, hook: string) =>
	Effect.gen(function* () {
		const drawer = yield* LayoutDrawer;
		const look = resolveLook(ctx.brand.look);
		const fonts = yield* loadTextFonts(ctx, look);
		return hashOf({
			drawer: drawer.version,
			look,
			layout,
			fonts: fonts.hash,
			...textOrderOf([hook]),
			...(yield* wideWordsLook([{ layout, look, fonts, size: COVER.size, text: { title: hook } }])),
		});
	});

/** A recorded cover as `post show` gives it: its file, its hook, and why it's out of date. */
export const CoverState = Schema.Struct({
	file: Schema.String,
	hook: Schema.String,
	stale: Schema.Array(CoverStale),
});
type CoverState = typeof CoverState.Type;

/** Each platform's recorded cover, as `post show` gives them. */
export const CoverStates = Schema.Struct({
	instagram: Schema.optionalKey(CoverState),
	tiktok: Schema.optionalKey(CoverState),
	youtube: Schema.optionalKey(CoverState),
});

/**
 * Each recorded cover and why it's out of date. A look that can't be worked out (a font with no
 * file, a layout gone) never counts as changed, so `post show` still answers.
 */
export const coverStates = (ctx: Context, post: Post) =>
	Effect.gen(function* () {
		const covers: Covers = post.covers ?? {};
		const look = resolveLook(ctx.brand.look);
		const states: { [Platform in CoverPlatform]?: CoverState } = {};
		for (const [platform, cover] of Object.entries(covers) as ReadonlyArray<
			[CoverPlatform, NonNullable<Covers[CoverPlatform]>]
		>) {
			const lookNow = yield* layoutNamed(ctx, cover.layout, "cover", look).pipe(
				Effect.flatMap((layout) => coverLookOf(ctx, layout, cover.hook)),
				Effect.orElseSucceed(() => "unavailable"),
			);
			const file = join(postDir(ctx, post.slug), cover.file);
			const hashNow = existsSync(file)
				? yield* fileHash(file).pipe(Effect.orElseSucceed(() => undefined))
				: undefined;
			const shown = post.beats?.items.find((beat) => beat.index === cover.picture.beat);
			const hint =
				shown === undefined
					? Result.succeed(undefined)
					: yield* Effect.result(beatHintOf(ctx, post, shown));
			states[platform] = {
				file,
				hook: cover.hook,
				stale: coverStaleness(post, platform, cover, lookNow, hashNow, Result.map(hint, finishOf)),
			};
		}
		return states;
	});
