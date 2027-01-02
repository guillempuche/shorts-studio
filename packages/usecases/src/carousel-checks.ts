// What a carousel's slides come to at one platform's size, before anything is written: the
// problems that stop a render (text over its limits or its box, a photo gone or changed), the
// warnings that don't (a cut word, text under the app's own buttons, an enlarged photo, a beat
// that shows another picture since), and the hashes a render records. `carousel check` reports
// this, and `carousel render` refuses on the same problems.

import { existsSync } from "node:fs";
import { join } from "node:path";
import {
	carouselProblems,
	carouselStatusOf,
	safeAreaProblems,
	slideName,
	slideSize,
	upscaleOf,
} from "@shorts-studio/domain/carousel";
import { type Layout, layoutShapeProblems } from "@shorts-studio/domain/layouts";
import { CENTRE } from "@shorts-studio/domain/render/numbers";
import { textOrderOf } from "@shorts-studio/domain/text-direction";
import type { Problem } from "@shorts-studio/kernel";
import { agentStep, fail, fileHash, hashOf, type ShortsError } from "@shorts-studio/kernel";
import type {
	Aspect,
	Carousel,
	CarouselFreshness,
	CarouselPlatform,
	CarouselStatus,
	Context,
	Post,
	Slide,
} from "@shorts-studio/manifest";
import { postDir, type ResolvedLook, resolveLook } from "@shorts-studio/manifest";
import { Effect } from "effect";
import { draftsOfSlides } from "./carousel-slides.ts";
import { loadTextFonts } from "./fonts.ts";
import { loadLayouts } from "./layouts.ts";
import { LayoutDrawer, type PictureJob, type TextFonts } from "./render/ports.ts";
import { adviseOnce, boxFitProblems, type FitProblem, wideWordsLook } from "./render/wide-words.ts";

/** A slide's own inputs: what it says, how it's laid out, which picture and where it's cropped. */
const ownInputsOf = (slide: Slide) => ({
	role: slide.role,
	title: slide.title,
	body: slide.body,
	layout: slide.layout,
	photo: slide.photo?.hash,
	focus: slide.focus ?? CENTRE,
});

/** The carousel's own inputs at `size`: what a render's `inputHash` records. */
export const carouselInputHash = (
	slides: ReadonlyArray<Slide>,
	size: { readonly width: number; readonly height: number },
): string =>
	// Only the size: a render record passed as `size` mustn't bring its other fields in.
	hashOf({ slides: slides.map(ownInputsOf), size: { width: size.width, height: size.height } });

/** Whether `platform`'s render is of the slides as they are, from post.json alone. */
export const renderMatches = (carousel: Carousel, platform: CarouselPlatform): boolean => {
	const render = carousel[platform]?.render;
	return render !== undefined && render.inputHash === carouselInputHash(carousel.slides, render);
};

/**
 * Where `platform`'s slides are, from post.json alone: what the user approved stands even where
 * the rendered files aren't, such as on another machine.
 */
export const recordedStatusOf = (carousel: Carousel, platform: CarouselPlatform): CarouselStatus =>
	carouselStatusOf(carousel, platform, renderMatches(carousel, platform));

/** A slide's text, as the drawer takes it. */
export const textOf = (slide: Slide): PictureJob["text"] => ({
	title: slide.title,
	...(slide.body === undefined ? {} : { body: slide.body }),
});

/**
 * How the slides' text is drawn: the drawer, the look, the layouts they use, the font files, and
 * whether a word had to be made to fit. Fails when that can't be measured.
 */
