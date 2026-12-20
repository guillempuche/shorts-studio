// The folder of font files libass reads for a draft's captions, through ffmpeg's `fontsdir`.
//
// ffmpeg is another process, so it can't read the fonts inside a release binary or the use case's
// bytes: they're written to this machine's cache, one folder per set of files, named by the hash
// of the bytes written. It's made in a temporary folder beside it and renamed whole, so posts
// rendering at once never read half a file; a folder already there is reused only when every file
// is in it at its size (macOS may empty caches).

import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	renameSync,
	rmSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type CaptionStyle, DEFAULT_CAPTION_STYLE, toAss } from "@shorts-studio/domain/captions";
import { fail, type ShortsError } from "@shorts-studio/domain/errors";
import { resolveLook } from "@shorts-studio/domain/manifest/resolved-look";
import { fileStep, hashOf } from "@shorts-studio/usecases/files";
import { loadTextFonts } from "@shorts-studio/usecases/fonts";
import type { Check } from "@shorts-studio/usecases/ports";
import {
	ShippedFonts,
	type TextFonts,
	type TextRenderer,
} from "@shorts-studio/usecases/render/ports";
import { Effect } from "effect";
import type { ProviderContext } from "./node.ts";
import { noLibassFix, noLibassTakumiFix } from "./tool-fixes.ts";

/** The files libass needs: the caption family's. It takes missing letters from system fonts. */
const captionFiles = (fonts: TextFonts) => {
	const family = fonts.chains.captions[0]?.toLowerCase();
	return fonts.files
		.filter((font) => font.face.family.toLowerCase() === family)
		.map((font) => ({ name: `${font.hash.slice(0, 16)}.${font.face.format}`, bytes: font.bytes }));
};

type FolderFile = ReturnType<typeof captionFiles>[number];

/** Every file there, at its size. */
const isWhole = (dir: string, files: ReadonlyArray<FolderFile>): boolean =>
	files.every((file) => {
		const path = join(dir, file.name);
		return existsSync(path) && statSync(path).size === file.bytes.length;
	});

const cacheFailed = (dir: string): ShortsError =>
	fail(
		"failed",
		`The caption fonts couldn't be written to ${dir}.`,
		"Check that the cache folder can be written (SHORTS_CACHE_DIR), and that the disk isn't full.",
	);

/** Moves the finished temporary folder into place, or keeps a whole one another render made. */
const settle = (temp: string, dir: string, files: ReadonlyArray<FolderFile>): void => {
	if (existsSync(dir)) {
		if (isWhole(dir, files)) return;
		rmSync(dir, { recursive: true, force: true });
	}
	try {
		renameSync(temp, dir);
	} catch (error) {
		// Another render won the race: its folder holds the same bytes, since the name is their hash.
		if (!isWhole(dir, files)) throw error;
	}
};

/** The folder holding the caption family's files for libass, made once per set of files. */
export const assFontsFolder = (
	cache: string,
	fonts: TextFonts,
): Effect.Effect<string, ShortsError> => {
	const files = captionFiles(fonts);
	const root = join(cache, "fonts");
	const dir = join(root, hashOf(files.map((file) => file.name)).slice(0, 16));
	if (isWhole(dir, files)) return Effect.succeed(dir);
	return Effect.scoped(
		Effect.gen(function* () {
			const temp = yield* Effect.acquireRelease(
				Effect.try({
					try: () => {
						mkdirSync(root, { recursive: true });
						return mkdtempSync(join(root, ".making-"));
					},
					catch: () => cacheFailed(root),
				}),
				// Gone already once it's renamed into place; otherwise nothing half-made stays.
				(made) => Effect.sync(() => rmSync(made, { recursive: true, force: true })),
			);
			yield* Effect.try({
				try: () => {
					for (const file of files) writeFileSync(join(temp, file.name), file.bytes);
					settle(temp, dir, files);
				},
				catch: () => cacheFailed(dir),
			});
			return dir;
		}),
	);
};

/**
 * A path as a value inside an ffmpeg filter graph: escaped once for the filter's option (`\`, `'`
 * and `:`, as in a Windows drive letter) and once more for the graph (`\`, `'`, `[`, `]`, `,`, `;`).
 */
