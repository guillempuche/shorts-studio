// Which brand a run on a post uses: the profile its post.json records, else brand.json. Every
// operation goes through `withPostBrand`, so no reader of `ctx.brand` can draw a post in another
// brand's look, whatever the shell sets.

import { existsSync } from "node:fs";
import { join } from "node:path";
import type { NextStep } from "@shorts-studio/kernel";
import { issueLine } from "@shorts-studio/kernel";
import type { Context, Operation, Params, SettingsIssue } from "@shorts-studio/manifest";
import { BrandName, postDir, readPost, Slug } from "@shorts-studio/manifest";
import { Effect, Result, Schema } from "effect";
import { type BrandProfile, Brands } from "./brand/ports.ts";
import { brandFile, unknownBrand } from "./brand-files.ts";

const isSlug = Schema.is(Slug);
const decodeBrandName = Schema.decodeUnknownResult(BrandName);

/** The one command that still runs on a post whose brand profile is gone, to say so. */
const RUNS_WITH_BRAND_GONE: ReadonlySet<string> = new Set(["post_show"]);

/**
 * The profile a `--brand` flag names, as on `post create` and `voice add`, read before anything is
 * written, so a name that isn't a profile changes nothing. `retry` is the same call with the
 * closest name.
 */
export const profileNamed = (ctx: Context, name: string, retry: (closest: BrandName) => NextStep) =>
	Effect.gen(function* () {
		const brands = yield* Brands;
		const { names } = yield* brands.list(ctx.paths.data);
		const decoded = decodeBrandName(name);
		if (Result.isFailure(decoded)) {
			const problem = `"${name}" can't be a brand's name: ${issueLine(decoded.failure)}.`;
			return yield* unknownBrand(ctx.paths.data, name, names, retry, problem);
		}
		if (!names.includes(decoded.success)) {
			return yield* unknownBrand(ctx.paths.data, name, names, retry);
		}
		return yield* brands.load(ctx.paths.data, decoded.success);
	});

/** `ctx` with `profile` in place of brand.json: its settings, and its issues in place of brand.json's. */
export const withProfile = (ctx: Context, profile: BrandProfile): Context => ({
	...ctx,
	brand: profile.brand,
	brandProfile: { name: profile.name, file: profile.file },
	settingsIssues: [...settingsBesideBrand(ctx), ...profile.issues],
});

/**
 * Brand.json's issues, and those of `SHORTS_BRAND_*` variables, are about the default brand only,
 * so they neither stop nor warn on a profile's post.
 */
const settingsBesideBrand = (ctx: Context): ReadonlyArray<SettingsIssue> =>
	ctx.settingsIssues.filter((issue) => issue.risk !== "brand");

/** A profile whose file was removed: nothing is drawn or spent, and `post show` says what to do. */
const withGoneProfile = (ctx: Context, name: BrandName, file: string): Context => ({
	...ctx,
	brand: {},
	brandProfile: { name, file, gone: true },
	settingsIssues: [
		...settingsBesideBrand(ctx),
		{ source: file, risk: "brand", text: `the post's brand profile ${name} is gone.` },
	],
});

/**
 * The brand profile `post` records, or undefined when it records none, or isn't a post that can
 * be read: a saved collection, a post not made yet, or a post.json that doesn't read, which the
 * command fails on itself, with its own error.
 */
export const recordedBrand = (ctx: Context, post: unknown): Effect.Effect<BrandName | undefined> =>
	isSlug(post) && existsSync(join(postDir(ctx, post), "post.json"))
		? readPost(ctx, post).pipe(
				Effect.map((read) => read.brand),
				Effect.orElseSucceed(() => undefined),
			)
		: Effect.succeed(undefined);

/**
 * The context for a post that records brand profile `name`, or `ctx` when it records none.
 * `onlyShows` is for what only shows the post, which still runs when the profile is gone.
 */
export const contextForBrand = (ctx: Context, name: BrandName | undefined, onlyShows: boolean) =>
	Effect.gen(function* () {
		if (name === undefined) return ctx;
		const brands = yield* Brands;
		const loadProfileCtx = brands
			.load(ctx.paths.data, name)
			.pipe(Effect.map((profile) => withProfile(ctx, profile)));
		if (!onlyShows) return yield* loadProfileCtx;
		return yield* loadProfileCtx.pipe(
			Effect.catchReason("ShortsError", "NotFound", () =>
				Effect.succeed(withGoneProfile(ctx, name, brandFile(ctx.paths.data, name))),
			),
		);
	});

/**
 * `contextForBrand` for the review page, which outlives the runs beside it: a page started from a
 * shell reads brand.json again, as each of those runs does (`Context.brandNow`).
 */
export const contextForPage = (ctx: Context, name: BrandName | undefined, onlyShows: boolean) =>
	contextForBrand(name === undefined ? withBrandNow(ctx) : ctx, name, onlyShows);

const withBrandNow = (ctx: Context): Context => {
	if (ctx.brandNow === undefined) return ctx;
	const { brand, issues } = ctx.brandNow();
	return { ...ctx, brand, settingsIssues: [...settingsBesideBrand(ctx), ...issues] };
};

/** The context for a run of `operation` on `input`: its post's brand profile, when it has one. */
export const contextForInput = (operation: string, input: unknown, ctx: Context) =>
	Effect.flatMap(recordedBrand(ctx, (input as { readonly post?: unknown }).post), (name) =>
		contextForBrand(ctx, name, RUNS_WITH_BRAND_GONE.has(operation)),
	);

/** `operation`, run with its post's brand. */
export const withPostBrand = <P extends Params, O, R>(
	operation: Operation<P, O, R>,
): Operation<P, O, R | Effect.Services<ReturnType<typeof contextForInput>>> => ({
	...operation,
	run: (input, ctx, mode) =>
		Effect.flatMap(contextForInput(operation.name, input, ctx), (postCtx) =>
			operation.run(input, postCtx, mode),
		),
});