const lookHashOf = (
	slides: ReadonlyArray<Slide>,
	look: ResolvedLook,
	layouts: ReadonlyMap<string, Layout>,
	fonts: TextFonts,
) =>
	Effect.gen(function* () {
		const drawer = yield* LayoutDrawer;
		const jobs = [...layouts.values()].map((layout): PictureJob => {
			const using = slides.filter((slide) => slide.layout === layout.name);
			return {
				layout,
				look,
				fonts,
				// Any platform's size does: all are equally wide, and a word's fit depends only on width.
				size: slideSize("tiktok", undefined),
				text: {
					title: using.map((slide) => slide.title).join(" "),
					body: using.map((slide) => slide.body ?? "").join(" "),
				},
			};
		});
		return hashOf({
			drawer: drawer.version,
			look,
			layouts: [...layouts.values()],
			fonts: fonts.hash,
			...textOrderOf(slides.flatMap((slide) => [slide.title, slide.body ?? ""])),
			...(yield* wideWordsLook(jobs)),
		});
	});

/** The slide layouts the carousel uses, by name, from the shipped ones and the fork's. */
const usedLayouts = (ctx: Context, carousel: Carousel) =>
	Effect.map(loadLayouts(ctx), (set) => {
		const used = new Set(carousel.slides.map((slide) => slide.layout));
		return new Map(
			set.layouts
				.filter((known) => known.layout.kind === "slide" && used.has(known.layout.name))
				.map((known) => [known.layout.name, known.layout] as const),
		);
	});

/**
 * The look slides would be drawn in now, as a render records it; `unavailable` when it can't be
 * worked out (a font with no file), so `post show` still answers.
 */
export const carouselLook = (ctx: Context, carousel: Carousel) =>
	Effect.gen(function* () {
		const look = resolveLook(ctx.brand.look);
		const layouts = yield* usedLayouts(ctx, carousel);
		return yield* lookHashOf(carousel.slides, look, layouts, yield* loadTextFonts(ctx, look));
	}).pipe(Effect.orElseSucceed(() => "unavailable"));

/** Each rendered platform's freshness. A look that can't be worked out never counts as changed. */
export const carouselFreshness = (ctx: Context, post: Post) =>
	Effect.gen(function* () {
		const carousel = post.carousel;
		if (carousel === undefined) return {};
		const look = yield* carouselLook(ctx, carousel);
		const dir = postDir(ctx, post.slug);
		const entries = carousel.platforms.flatMap((platform) => {
			const render = carousel[platform]?.render;
			if (render === undefined) return [];
			const freshness: CarouselFreshness = {
				matches:
					render.inputHash === carouselInputHash(carousel.slides, render) &&
					render.slides.every((slide) => existsSync(join(dir, slide.file))),
				lookChanged: look !== "unavailable" && look !== render.look,
			};
			return [[platform, freshness] as const];
		});
		return Object.fromEntries(entries) as Partial<Record<CarouselPlatform, CarouselFreshness>>;
	});

/** Everything a check finds, and what a render draws with. */
export interface CarouselPlan {
	readonly platform: CarouselPlatform;
	readonly aspect: Aspect | undefined;
	readonly size: { readonly width: number; readonly height: number };
	readonly slides: ReadonlyArray<Slide>;
	readonly look: ResolvedLook;
	readonly fonts: TextFonts;
	readonly layouts: ReadonlyMap<string, Layout>;
	/** What stops a render. */
	readonly problems: ReadonlyArray<Problem>;
	/** What a render goes ahead with, and the agent may want to know. */
	readonly warnings: ReadonlyArray<Problem>;
	/** The warnings about a word that had to be cut, which a shorter title or body fixes. */
	readonly cutWords: ReadonlyArray<Problem>;
	/** A wide word is among the problems, on a slide earlier versions drew. */
	readonly outgrown: boolean;
	readonly inputHash: string;
	readonly lookHash: string;
}

/** The post's carousel, or `not-found` naming `carousel set`. */
export const carouselOf = (post: Post): Effect.Effect<Carousel, ShortsError> =>
	post.carousel === undefined
		? Effect.fail(
				fail(
					"not-found",
					`${post.slug} has no carousel yet.`,
					`Write its slides first: carousel set --post ${post.slug} --slides <slides>`,
					[agentStep("carousel_set", { post: post.slug, slides: "<slides>" })],
				),
			)
		: Effect.succeed(post.carousel);

