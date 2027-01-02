// `carousel set`, `slide set`, `carousel check` and `carousel remove`: the agent writes a post's
// carousel, changes one slide, checks every slide at a platform's size, or drops the carousel.
// Rendering and the user's review are in `carousel-render.ts` and `carousel-review.ts`.

import { carouselProblems, carouselStatusOf } from "@shorts-studio/domain/carousel";
import { CAROUSEL_LENGTH } from "@shorts-studio/domain/render/numbers";
import {
	agentStep,
	definedArgs,
	fail,
	failWithProblems,
	inputFile,
	Problem,
	problemLines,
	RELATIVE_PATH,
	readText,
	type ShortsError,
} from "@shorts-studio/kernel";
import {
	Aspect,
	type Carousel,
	CarouselPlatform,
	closedStruct,
	defineOperation,
	Focus,
	OutboxField,
	outboxWarningLines,
	p,
	readPost,
	refuseArchived,
	type Slide,
	SlideRole,
	syncOutbox,
	updatePost,
} from "@shorts-studio/manifest";
import { Effect, Schema } from "effect";
import { aspectFor, carouselFor, carouselOf, planCarousel } from "../carousel-checks.ts";
import {
	checkSlides,
	draftsOf,
	draftsOfSlides,
	refuseSlides,
	resolvePhotos,
	SLIDE_ITEM,
	SlideInput,
	slideLayouts,
	slideOf,
} from "../carousel-slides.ts";
import { cutWordSteps, slideFixSteps } from "../carousel-steps.ts";
import { outgrownNote } from "../render/wide-words.ts";
import { type ResolvedPhoto, SlideImage } from "../slide-photos.ts";
import { NextFields, nextFields, nextOf } from "./post.ts";

const SlideInputs = Schema.Array(SlideInput);

const FORMS = `Pass the slides inline with --slides '[${SLIDE_ITEM}, …]', or a JSON file of the same list with --from <slides.json>.`;

const decodeSlides = Schema.decodeUnknownEffect(Schema.fromJsonString(SlideInputs), {
	errors: "all",
});

/** The slides in a JSON file, as `--slides` takes them. */
const readSlides = Effect.fn("readSlides")(function* (path: string) {
	const file = yield* inputFile(path, "Write the slides to a JSON file first, or pass --slides.");
	const text = yield* readText(file, "Write the slides to a JSON file first.");
	return yield* decodeSlides(text).pipe(
		Effect.mapError((error) =>
			fail("usage", `${file} isn't a list of slides:\n${error.message}`, `Use [${SLIDE_ITEM}, …].`),
		),
	);
});

/** The slides from exactly one of `--slides` and `--from`. */
const slidesOf = ({
	slides,
	from,
}: {
	readonly slides: ReadonlyArray<SlideInput> | undefined;
	readonly from: string | undefined;
}): Effect.Effect<ReadonlyArray<SlideInput>, ShortsError> => {
	if (slides !== undefined && from !== undefined) {
		return Effect.fail(fail("usage", "--slides and --from each give the slides; pass one.", FORMS));
	}
	if (slides !== undefined) return Effect.succeed(slides);
	if (from !== undefined) return readSlides(from);
	return Effect.fail(fail("usage", "No slides given.", FORMS));
};

const ALL_PLATFORMS: ReadonlyArray<CarouselPlatform> = CarouselPlatform.literals;
const isPlatform = Schema.is(CarouselPlatform);

/** `"tiktok,instagram"` → the platforms, each once; undefined keeps the carousel's own. */
const platformsOf = (
	value: string | undefined,
): Effect.Effect<ReadonlyArray<CarouselPlatform> | undefined, ShortsError> => {
	if (value === undefined) return Effect.succeed(undefined);
	const names = [...new Set(value.split(",").map((name) => name.trim().toLowerCase()))].filter(
		Boolean,
	);
	const unknown = names.filter((name) => !isPlatform(name));
	return names.length === 0 || unknown.length > 0
		? Effect.fail(
				fail(
					"usage",
					`"${value}" isn't a list of carousel platforms.`,
					`Use ${ALL_PLATFORMS.join(", ")}, comma-separated.`,
				),
			)
		: Effect.succeed(names.filter(isPlatform));
};

/**
 * The carousel with new slides, for `platforms` (or the ones it had, or both). A platform it's no
 * longer for loses its render and review; the others keep theirs, which the new slides undo.
 */
