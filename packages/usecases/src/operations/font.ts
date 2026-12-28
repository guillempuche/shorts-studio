// `font add` and `font list`: the brand's own font files, in the data folder's `fonts/`.
//
// `font add` changes how every draft looks, so it's the user's, on the CLI only. It writes every
// file of one call to a temporary name first and renames them in only when all are whole, under
// `fonts.lock`, so a render or another `font add` never sees half a family.

import {
	existsSync,
	mkdirSync,
	readFileSync,
	renameSync,
	rmSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { type FontFace, readFontFace } from "@shorts-studio/domain/font-file";
import { resolveLook } from "@shorts-studio/domain/manifest/resolved-look";
import {
	fail,
	fileStep,
	fullPath,
	lockBusy,
	type ShortsError,
	typed,
	withLock,
} from "@shorts-studio/kernel";
import { Effect, Result, Schema } from "effect";
import type { Context } from "../context.ts";
import { faceKey, familiesOf, fontLibrary, fontsFolder, missingFamilies } from "../fonts.ts";
import { defineOperation, p } from "../operation.ts";
import { FontDownloader } from "../render/ports.ts";

/** The weights `--google` downloads unless `--weights` says: what captions and body text use. */
const DEFAULT_WEIGHTS = [400, 700] as const;

/** A font file to add: its bytes, its face, and what to call it in errors. */
interface Candidate {
	readonly from: string;
	readonly bytes: Uint8Array;
	readonly face: FontFace;
}

/** The face in `bytes`, or a usage error saying why the file can't be used. */
const candidateOf = (from: string, bytes: Uint8Array): Effect.Effect<Candidate, ShortsError> =>
	Result.match(readFontFace(bytes), {
		onSuccess: (face) => Effect.succeed({ from, bytes, face }),
		onFailure: (why) =>
			Effect.fail(
				fail(
					"usage",
					`${from} can't be added: ${why}.`,
					`Pass a static .ttf or .otf file, or ${typed("font add --google <family>")} for a Google Fonts family.`,
				),
			),
	});

/** A file name safe on every disk, and the same whatever the case: `lora-700-italic.ttf`. */
export const fontFileName = (face: FontFace): string => {
	const slug = face.family
		.normalize("NFKD")
		.replace(/[^\p{L}\p{N}]+/gu, "-")
		.replace(/^-+|-+$/g, "")
		.toLowerCase();
	return `${slug || "font"}-${face.weight}${face.italic ? "-italic" : ""}.${face.format}`;
};

/** `--weights 400,700` as numbers, each a CSS weight. */
const weightsOf = (text: string | undefined): Effect.Effect<ReadonlyArray<number>, ShortsError> => {
	if (text === undefined) return Effect.succeed(DEFAULT_WEIGHTS);
	const weights = text.split(",").map((part) => Number(part.trim()));
	return weights.every((w) => Number.isInteger(w) && w >= 100 && w <= 900 && w % 100 === 0)
		? Effect.succeed(weights)
		: Effect.fail(
				fail("usage", `--weights ${text} isn't a list of weights.`, "Use weights like 400,700."),
			);
};

/** Where each candidate goes, refusing a face `fonts/` has unless `replace`. */
const placements = Effect.fnUntraced(function* (
	ctx: Context,
	candidates: ReadonlyArray<Candidate>,
	replace: boolean,
) {
	const library = yield* fontLibrary(ctx);
	const brand = library.files.filter((font) => font.source === "brand");
	return yield* Effect.forEach(candidates, (candidate): Effect.Effect<Placement, ShortsError> => {
		const there = brand.find((font) => faceKey(font.face) === faceKey(candidate.face));
		const target = join(fontsFolder(ctx), fontFileName(candidate.face));
		if (there !== undefined && !replace) {
			return Effect.fail(
				fail(
					"usage",
					`fonts/ already has ${candidate.face.family} ${candidate.face.weight}${candidate.face.italic ? " italic" : ""}: ${there.file}.`,
					"Add it with --replace to use the new file instead.",
				),
			);
		}
		return Effect.succeed({ candidate, target, replaces: there?.file });
	});
});

/** Whether two paths name one file, whatever case the disk ignores. */
const sameFile = (a: string, b: string): boolean => {
	if (!existsSync(a) || !existsSync(b)) return a === b;
	const [first, second] = [statSync(a), statSync(b)];
	return first.dev === second.dev && first.ino === second.ino;
};

interface Placement {
	readonly candidate: Candidate;
	readonly target: string;
	/** The file of the same face it replaces, with --replace. */
	readonly replaces: string | undefined;
}

/**
 * Writes every candidate to a temporary name beside its target, then renames them all in. Until
 * then `fonts/` is as it was: whatever stops the run, the scope removes the temporary files.
 */
const writeAll = (placed: ReadonlyArray<Placement>) =>
	Effect.scoped(
		Effect.gen(function* () {
			const temps: Array<string> = [];
			yield* Effect.addFinalizer(() =>
				Effect.sync(() => {
					for (const temp of temps) rmSync(temp, { force: true });
				}),
			);
			yield* fileStep(() => {
				for (const { candidate, target } of placed) {
					mkdirSync(dirname(target), { recursive: true });
					const temp = `${target}.${process.pid}.adding`;
					temps.push(temp);
					writeFileSync(temp, candidate.bytes);
				}
			}, "Check that the data folder can be written and the disk isn't full.");
			yield* fileStep(() => {
				placed.forEach(({ target, replaces }, i) => {
					renameSync(temps[i] as string, target);
					// On a disk that ignores case, `Lora-700.ttf` is the file just written as `lora-700.ttf`.
					if (replaces !== undefined && !sameFile(replaces, target)) {
						rmSync(replaces, { force: true });
					}
				});
			}, "Check that fonts/ can be written, then run it again.");
		}),
	);

const AddedFont = Schema.Struct({
	family: Schema.String,
	weight: Schema.Int,
	italic: Schema.Boolean,
	file: Schema.String,
});

export const fontAdd = defineOperation({
	name: "font_add",
	description:
		"Add a font family to the brand, in the data folder's fonts/: a .ttf or .otf file (--file), or the weights of a Google Fonts family (--google). Refuses a file that isn't a static font, and a family, weight and style fonts/ already has unless --replace. Each call adds all its files or none. Name the family in brand.json's look to use it. CLI only.",
	params: {
		file: p.optional(p.string("A .ttf or .otf font file")),
		google: p.optional(p.string('A Google Fonts family, e.g. "Lora"')),
		weights: p.optional(p.string("With --google: the weights, comma-separated (default 400,700)")),
		replace: p.boolean("Replace a face fonts/ already has (same family, weight and style)"),
	},
	output: Schema.Struct({ added: Schema.Array(AddedFont), replaced: Schema.Array(Schema.String) }),
	surface: "cli-only",
	spends: false,
	hints: { readonly: false, destructive: false, idempotent: false, openWorld: true },
	run: Effect.fn("font_add")(function* (input, ctx) {
		if ((input.file === undefined) === (input.google === undefined)) {
			return yield* fail(
				"usage",
				"font add needs one of --file or --google.",
				`${typed("font add --file <font.ttf>")}, or ${typed("font add --google <family>")}.`,
			);
		}
		const file = input.file === undefined ? undefined : fullPath(input.file);
		const candidates =
			file !== undefined
				? [yield* candidateOf(file, yield* readFontBytes(file))]
				: yield* downloaded(input.google as string, yield* weightsOf(input.weights));
		const dir = fontsFolder(ctx);
		yield* fileStep(
			() => mkdirSync(ctx.paths.data, { recursive: true }),
			`Check that ${ctx.paths.data} can be made and written.`,
		);
		const placed = yield* withLock(
			join(ctx.paths.data, "fonts.lock"),
			"font add",
			lockBusy("The brand's fonts"),
			Effect.gen(function* () {
				const placed = yield* placements(ctx, candidates, input.replace);
				yield* writeAll(placed);
				return placed;
			}),
			{ processStartedAt: ctx.processStartedAt, machine: ctx.machineId() },
		);
		ctx.log(`Added to ${dir}. Name the family in brand.json's look to draw with it.`);
		return {
			added: placed.map(({ candidate, target }) => ({
				family: candidate.face.family,
				weight: candidate.face.weight,
				italic: candidate.face.italic,
				file: target,
			})),
			replaced: placed.flatMap(({ replaces }) => (replaces === undefined ? [] : [replaces])),
		};
	}),
	render: (o) =>
		[
			...o.added.map(
				(font) =>
					`Added ${font.family} ${font.weight}${font.italic ? " italic" : ""}: ${font.file}`,
			),
			...o.replaced.map((file) => `Replaced ${file}`),
		].join("\n"),
});

const readFontBytes = (file: string): Effect.Effect<Uint8Array, ShortsError> =>
	Effect.try({
		try: () => readFileSync(file),
		catch: () =>
			fail(
				existsSync(file) ? "failed" : "not-found",
				`${file} can't be read.`,
				"Check the path: a .ttf or .otf file you can read.",
			),
	});

/** Every asked weight of a Google Fonts family, each checked as a font, or a failure. */
const downloaded = Effect.fnUntraced(function* (family: string, weights: ReadonlyArray<number>) {
	const downloader = yield* FontDownloader;
	const fonts = yield* downloader.download(family, weights);
	return yield* Effect.forEach(fonts, (font) =>
		candidateOf(`${family} ${font.weight}${font.italic ? " italic" : ""}`, font.bytes),
	);
});

const ListedFamily = Schema.Struct({
	family: Schema.String,
	weights: Schema.Array(Schema.Int),
	italic: Schema.Boolean,
	source: Schema.Literals(["brand", "shipped"]),
	files: Schema.Array(Schema.String),
	licence: Schema.optionalKey(Schema.String),
});

export const fontList = defineOperation({
	name: "font_list",
	description:
		"List the font families text can be drawn with: the brand's, in the data folder's fonts/, and the ones shipped with shorts-studio (with their licence). Also which family the look uses for captions, titles and body text, any it names with no file, and files in fonts/ that aren't used, with why.",
	params: {},
	output: Schema.Struct({
		families: Schema.Array(ListedFamily),
		look: Schema.Struct({ captions: Schema.String, titles: Schema.String, body: Schema.String }),
		missing: Schema.Array(Schema.String),
		skipped: Schema.Array(Schema.Struct({ file: Schema.String, why: Schema.String })),
	}),
	surface: "cli-and-mcp",
	spends: false,
	hints: { readonly: true, destructive: false, idempotent: true, openWorld: false },
	run: Effect.fn("font_list")(function* (_input, ctx) {
		const library = yield* fontLibrary(ctx);
		const look = resolveLook(ctx.brand.look);
		const families = familiesOf(library).map((family) => {
			const files = library.files.filter((font) => font.face.family === family);
			const first = files[0];
			const licence = first?.licence;
			return {
				family,
				weights: [...new Set(files.map((font) => font.face.weight))].sort((a, b) => a - b),
				italic: files.some((font) => font.face.italic),
				source: first?.source ?? "brand",
				files: files.map((font) => font.file),
				...(licence === undefined ? {} : { licence }),
			};
		});
		return {
			families,
			look: look.fonts,
			missing: missingFamilies(library, look),
			skipped: library.skipped,
		};
	}),
	render: (o) =>
		[
			...o.families.map(
				(f) =>
					`${f.family}: ${f.weights.join(", ")}${f.italic ? " (with italics)" : ""}, ${f.source === "shipped" ? `shipped${f.licence === undefined ? "" : `, ${f.licence}`}` : "fonts/"}`,
			),
			`Look: captions ${o.look.captions}, titles ${o.look.titles}, body ${o.look.body}`,
			...o.missing.map(
				(family) => `Missing: ${family} has no file (${typed(`font add --google "${family}"`)})`,
			),
			...o.skipped.map((s) => `Not used: ${s.file}: ${s.why}`),
		].join("\n"),
});