/** The post's carousel when it's for `platform`, or a usage error naming the platforms it's for. */
export const carouselFor = (
	post: Post,
	platform: CarouselPlatform,
): Effect.Effect<Carousel, ShortsError> =>
	Effect.flatMap(carouselOf(post), (carousel) =>
		carousel.platforms.includes(platform)
			? Effect.succeed(carousel)
			: Effect.fail(
					fail(
						"usage",
						`${post.slug}'s carousel isn't for ${platform}: it's for ${carousel.platforms.join(" and ")}.`,
						`Add it with: carousel set --post ${post.slug} --from <slides.json> --platforms ${[...carousel.platforms, platform].join(",")}`,
						[
							agentStep("carousel_set", {
								post: post.slug,
								slides: "<slides>",
								platforms: [...carousel.platforms, platform].join(","),
							}),
						],
					),
				),
	);

/** Each slide's photo that's gone or no longer the file the slide was set with. */
const photoProblems = (ctx: Context, post: Post, slides: ReadonlyArray<Slide>) =>
	Effect.gen(function* () {
		const problems: Array<Problem> = [];
		for (const [i, slide] of slides.entries()) {
			if (slide.photo === undefined) continue;
			const file = join(postDir(ctx, post.slug), slide.photo.file);
			const where = `${slideName(i)}, image`;
			const fix = `set its image again with slide set --post ${post.slug} --slide ${i + 1} --image <image>`;
			if (!existsSync(file)) {
				problems.push({ where, what: `${slide.photo.file} is missing; ${fix}` });
			} else if ((yield* fileHash(file)) !== slide.photo.hash) {
				problems.push({ where, what: `${slide.photo.file} changed since it was set; ${fix}` });
			}
		}
		return problems;
	});

/**
 * How each slide's text fits its layout's boxes at `size`: what stops a render (too many lines, or
 * a layout that can't be drawn), and what doesn't (a word that had to be cut).
 */
const checkFit = (
	slides: ReadonlyArray<Slide>,
	layouts: ReadonlyMap<string, Layout>,
	look: ResolvedLook,
	fonts: TextFonts,
	size: CarouselPlan["size"],
) =>
	Effect.gen(function* () {
		const drawer = yield* LayoutDrawer;
		const problems: Array<FitProblem> = [];
		const cutWords: Array<FitProblem> = [];
		let outgrown = false;
		for (const [i, slide] of slides.entries()) {
			const layout = layouts.get(slide.layout);
			// An unknown layout is already a problem of the slide's own.
			if (layout === undefined) continue;
			const shape = layoutShapeProblems(layout, look.textSize, size);
			if (shape.length > 0) {
				problems.push(...shape.map((what) => ({ where: `${slideName(i)}, ${layout.name}`, what })));
				continue;
			}
			const fits = yield* drawer.measure({
				layout,
				look,
				fonts,
				text: textOf(slide),
				size,
			});
			for (const fit of fits) {
				const where = `${slideName(i)}, ${fit.role}`;
				const found = boxFitProblems(fit, where, `its box in ${layout.name}`);
				problems.push(...found.problems);
				cutWords.push(...found.cutWords);
				outgrown ||= found.outgrown;
			}
		}
		return { problems: adviseOnce(problems), cutWords: adviseOnce(cutWords), outgrown };
	});

/** Text that can reach under the app's own buttons, once per layout, naming the slides using it. */
const safeAreaWarnings = (
	plan: Pick<CarouselPlan, "platform" | "size" | "slides" | "layouts" | "look">,
) =>
	[...plan.layouts.values()].flatMap((layout) => {
		const using = plan.slides.flatMap((slide, i) => (slide.layout === layout.name ? [i + 1] : []));
		return safeAreaProblems(layout, plan.platform, plan.size, plan.look.textSize).map(
			(warning) => ({
				...warning,
				where: `${warning.where} (${using.length === 1 ? "slide" : "slides"} ${using.join(", ")})`,
			}),
		);
	});