export const filterPath = (path: string): string =>
	path.replace(/[\\':]/g, "\\$&").replace(/[\\'[\],;]/g, "\\$&");

/** The face libass picked for `family`, from ffmpeg's verbose log: a path means a system font. */
const pickedFace = (stderr: string, family: string): string | undefined =>
	stderr
		// ffmpeg on Windows ends its log lines with \r\n.
		.split(/\r?\n/)
		.map((line) => /fontselect: \((.+?), \d+, \d+\) -> (.+)$/.exec(line))
		.find((match) => match?.[1] === family)?.[2];

/**
 * `doctor`'s row for ASS captions: libass burns one caption from the look's font folder, and its
 * log must name that file, not a system font of the same name. A failure when ASS draws the
 * captions, a warning otherwise.
 */
export const assFontsCheck = (
	ctx: ProviderContext,
	text: TextRenderer,
	shipped: ShippedFonts["Service"],
): Effect.Effect<Check> => {
	const row = (ok: boolean, detail: string, fix?: string): Check =>
		ok
			? { name: "ass fonts", status: "ok", detail }
			: {
					name: "ass fonts",
					status: text === "ass" ? "fail" : "warn",
					detail,
					...(fix === undefined ? {} : { fix }),
					...(text === "ass" ? { code: "missing-tool" as const } : {}),
				};
	const look = resolveLook(ctx.brand.look);
	return Effect.scoped(
		Effect.gen(function* () {
			const fonts = yield* loadTextFonts(ctx, look).pipe(
				Effect.provideService(ShippedFonts, shipped),
			);
			const dir = yield* assFontsFolder(ctx.paths.cache, fonts);
			const work = yield* Effect.acquireRelease(
				Effect.sync(() => mkdtempSync(join(tmpdir(), "shorts-ass-check-"))),
				(made) => Effect.sync(() => rmSync(made, { recursive: true, force: true })),
			);
			const style: CaptionStyle = {
				...DEFAULT_CAPTION_STYLE,
				font: look.fonts.captions,
				fontSize: look.textSize,
				colours: { text: look.colours.text, accent: look.colours.accent },
			};
			const word = { text: "Aa", start: 0, end: 0.1 };
			const ass = toAss(
				[{ start: 0, end: 0.1, text: "Aa", words: [word] }],
				style,
				undefined,
				fonts.assFamily,
			);
			yield* fileStep(
				() => writeFileSync(join(work, "check.ass"), ass),
				`Check that ${work} can be written, then run doctor again.`,
			);
			const result = yield* Effect.tryPromise({
				try: (signal) =>
					ctx.run(
						"ffmpeg",
						[
							"-hide_banner",
							"-loglevel",
							"verbose",
							"-f",
							"lavfi",
							"-i",
							"color=c=black:s=1080x1920:d=0.1",
							"-vf",
							`subtitles=filename=check.ass:fontsdir=${filterPath(dir)}`,
							"-frames:v",
							"1",
							"-f",
							"null",
							"-",
						],
						{ signal, cwd: work },
					),
				catch: () =>
					fail(
						"missing-tool",
						"ffmpeg didn't start.",
						"The ffmpeg check says why and how to get one.",
					),
			});
			const picked = pickedFace(result.stderr, fonts.assFamily);
			if (result.code !== 0 || picked === undefined) {
				// Without libass, ffmpeg has no subtitles filter at all; anything else is in its own words.
				const noLibass = result.stderr.includes("No such filter: 'subtitles'");
				return row(
					false,
					noLibass
						? "libass drew no caption: this ffmpeg has no libass."
						: `libass drew no caption (ffmpeg exited ${result.code}): ${result.stderr.trim().split("\n").at(-1) ?? ""}`,
					noLibass
						? text === "ass"
							? noLibassFix(ctx.host)
							: noLibassTakumiFix(ctx.host)
						: "Check that the look's caption font is a font file libass can read (font list).",
				);
			}
			return /[/\\]/.test(picked)
				? row(
						false,
						`libass drew ${fonts.assFamily} from a system font (${picked}), not the brand's file.`,
						"Report it with the font file: libass didn't read it from its folder.",
					)
				: row(true, `libass draws ${fonts.assFamily} from ${dir}`);
		}),
	).pipe(Effect.catch((error) => Effect.succeed(row(false, error.message, error.fix))));
};
