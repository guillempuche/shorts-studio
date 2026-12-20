// `brand list`: the data folder's brand.json and the profiles beside it, each with its look in
// short and how many posts use it, so a person or an agent can tell which brand a post is for.

import { join } from "node:path";
import { DEFAULT_BRAND } from "@shorts-studio/domain/manifest/brand-name";
import { resolveLook } from "@shorts-studio/domain/manifest/resolved-look";
import { Effect, Schema } from "effect";
import { Brands } from "../brand/ports.ts";
import { type Brand, type Context, SettingsIssue } from "../context.ts";
import { defineOperation } from "../operation.ts";
import { readPosts } from "../post-store.ts";

const BrandSummary = Schema.Struct({
	/** `default` for the data folder's brand.json. */
	name: Schema.String,
	file: Schema.String,
	fonts: Schema.Struct({ titles: Schema.String, body: Schema.String, captions: Schema.String }),
	colours: Schema.Struct({
		text: Schema.String,
		accent: Schema.String,
		background: Schema.String,
		scrim: Schema.String,
	}),
	/** Posts made for it, archived ones included. */
	posts: Schema.Int,
	/** What's wrong in its file; the rest of it still applies. */
	issues: Schema.Array(SettingsIssue),
});
type BrandSummary = typeof BrandSummary.Type;

const summaryOf = (
	name: string,
	file: string,
	brand: Brand,
	issues: ReadonlyArray<SettingsIssue>,
	posts: number,
): BrandSummary => {
	const { fonts, colours } = resolveLook(brand.look);
	return { name, file, fonts, colours, posts, issues };
};

/** How many posts each brand has, brand.json's under `default`. Unreadable posts aren't counted. */
const postsByBrand = Effect.fnUntraced(function* (ctx: Context) {
	const { posts } = yield* readPosts(ctx);
	const counts = new Map<string, number>();
	for (const { post } of posts) {
		const brand = post.brand ?? DEFAULT_BRAND;
		counts.set(brand, (counts.get(brand) ?? 0) + 1);
	}
	return counts;
});

export const brandList = defineOperation({
	name: "brand_list",
	description:
		"List the brands: the data folder's brand.json (default) and each profile in brands/<name>/brand.json, with its fonts, colours, how many posts use it and what's wrong in its file. Folders in brands/ that aren't a profile are listed apart. post create --brand records one on a new post.",
	params: {},
	output: Schema.Struct({
		brands: Schema.Array(BrandSummary),
		strays: Schema.Array(Schema.Struct({ folder: Schema.String, why: Schema.String })),
	}),
	surface: "cli-and-mcp",
	spends: false,
	hints: { readonly: true, destructive: false, idempotent: true, openWorld: false },
	run: Effect.fn("brand_list")(function* (_input, ctx) {
		const brands = yield* Brands;
		const { names, strays } = yield* brands.list(ctx.paths.data);
		const profiles = yield* Effect.forEach(names, (name) => brands.load(ctx.paths.data, name));
		const posts = yield* postsByBrand(ctx);
		const defaultIssues = ctx.settingsIssues.filter((issue) => issue.risk === "brand");
		return {
			brands: [
				summaryOf(
					DEFAULT_BRAND,
					join(ctx.paths.data, "brand.json"),
					ctx.brand,
					defaultIssues,
					posts.get(DEFAULT_BRAND) ?? 0,
				),
				...profiles.map((profile) =>
					summaryOf(
						profile.name,
						profile.file,
						profile.brand,
						profile.issues,
						posts.get(profile.name) ?? 0,
					),
				),
			],
			strays,
		};
	}),
	render: (o) =>
		[
			...o.brands.flatMap((brand) => [
				`${brand.name}: ${brand.posts} post${brand.posts === 1 ? "" : "s"}, captions in ${brand.fonts.captions}, text ${brand.colours.text}, accent ${brand.colours.accent}`,
				`  ${brand.file}`,
				...brand.issues.map((issue) => `  ! ${issue.text}`),
			]),
			...o.strays.map((stray) => `! ${stray.folder} isn't a brand profile: it ${stray.why}.`),
		].join("\n"),
});
