// Which layouts there are: the shipped ones, and a fork's own in the data folder's `layouts/`, one
// JSON file each. A file that doesn't read, or reuses a shipped name, is a problem `layout check`
// and `layout list` report; drawing commands refuse a layout they can't use, never guess.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { extname, join } from "node:path";
import { fail, issueLine } from "@shorts-studio/domain/errors";
import {
	Layout,
	type LayoutKind,
	layoutShapeProblems,
	SHIPPED_LAYOUTS,
	sizesOf,
} from "@shorts-studio/domain/layouts";
import type { ResolvedLook } from "@shorts-studio/domain/manifest/resolved-look";
import type { Problem } from "@shorts-studio/domain/problems";
import { SLIDE_SIZES } from "@shorts-studio/domain/render/numbers";
import { Effect, Result, Schema } from "effect";
import type { Context } from "./context.ts";
import type { TextRenderer } from "./render/ports.ts";

/** The data folder's `layouts/`, where a fork keeps its own layouts. */
export const layoutsFolder = (ctx: Context): string => join(ctx.paths.data, "layouts");

export interface KnownLayout {
	readonly layout: Layout;
	/** The fork's file, or undefined for a shipped layout. */
	readonly file: string | undefined;
}

export interface LayoutSet {
	readonly layouts: ReadonlyArray<KnownLayout>;
	/** Files in `layouts/` that can't be used. */
	readonly problems: ReadonlyArray<Problem>;
}

const decodeLayout = Schema.decodeUnknownResult(Schema.fromJsonString(Layout), { errors: "all" });

const SHIPPED_NAMES: ReadonlySet<string> = new Set(SHIPPED_LAYOUTS.map((layout) => layout.name));

/** One fork file: its layout, or the problem with it. */
const readForkLayout = (file: string): Result.Result<KnownLayout, Problem> => {
	const decoded = decodeLayout(readFileSync(file, "utf8"));
	if (Result.isFailure(decoded)) {
		return Result.fail({ where: file, what: `isn't a layout: ${issueLine(decoded.failure)}` });
	}
	const layout = decoded.success;
	if (SHIPPED_NAMES.has(layout.name)) {
		return Result.fail({
			where: file,
			what: `reuses the shipped layout name "${layout.name}"; give it a name of its own`,
		});
	}
	return Result.succeed({ layout, file });
};

/** The shipped layouts, then the fork's by file name. */
export const loadLayouts = Effect.fn("layouts.load")(function* (ctx: Context) {
	const dir = layoutsFolder(ctx);
	const files = yield* Effect.try({
		try: () =>
			existsSync(dir)
				? readdirSync(dir)
						.filter((name) => extname(name).toLowerCase() === ".json")
						.sort()
						.map((name) => join(dir, name))
				: [],
		catch: () => fail("failed", `${dir} can't be read.`, "Check that it's a folder you can read."),
	});
	const read = yield* Effect.forEach(files, (file) =>
		Effect.try({
			try: () => readForkLayout(file),
			catch: () => fail("failed", `${file} can't be read.`, "Check that it's a file you can read."),
		}),
	);
	const forks = read.flatMap((result) => (Result.isSuccess(result) ? [result.success] : []));
	const problems: Array<Problem> = read.flatMap((result) =>
		Result.isFailure(result) ? [result.failure] : [],
	);
	const layouts: Array<KnownLayout> = SHIPPED_LAYOUTS.map((layout) => ({
		layout,
		file: undefined,
	}));
	for (const fork of forks) {
		if (layouts.some((known) => known.layout.name === fork.layout.name)) {
			problems.push({
				where: fork.file ?? "",
				what: `has the same name as another file in layouts/, "${fork.layout.name}"`,
			});
		} else layouts.push(fork);
	}
	const set: LayoutSet = { layouts, problems };
	return set;
});

/** The names of the layouts of `kind`, for an error that lists them. */
const namesOf = (set: LayoutSet, kind: LayoutKind): string =>
	set.layouts
		.filter((known) => known.layout.kind === kind)
		.map((known) => known.layout.name)
		.join(", ");

/**
 * The layout of `kind` called `name`, sound at the look's text size. An unknown name, another
 * kind's layout or one that leaves the frame is a usage error naming what there is.
 */
export const layoutNamed = Effect.fn("layouts.named")(function* (
	ctx: Context,
	name: string,
	kind: LayoutKind,
	look: ResolvedLook,
) {
	const set = yield* loadLayouts(ctx);
	const known = set.layouts.find((candidate) => candidate.layout.name === name);
	if (known === undefined || known.layout.kind !== kind) {
		return yield* fail(
			"usage",
			`There's no ${kind} layout called "${name}".`,
			`Use one of: ${namesOf(set, kind)} (layout list shows them all).`,
		);
	}
	const problems = sizesOf(kind, SLIDE_SIZES).flatMap((size) =>
		layoutShapeProblems(known.layout, look.textSize, size),
	);
	if (problems.length > 0) {
		return yield* fail(
			"usage",
			`The layout "${name}" can't be drawn at text size ${look.textSize}: ${problems.join("; ")}.`,
			`Fix it (layout check --name ${name}), or pick another: ${namesOf(set, kind)}.`,
		);
	}
	return known.layout;
});

/** The only caption layout libass draws: ASS has no boxes, gradients or pop-ins. */
export const ASS_CAPTION_LAYOUT = "bold-outline";

/** The look's caption layout, one that `text` can draw. */
export const captionLayoutOf = (ctx: Context, look: ResolvedLook, text: TextRenderer) =>
	Effect.gen(function* () {
		if (text === "ass" && look.captionLayout !== ASS_CAPTION_LAYOUT) {
			return yield* fail(
				"usage",
				`The caption layout "${look.captionLayout}" needs render.text "takumi": ASS draws only ${ASS_CAPTION_LAYOUT}.`,
				`Set render.text to "takumi" in config.json, or brand.json's look.captionLayout to "${ASS_CAPTION_LAYOUT}".`,
			);
		}
		return yield* layoutNamed(ctx, look.captionLayout, "caption", look);
	});