const withSlides = (
	carousel: Carousel | undefined,
	slides: ReadonlyArray<Slide>,
	platforms: ReadonlyArray<CarouselPlatform> | undefined,
): Carousel => {
	const kept = platforms ?? carousel?.platforms ?? ALL_PLATFORMS;
	const keptRecords = Object.fromEntries(
		kept.flatMap((platform) => {
			const record = carousel?.[platform];
			return record === undefined ? [] : [[platform, record]];
		}),
	);
	return { platforms: kept, slides, ...keptRecords };
};

export const carouselSet = defineOperation({
	name: "carousel_set",
	description: `Write a post's carousel: ${CAROUSEL_LENGTH.minimum}–${CAROUSEL_LENGTH.maximum} slides people swipe through, each a one-line title and an optional body over one of the post's own pictures. The first slide's role is hook and the last's cta. Pass them inline as slides, a list of ${SLIDE_ITEM}, or from a JSON file of the same list (from). An image is exactly one of a beat (its image, or its clip's frame; at picks the clip's moment), an attempt from post history, or a file of your own; the slide keeps its own upright copy. With files, ask the user once whether AI made any, and give each its ai; leave it out rather than guess. Every slide that breaks a rule is named, and nothing is saved until all pass. Replaces the slides, so each platform renders and is reviewed again.`,
	params: {
		post: p.string("Post slug"),
		slides: p.optional(p.json(SlideInputs, `A list of the slides, in order: [${SLIDE_ITEM}, …]`)),
		from: p.optional(p.string(`JSON file holding the slides, like --slides; ${RELATIVE_PATH}`)),
		platforms: p.optional(
			p.string(
				"Platforms it's for, comma-separated: instagram, tiktok (default: as before, or both)",
			),
		),
	},
	output: Schema.Struct({
		slides: Schema.Int,
		platforms: Schema.Array(CarouselPlatform),
		...OutboxField,
		...NextFields,
	}),
	surface: "cli-and-mcp",
	spends: false,
	perPost: ["slides", "from"],
	hints: { readonly: false, destructive: false, idempotent: true, openWorld: false },
	needsFullSlug: (_, post) => (post.carousel === undefined ? undefined : "it already has slides"),
	run: Effect.fn("carousel_set")(function* (input, ctx) {
		const inputs = yield* slidesOf(input);
		const platforms = yield* platformsOf(input.platforms);
		const before = yield* readPost(ctx, input.post);
		yield* refuseArchived(before, "carousel set");
		const photoOf = yield* slideLayouts(ctx);
		const fix = "Fix each slide named, then set the slides again.";
		yield* checkSlides(draftsOf(inputs), photoOf, fix);
		const photos = yield* resolvePhotos(
			ctx,
			before,
			inputs.map((slide, index) => ({ index, image: slide.image })),
		);
		const slides = inputs.map((slide, i) => slideOf(slide, photos.get(i)));
		const post = yield* updatePost(ctx, input.post, "carousel set", (current) =>
			refuseArchived(current, "carousel set").pipe(
				Effect.as({ ...current, carousel: withSlides(current.carousel, slides, platforms) }),
			),
		);
		return {
			slides: slides.length,
			platforms: post.carousel?.platforms ?? [],
			// New slides undo an approval, so approved slides may leave ready/.
			...(yield* syncOutbox(ctx, post.slug, "carousel set")),
			...(yield* nextOf(ctx, post)),
		};
	}),
	render: (o) =>
		[
			`Set ${o.slides} slides for ${o.platforms.join(" and ")}.`,
			...outboxWarningLines(o.outboxWarning),
			`Next: ${o.next}`,
		].join("\n"),
});

/** `slide set`'s changes to one slide, from its flags. */
interface SlideChange {
	readonly title: string | undefined;
	readonly body: string | undefined;
	readonly role: SlideRole | undefined;
	readonly layout: string | undefined;
	readonly focus: Focus | undefined;
	readonly image: SlideImage | undefined;
}

/** Whether any of the slide's own fields is given: the post and slide number always are. */
const changesSomething = (change: SlideChange): boolean =>
	[change.title, change.body, change.role, change.layout, change.focus, change.image].some(
		(value) => value !== undefined,
	);

/**
 * `slide` with `change` applied. A new picture takes its own crop (a clip's focus, or centred)
 * unless a focus comes with it; a layout with no photo (`showsPhoto` false) drops the picture; an
 * empty body removes it.
 */
