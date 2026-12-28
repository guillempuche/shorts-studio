// `doctor`'s rows for the brand's look: every family it names has a file, the caption family can
// be drawn bold, the caption layout exists and suits the text renderer, and nothing in `fonts/` or
// `layouts/` is silently left out.

import { resolveLook } from "@shorts-studio/domain/manifest/resolved-look";
import { type Check, typed } from "@shorts-studio/kernel";
import { Effect } from "effect";
import { brandFileOf, type Context } from "./context.ts";
import { addFontFix, type FontLibrary, familiesOf, fontLibrary, missingFamilies } from "./fonts.ts";
import { captionLayoutOf, loadLayouts } from "./layouts.ts";
import { ShippedFonts, type TextRenderer } from "./render/ports.ts";

/** Lighter than this, a caption face is drawn bold by each renderer its own way. */
const BOLD_ENOUGH = 600;

const fontRows = (library: FontLibrary, ctx: Context): ReadonlyArray<Check> => {
	const look = resolveLook(ctx.brand.look);
	const missing = missingFamilies(library, look);
	const sourceOf = (family: string) =>
		library.files.find((font) => font.face.family.toLowerCase() === family.toLowerCase())
			?.source === "shipped"
			? "shipped"
			: "fonts/";
	const named = (["captions", "titles", "body"] as const)
		.filter((role) => !missing.includes(look.fonts[role]))
		.map((role) => `${role} ${look.fonts[role]} (${sourceOf(look.fonts[role])})`);
	const captionFaces = library.files.filter(
		(font) => font.face.family.toLowerCase() === look.fonts.captions.toLowerCase(),
	);
	return [
		...missing.map(
			(family): Check => ({
				name: "fonts",
				status: "fail",
				detail: `${brandFileOf(ctx)}'s look names "${family}", and no font file has it (fonts/ has ${familiesOf(library).join(", ")}).`,
				fix: addFontFix(family),
				code: "missing-tool",
			}),
		),
		...(missing.length === 0
			? [{ name: "fonts", status: "ok" as const, detail: named.join(", ") }]
			: []),
		...(captionFaces.length > 0 && captionFaces.every((font) => font.face.weight < BOLD_ENOUGH)
			? [
					{
						name: "fonts",
						status: "warn" as const,
						detail: `Captions are drawn bold, and ${look.fonts.captions} has no bold face: each renderer fakes one its own way.`,
						fix: `Add its bold weight: ${typed(`font add --google "${look.fonts.captions}" --weights 700`)}, or ${typed("font add --file <its bold .ttf>")}.`,
					},
				]
			: []),
		...library.skipped.map(
			(skipped): Check => ({
				name: "fonts",
				status: "warn",
				detail: `${skipped.file}: ${skipped.why}.`,
				fix: "Remove it, or replace it with a static .ttf or .otf file.",
			}),
		),
	];
};

/** The look's rows; a fonts or layouts folder that can't be read is a row too, never a crash. */
export const lookChecks = (ctx: Context, text: TextRenderer) =>
	Effect.gen(function* () {
		const look = resolveLook(ctx.brand.look);
		const fonts = yield* fontLibrary(ctx).pipe(
			Effect.map((library) => fontRows(library, ctx)),
			Effect.catch((error) =>
				Effect.succeed<ReadonlyArray<Check>>([
					{ name: "fonts", status: "fail", detail: error.message, fix: error.fix, code: "failed" },
				]),
			),
		);
		const layout = yield* captionLayoutOf(ctx, look, text).pipe(
			Effect.map(
				(captions): Check => ({
					name: "layout",
					status: "ok",
					detail: `captions ${captions.name}`,
				}),
			),
			Effect.catch((error) =>
				Effect.succeed<Check>({
					name: "layout",
					status: "fail",
					detail: error.message,
					fix: error.fix,
					code: "usage",
				}),
			),
		);
		const unusable = yield* loadLayouts(ctx).pipe(
			Effect.map((set) =>
				set.problems.map(
					(problem): Check => ({
						name: "layout",
						status: "warn",
						detail: `${problem.where} ${problem.what}.`,
						fix: "Fix the file (layout check --name <its name>), or remove it.",
					}),
				),
			),
			Effect.orElseSucceed((): ReadonlyArray<Check> => []),
		);
		const shipped = (yield* ShippedFonts).problems.map(
			(problem): Check => ({
				name: "fonts",
				status: "fail",
				detail: `A font shipped with shorts-studio can't be used: ${problem}.`,
				fix: "Reinstall shorts-studio.",
				code: "missing-tool",
			}),
		);
		return [...shipped, ...fonts, layout, ...unusable];
	});