/** Warnings about each slide's picture: enlarged, older than its beat's, or someone else's video. */
const photoWarnings = (post: Post, slides: ReadonlyArray<Slide>, size: CarouselPlan["size"]) =>
	slides.flatMap((slide, i): ReadonlyArray<Problem> => {
		const photo = slide.photo;
		if (photo === undefined) return [];
		const where = `${slideName(i)}, image`;
		const warnings: Array<Problem> = [];
		const upscale = upscaleOf(photo, size);
		if (upscale > 0) {
			warnings.push({
				where,
				what: `is ${photo.width}×${photo.height}, so it's enlarged to fill ${size.width}×${size.height} and looks softer`,
				amount: Math.round(upscale * 100),
				unit: "%",
			});
		}
		const beat = post.beats?.items.find((b) => b.index === photo.beat);
		// What the beat shows now: its clip when it has one, as the draft does.
		const current = beat?.clip?.hash ?? beat?.image?.hash;
		if ((photo.source === "beat" || photo.source === "clip") && current !== photo.sourceHash) {
			warnings.push({
				where,
				what: `beat ${photo.beat} shows another picture since this slide was set; set the slide's image again to use it`,
			});
		}
		if (photo.origin === "others") {
			warnings.push({
				where,
				what: "is a frame of someone else's video: publishing it is the user's responsibility",
			});
		}
		return warnings;
	});

/**
 * Everything `platform`'s slides come to at its size: problems, warnings, what they'd be drawn
 * with, and the hashes a render records. Fails only when the slides can't be drawn at all (a
 * font with no file, Takumi missing).
 */
export const planCarousel = Effect.fn("carousel.plan")(function* (
	ctx: Context,
	post: Post,
	platform: CarouselPlatform,
	aspect: Aspect | undefined,
) {
	const carousel = yield* carouselFor(post, platform);
	const size = slideSize(platform, aspect);
	const look = resolveLook(ctx.brand.look);
	const fonts = yield* loadTextFonts(ctx, look);
	const layouts = yield* usedLayouts(ctx, carousel);
	const { slides } = carousel;
	const photoOf = (name: string) => layouts.get(name)?.photo;
	const base = { platform, aspect, size, slides, look, fonts, layouts };
	const fit = yield* checkFit(slides, layouts, look, fonts, size);
	const plan: CarouselPlan = {
		...base,
		problems: [
			...carouselProblems(draftsOfSlides(slides), photoOf),
			...(yield* photoProblems(ctx, post, slides)),
			...fit.problems,
		],
		warnings: [...fit.cutWords, ...safeAreaWarnings(base), ...photoWarnings(post, slides, size)],
		cutWords: fit.cutWords,
		outgrown: fit.outgrown,
		inputHash: carouselInputHash(slides, size),
		// Must equal what `carouselLook` gives, or every render would look out of date.
		lookHash: yield* lookHashOf(slides, look, layouts, fonts),
	};
	return plan;
});

/** The aspect `platform` is drawn at: Instagram needs one, TikTok takes none. */
export const aspectFor = (
	platform: CarouselPlatform,
	aspect: Aspect | undefined,
	command: string,
): Effect.Effect<Aspect | undefined, ShortsError> => {
	if (platform === "instagram" && aspect === undefined) {
		return Effect.fail(
			fail(
				"usage",
				`${command} --platform instagram needs a shape: Instagram carousels are 4:5 or 3:4.`,
				"Add --aspect 4:5 (1080×1350) or --aspect 3:4 (1080×1440).",
			),
		);
	}
	if (platform === "tiktok" && aspect !== undefined) {
		return Effect.fail(
			fail("usage", "TikTok carousels have one shape, 9:16 (1080×1920).", "Leave out --aspect."),
		);
	}
	return Effect.succeed(aspect);
};