const changedSlide = (
	slide: Slide,
	change: SlideChange,
	newPicture: ResolvedPhoto | undefined,
	showsPhoto: boolean,
): Slide => {
	const { photo: _photo, focus: _focus, body: _body, ...rest } = slide;
	const body = change.body === undefined ? slide.body : change.body.trim();
	const keepsPicture = showsPhoto || newPicture !== undefined;
	const focus = keepsPicture
		? (change.focus ?? (newPicture === undefined ? slide.focus : newPicture.focus))
		: undefined;
	const picture = !keepsPicture
		? undefined
		: newPicture === undefined
			? slide.photo
			: newPicture.photo;

	return {
		...rest,
		...(change.role === undefined ? {} : { role: change.role }),
		...(change.title === undefined ? {} : { title: change.title.trim() }),
		...(change.layout === undefined ? {} : { layout: change.layout }),
		...(body === undefined || body === "" ? {} : { body }),
		...(picture === undefined ? {} : { photo: picture }),
		...(focus === undefined ? {} : { focus }),
	};
};

/** Slide `number` (from 1) of the carousel, or a usage error naming how many there are. */
const slideAt = (carousel: Carousel, number: number): Effect.Effect<Slide, ShortsError> => {
	const slide = carousel.slides[number - 1];
	return slide === undefined || number < 1
		? Effect.fail(
				fail(
					"usage",
					`There's no slide ${number}: the carousel has ${carousel.slides.length}, numbered from 1.`,
					"Pick one of them, or write the slides again with carousel set.",
				),
			)
		: Effect.succeed(slide);
};

export const slideSet = defineOperation({
	name: "slide_set",
	description:
		"Change one slide of a post's carousel: its title, body (empty removes it), role, layout, image or crop focus. The whole carousel is checked again under the same rules as carousel set, and nothing is saved unless it passes. With a file, ask the user whether AI made it and give ai; leave it out rather than guess. Slides are numbered from 1.",
	params: {
		post: p.string("Post slug"),
		slide: p.int("The slide, numbered from 1"),
		title: p.optional(p.string("One line: at most 8 words and 60 characters")),
		body: p.optional(p.string('At most 25 words and 180 characters; "" removes it')),
		role: p.optional(p.literals(SlideRole.literals, "hook, point, proof or cta")),
		layout: p.optional(p.string("A slide layout from layout list")),
		focus: p.optional(
			p.json(
				closedStruct(Focus.fields, "A focus"),
				'Where the crop sits, e.g. {"x": 0.5, "y": 0.3}: 0 at the left or top, 1 at the right or bottom',
			),
		),
		image: p.optional(
			p.json(
				SlideImage,
				'Its picture: {"beat": 3}, {"beat": 3, "at": 12.4}, {"attempt": "<id>"} or {"file": "<path>", "ai": false}',
			),
		),
	},
	output: Schema.Struct({ slide: Schema.Int, ...OutboxField, ...NextFields }),
	surface: "cli-and-mcp",
	spends: false,
	perPost: ["slide", "title", "body", "role", "layout", "focus", "image"],
	hints: { readonly: false, destructive: false, idempotent: true, openWorld: false },
	run: Effect.fn("slide_set")(function* (input, ctx) {
		if (!changesSomething(input)) {
			return yield* fail(
				"usage",
				`Nothing to change on slide ${input.slide}.`,
				"Pass --title, --body, --role, --layout, --focus or --image.",
			);
		}
		const before = yield* readPost(ctx, input.post);
		yield* refuseArchived(before, "slide set");
		yield* slideAt(yield* carouselOf(before), input.slide);
		const photoOf = yield* slideLayouts(ctx);
		const index = input.slide - 1;
		const photos = yield* resolvePhotos(ctx, before, [{ index, image: input.image }]);
		const post = yield* updatePost(ctx, input.post, "slide set", (current) =>
			Effect.gen(function* () {
				yield* refuseArchived(current, "slide set");
				// Checked again here: another slide set may have changed the carousel meanwhile.
				const carousel = yield* carouselOf(current);
				const slide = yield* slideAt(carousel, input.slide);
				const showsPhoto = photoOf(input.layout ?? slide.layout) !== "none";
				const slides = carousel.slides.map((s, i) =>
					i === index ? changedSlide(slide, input, photos.get(index), showsPhoto) : s,
				);
				const problems = carouselProblems(draftsOfSlides(slides), photoOf);
				if (problems.length > 0) {
					return yield* refuseSlides(problems, `Fix slide ${input.slide}, then set it again.`);
				}
				return { ...current, carousel: { ...carousel, slides } };
			}),
		);
		return {
			slide: input.slide,
			...(yield* syncOutbox(ctx, post.slug, "slide set")),
			...(yield* nextOf(ctx, post)),
		};
	}),
	render: (o) =>
		[`Changed slide ${o.slide}.`, ...outboxWarningLines(o.outboxWarning), `Next: ${o.next}`].join(
			"\n",
		),
});

