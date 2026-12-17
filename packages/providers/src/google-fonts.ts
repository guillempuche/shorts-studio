// Font families from Google Fonts, for `font add --google`. Its css2 API answers a family's
// `@font-face` rules; for a user agent that isn't a browser, each rule points at one whole static
// .ttf on fonts.gstatic.com (developers.google.com/fonts/docs/css2). Free and keyless.

import { fail } from "@shorts-studio/domain/errors";
import { type DownloadedFont, FontDownloader } from "@shorts-studio/usecases/render/ports";
import { Effect, Layer } from "effect";
import { HttpClient, HttpClientError } from "effect/http";
import { addressChecks, explain, type NetworkService, ProviderEnv } from "./env.ts";
import { urlVariable } from "./node.ts";

const GOOGLE_FONTS: NetworkService = { id: "google-fonts", name: "Google Fonts" };
const CSS_URL = "https://fonts.googleapis.com";
// Google picks the format from the user agent: a browser's gets woff2 cut into subsets, any other
// one .ttf per face, which is what fonts/ keeps.
const USER_AGENT = "shorts-studio";
const TIMEOUT = "1 minute";
const PARALLEL_DOWNLOADS = 4;

/** One `@font-face` rule: a face and where its file is. */
interface Face {
	readonly weight: number;
	readonly italic: boolean;
	readonly url: string;
}

const FONT_FACE = /@font-face\s*\{([^}]*)\}/g;

const facesIn = (css: string): ReadonlyArray<Face> =>
	[...css.matchAll(FONT_FACE)].flatMap(([, rule = ""]) => {
		const weight = Number(/font-weight:\s*(\d+)/.exec(rule)?.[1]);
		const url = /src:\s*url\(\s*['"]?([^'")\s]+)/.exec(rule)?.[1];
		if (url === undefined || !Number.isInteger(weight)) return [];
		return [{ weight, italic: /font-style:\s*italic/.test(rule), url }];
	});

/** css2 wants spaces in a family as `+`, and its axis list (`:wght@400;700`) left as it is. */
const familyParam = (family: string): string => encodeURIComponent(family).replaceAll("%20", "+");

const isStatus = (error: unknown, status: number): boolean =>
	HttpClientError.isHttpClientError(error) &&
	error.reason._tag === "StatusCodeError" &&
	error.reason.response.status === status;

export const googleFontsLayer = Layer.effect(
	FontDownloader,
	Effect.gen(function* () {
		const env = yield* ProviderEnv;
		const http = (yield* HttpClient.HttpClient).pipe(HttpClient.filterStatusOk);
		const override = env.endpoints[GOOGLE_FONTS.id];
		const base = override ?? CSS_URL;

		// The CSS names its files by absolute URL. With an override, they go to the same address,
		// so tests and the sandbox never reach the internet.
		const fileUrl = (url: string): string => {
			if (override === undefined) return url;
			const parsed = URL.parse(url);
			return parsed === null ? url : `${override}${parsed.pathname}${parsed.search}`;
		};

		const unreachable = (error: unknown) =>
			explain(error).pipe(
				Effect.flatMap((message) =>
					Effect.fail(
						fail(
							"provider",
							`${GOOGLE_FONTS.name} failed: ${message}`,
							`Nothing was added. Check the network connection${override === undefined ? "" : ` and ${urlVariable(GOOGLE_FONTS.id)} (${override})`}, then run it again.`,
						),
					),
				),
			);

		const get = (url: string) =>
			http.get(url, { headers: { "user-agent": USER_AGENT } }).pipe(Effect.timeout(TIMEOUT));

		const css = (query: string) =>
			get(`${base}/css2?${query}`).pipe(
				Effect.flatMap((response) => response.text.pipe(Effect.timeout(TIMEOUT))),
			);

		const fileOf = (face: Face) =>
			get(fileUrl(face.url)).pipe(
				Effect.flatMap((response) => response.arrayBuffer.pipe(Effect.timeout(TIMEOUT))),
				Effect.map(
					(bytes): DownloadedFont => ({
						weight: face.weight,
						italic: face.italic,
						bytes: new Uint8Array(bytes),
					}),
				),
				Effect.catch(unreachable),
			);

		const download = Effect.fn("googleFonts.download")(function* (
			family: string,
			weights: ReadonlyArray<number>,
		) {
			const asked = [...new Set(weights)].sort((a, b) => a - b);
			const name = familyParam(family.trim());

			// Google answers 400 when the family, or every asked weight, is missing; with some of
			// them, it answers those it has.
			const upright = yield* css(`family=${name}:wght@${asked.join(";")}`).pipe(
				Effect.catch((error) =>
					isStatus(error, 400)
						? Effect.fail(
								fail(
									"not-found",
									`${GOOGLE_FONTS.name} has no family "${family}" in weights ${asked.join(", ")}.`,
									"Check the family's spelling and capitals, and its weights, on fonts.google.com, then run it again.",
								),
							)
						: unreachable(error),
				),
				Effect.map(facesIn),
			);
			if (upright.length === 0) {
				return yield* fail(
					"provider",
					`${GOOGLE_FONTS.name} answered "${family}" without a font file.`,
					"Nothing was added. Run it again in a few minutes.",
				);
			}
			const available = asked.filter((weight) => upright.some((face) => face.weight === weight));
			const missing = asked.filter((weight) => !available.includes(weight));
			if (missing.length > 0) {
				// Every asked weight or none: a family half-added would draw some text in another font.
				return yield* fail(
					"not-found",
					`${GOOGLE_FONTS.name} has "${family}" in weights ${available.join(", ")} only, not ${missing.join(", ")}.`,
					`Run it again with --weights ${available.join(",")}, or with weights fonts.google.com lists for it.`,
				);
			}

			// Italics are a bonus: a family without them, or without some, answers 400 or fewer.
			const italic = yield* css(
				`family=${name}:ital,wght@${asked.map((weight) => `1,${weight}`).join(";")}`,
			).pipe(
				Effect.map(facesIn),
				Effect.catch((error) => (isStatus(error, 400) ? Effect.succeed([]) : unreachable(error))),
			);

			// One file per face asked for, in case a rule repeats.
			const faces = new Map(
				[...upright, ...italic]
					.filter((face) => asked.includes(face.weight))
					.map((face) => [`${face.italic}-${face.weight}`, face]),
			);
			// forEach stops at the first failure, so a dropped file fails the whole call.
			return yield* Effect.forEach([...faces.values()], fileOf, {
				concurrency: PARALLEL_DOWNLOADS,
			});
		});

		return FontDownloader.of({
			provider: GOOGLE_FONTS.id,
			keys: [],
			checks: Effect.succeed(addressChecks(env, GOOGLE_FONTS.id)),
			download,
		});
	}),
);