export const carouselCheck = defineOperation({
	name: "carousel_check",
	description:
		"Check a post's carousel at one platform's size before rendering: the slide rules, every image still there, and every title and body measured in its layout's boxes. Fails, listing every problem, when anything would stop carousel render. Warnings (a word too wide for its box that had to be cut, text that can reach under the app's own buttons, an enlarged photo, a beat that shows another picture since) don't fail: where text goes is the brand's choice. Instagram needs aspect 4:5 or 3:4.",
	params: {
		post: p.string("Post slug"),
		platform: p.literals(CarouselPlatform.literals, "instagram or tiktok"),
		aspect: p.optional(
			p.literals(Aspect.literals, "Instagram's shape: 4:5 (1080×1350) or 3:4 (1080×1440)"),
		),
	},
	output: Schema.Struct({
		platform: CarouselPlatform,
		size: Schema.String,
		warnings: Schema.Array(Problem),
		...NextFields,
	}),
	surface: "cli-and-mcp",
	spends: false,
	hints: { readonly: true, destructive: false, idempotent: true, openWorld: false },
	run: Effect.fn("carousel_check")(function* (input, ctx) {
		const aspect = yield* aspectFor(input.platform, input.aspect, "carousel check");
		const post = yield* readPost(ctx, input.post);
		const plan = yield* planCarousel(ctx, post, input.platform, aspect);
		if (plan.problems.length > 0) {
			return yield* failWithProblems(
				`${post.slug}'s ${input.platform} slides can't be rendered yet:\n${problemLines(plan.problems)}${outgrownNote(plan.outgrown, "slide")}`,
				`Fix each one (slide set --post ${post.slug} --slide <n> …), then check again.`,
				plan.problems,
				[
					...slideFixSteps(post.slug, plan.problems),
					agentStep("carousel_check", definedArgs({ ...input, aspect })),
				],
			);
		}
		const carousel = yield* carouselOf(post);
		const matches = carousel[input.platform]?.render?.inputHash === plan.inputHash;
		const status = carouselStatusOf(carousel, input.platform, matches);
		const next = yield* nextOf(ctx, post);
		return {
			platform: input.platform,
			size: `${plan.size.width}×${plan.size.height}`,
			warnings: plan.warnings,
			...nextFields([...cutWordSteps(post.slug, plan.cutWords, status), ...next.nextSteps]),
		};
	}),
	render: (o) =>
		[
			`The ${o.platform} slides fit at ${o.size}.`,
			...(o.warnings.length === 0 ? [] : ["Warnings:", problemLines(o.warnings)]),
			`Next: ${o.next}`,
		].join("\n"),
});

export const carouselRemove = defineOperation({
	name: "carousel_remove",
	description:
		"Drop a post's carousel, or only one platform's (its render and review). The rendered files in carousel/ stay.",
	params: {
		post: p.string("Post slug"),
		platform: p.optional(p.literals(CarouselPlatform.literals, "Only this platform's")),
	},
	output: Schema.Struct({ removed: Schema.String, ...OutboxField, ...NextFields }),
	surface: "cli-and-mcp",
	spends: false,
	hints: { readonly: false, destructive: true, idempotent: true, openWorld: false },
	run: Effect.fn("carousel_remove")(function* (input, ctx) {
		const before = yield* readPost(ctx, input.post);
		yield* refuseArchived(before, "carousel remove");
		yield* input.platform === undefined ? carouselOf(before) : carouselFor(before, input.platform);
		const post = yield* updatePost(ctx, input.post, "carousel remove", (current) =>
			Effect.gen(function* () {
				yield* refuseArchived(current, "carousel remove");
				const { carousel: _dropped, ...rest } = current;
				const carousel = current.carousel;
				const platforms = (carousel?.platforms ?? []).filter(
					(platform) => platform !== input.platform,
				);
				// The last platform taken off takes the carousel with it.
				if (carousel === undefined || input.platform === undefined || platforms.length === 0) {
					return rest;
				}
				const { [input.platform]: _platform, ...others } = carousel;
				return { ...current, carousel: { ...others, platforms } };
			}),
		);
		return {
			removed: input.platform === undefined ? "carousel" : `${input.platform} carousel`,
			...(yield* syncOutbox(ctx, post.slug, "carousel remove")),
			...(yield* nextOf(ctx, post)),
		};
	}),
	render: (o) =>
		[`Removed the ${o.removed}.`, ...outboxWarningLines(o.outboxWarning), `Next: ${o.next}`].join(
			"\n",
		),
});
