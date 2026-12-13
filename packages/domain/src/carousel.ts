// A carousel: 5–10 slides people swipe through, each a line or two of text over one of the post's
// own pictures. The agent writes and checks the slides; the user reviews each platform's slides
// in their terminal, like a draft, and an approval holds only for the pictures they looked at.
//
// Each slide owns an upright copy of its picture, made when the slide is set, so a later pick on
// the beat it came from never changes slides already reviewed. Slides are numbered from 1, as
// people count them on a phone; beats and words stay numbered from 0.

import { Schema } from "effect";
import { Decision, ViaFields } from "./decision.ts";
import { type Layout, reachInto, stackRows } from "./layouts.ts";
import { Origin } from "./origin.ts";
import type { Problem } from "./problems.ts";
import { CAROUSEL_LENGTH, Focus, SAFE_AREAS, SLIDE_SIZES, TEXT_LIMITS } from "./render/numbers.ts";

export const CarouselPlatform = Schema.Literals(["instagram", "tiktok"]);
export type CarouselPlatform = typeof CarouselPlatform.Type;

/** Instagram's two portrait shapes. TikTok has one, 9:16. */
export const Aspect = Schema.Literals(["4:5", "3:4"]);
export type Aspect = typeof Aspect.Type;

/** What a slide does in the story: it opens with the hook and ends on the call to action. */
export const SlideRole = Schema.Literals(["hook", "point", "proof", "cta"]);
export type SlideRole = typeof SlideRole.Type;

/** A slide's own upright copy of a picture, and where it came from. */
export const SlidePhoto = Schema.Struct({
	/** The copy, relative to the post folder: `images/slide-…`. */
	file: Schema.String,
	hash: Schema.String,
	width: Schema.Int,
	height: Schema.Int,
	/** A beat's image, an attempt from the post's history, a frame of a beat's clip, or a file. */
	source: Schema.Literals(["beat", "attempt", "clip", "file"]),
	/** The hash of what it was copied from, so a beat's later image is told apart. */
	sourceHash: Schema.String,
	beat: Schema.optionalKey(Schema.Int),
	attempt: Schema.optionalKey(Schema.String),
	/** The clip's frame, counted from the start of its working copy. */
	frame: Schema.optionalKey(Schema.Int),
	/** Whose footage a clip frame is: someone else's is the user's responsibility to publish. */
	origin: Schema.optionalKey(Origin),
});
export type SlidePhoto = typeof SlidePhoto.Type;

export const Slide = Schema.Struct({
	role: SlideRole,
	/** One line of text, at most `TEXT_LIMITS.title`. */
	title: Schema.String,
	body: Schema.optionalKey(Schema.String),
	/** A slide layout, as `layout list` names it. */
	layout: Schema.String,
	/** None for a layout with no photo (`text-only`). */
	photo: Schema.optionalKey(SlidePhoto),
	/** Where the crop sits on the photo; centred when unset. */
	focus: Schema.optionalKey(Focus),
});
export type Slide = typeof Slide.Type;

/** One platform's slides as drawn: what they were drawn from, and every picture's hash. */
export const CarouselRender = Schema.Struct({
	/** Names these pictures, so the user's review is of the render they looked at. */
	id: Schema.String,
	width: Schema.Int,
	height: Schema.Int,
	aspect: Schema.optionalKey(Aspect),
	/** The slides' text, layouts, photos and crops, and the size: the carousel's own inputs. */
	inputHash: Schema.String,
	/** How the text was drawn (the look, fonts, layouts, drawer). A new look never undoes a review. */
	look: Schema.String,
	slides: Schema.Array(Schema.Struct({ file: Schema.String, hash: Schema.String })),
	at: Schema.String,
});
export type CarouselRender = typeof CarouselRender.Type;

export const SlideNote = Schema.Struct({
	slide: Schema.Int,
	/** The slide's title when the note was taken, so the note still reads right after a reorder. */
	title: Schema.String,
	note: Schema.String,
	/** Set when the note was taken on an earlier render than the one reviewed: the render it saw. */
	render: Schema.optionalKey(Schema.String),
});
export type SlideNote = typeof SlideNote.Type;

export const CarouselReview = Schema.Struct({
	decision: Decision,
	at: Schema.String,
	/** The render the user looked at (`CarouselRender.id`). */
	render: Schema.String,
	note: Schema.optionalKey(Schema.String),
	slideNotes: Schema.optionalKey(Schema.Array(SlideNote)),
	...ViaFields,
});
export type CarouselReview = typeof CarouselReview.Type;

const PlatformCarousel = Schema.Struct({
	render: Schema.optionalKey(CarouselRender),
	review: Schema.optionalKey(CarouselReview),
});

/**
 * The slides, which platforms they're for, and each platform's render and review. The slide count
 * isn't checked here: a hand-edited post.json still reads, and `carousel check` names the problem.
 */
export const Carousel = Schema.Struct({
	platforms: Schema.Array(CarouselPlatform),
	slides: Schema.Array(Slide),
	instagram: Schema.optionalKey(PlatformCarousel),
	tiktok: Schema.optionalKey(PlatformCarousel),
});
export type Carousel = typeof Carousel.Type;

export const CarouselStatus = Schema.Literals([
	"written",
	"rendered",
	"needs-fix",
	"rejected",
	"approved",
]);
export type CarouselStatus = typeof CarouselStatus.Type;

/** The size `platform`'s slides are drawn at; Instagram's depends on its aspect. */
export const slideSize = (
	platform: CarouselPlatform,
	aspect: Aspect | undefined,
): { readonly width: number; readonly height: number } => {
	const [tiktok, fourFive, threeFour] = SLIDE_SIZES;
	if (platform === "tiktok") return tiktok;
	return aspect === "3:4" ? threeFour : fourFive;
};

/** The review of `platform`'s current render, if the user reviewed that render. */
export const currentCarouselReview = (
	carousel: Carousel,
	platform: CarouselPlatform,
): CarouselReview | undefined => {
	const { render, review } = carousel[platform] ?? {};
	return render !== undefined && review?.render === render.id ? review : undefined;
};

/**
 * Where `platform`'s carousel is. A fix request or a rejection holds until a new render, so the
 * user's notes stay in view while the agent works through them; otherwise slides changed since
 * the render (`matches` false) send it back to `written`, and an approval needs both.
 */
export const carouselStatusOf = (
	carousel: Carousel,
	platform: CarouselPlatform,
	matches: boolean,
): CarouselStatus => {
	if (carousel[platform]?.render === undefined) return "written";
	const review = currentCarouselReview(carousel, platform);
	if (review?.decision === "fix") return "needs-fix";
	if (review?.decision === "reject") return "rejected";
	if (!matches) return "written";
	return review?.decision === "approve" ? "approved" : "rendered";
};

/** Each of the carousel's platforms and where it is, as `post list` and `post show` give them. */
export const CarouselStatuses = Schema.Struct({
	instagram: Schema.optionalKey(CarouselStatus),
	tiktok: Schema.optionalKey(CarouselStatus),
});
export type CarouselStatuses = typeof CarouselStatuses.Type;

/** Every platform's status, given whether its render matches the slides. */
export const carouselStatusesOf = (
	carousel: Carousel,
	matches: (platform: CarouselPlatform) => boolean,
): CarouselStatuses =>
	Object.fromEntries(
		carousel.platforms.map((platform) => [
			platform,
			carouselStatusOf(carousel, platform, matches(platform)),
		]),
	);

// --- Text rules ------------------------------------------------------------------------------

const GRAPHEMES = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/**
 * Characters as a reader counts them: 👍🏽 is one. Captions count UTF-16 units instead; slides
 * count what's seen, since their limit is about the space the text takes.
 */
export const charactersOf = (text: string): number => [...GRAPHEMES.segment(text)].length;

export const wordsOf = (text: string): number => text.split(/\s+/u).filter(Boolean).length;

/** Breaks a title can't hold: it's one line. */
const LINE_BREAK = /[\n\r\u0085\u2028\u2029]/u;
/** Controls that reorder text out of sight, so what's checked isn't what's read. */
const BIDI_CONTROL = /[\u202a-\u202e\u2066-\u2069]/u;

/** "slide 3", from its index. */
export const slideName = (index: number): string => `slide ${index + 1}`;

/** What's wrong with one piece of slide or cover text against its limit. */
export const textProblems = (
	where: string,
	text: string,
	limit: { readonly maxWords: number; readonly maxChars: number },
): ReadonlyArray<Problem> => {
	const problems: Array<Problem> = [];
	if (BIDI_CONTROL.test(text)) {
		problems.push({ where, what: "has a hidden control that reorders the text; remove it" });
	}
	const words = wordsOf(text);
	if (words > limit.maxWords) {
		problems.push({
			where,
			what: `has ${words} words, more than ${limit.maxWords}`,
			amount: words - limit.maxWords,
			unit: "words",
		});
	}
	const characters = charactersOf(text);
	if (characters > limit.maxChars) {
		problems.push({
			where,
			what: `has ${characters} characters, more than ${limit.maxChars}`,
			amount: characters - limit.maxChars,
			unit: "characters",
		});
	}
	return problems;
};

/** The text and layout a slide is judged by, before its photo is resolved. */
export interface SlideDraft {
	readonly role: SlideRole;
	readonly title: string;
	readonly body?: string;
	readonly layout: string;
	readonly hasPhoto: boolean;
}

/** Whether a slide layout shows a photo, or undefined when there's no slide layout by that name. */
export type PhotoOfLayout = (name: string) => Layout["photo"] | undefined;

/** What's wrong with one slide: its text, and whether its layout and photo go together. */
const slideProblems = (
	slide: SlideDraft,
	index: number,
	photoOf: PhotoOfLayout,
): ReadonlyArray<Problem> => {
	const name = slideName(index);
	const problems: Array<Problem> = [];
	const title = slide.title.trim();
	if (title === "") problems.push({ where: `${name}, title`, what: "is empty" });
	if (LINE_BREAK.test(title)) {
		problems.push({ where: `${name}, title`, what: "has a line break; a title is one line" });
	}
	problems.push(...textProblems(`${name}, title`, title, TEXT_LIMITS.title));
	if (slide.body !== undefined) {
		problems.push(...textProblems(`${name}, body`, slide.body.trim(), TEXT_LIMITS.body));
	}
	const photo = photoOf(slide.layout);
	if (photo === undefined) {
		problems.push({ where: `${name}, layout`, what: `"${slide.layout}" isn't a slide layout` });
	} else if (photo === "full" && !slide.hasPhoto) {
		problems.push({ where: `${name}, image`, what: `the layout "${slide.layout}" needs an image` });
	} else if (photo === "none" && slide.hasPhoto) {
		problems.push({
			where: `${name}, image`,
			what: `the layout "${slide.layout}" shows no image; drop the image or pick a photo layout`,
		});
	}
	return problems;
};

/**
 * Everything wrong with a carousel's slides before anything is drawn: how many there are, that
 * the hook opens and the call to action closes, and each slide's text, layout and photo.
 */
export const carouselProblems = (
	slides: ReadonlyArray<SlideDraft>,
	photoOf: PhotoOfLayout,
): ReadonlyArray<Problem> => {
	const problems: Array<Problem> = [];
	const { minimum, maximum } = CAROUSEL_LENGTH;
	if (slides.length < minimum || slides.length > maximum) {
		problems.push({
			where: "carousel",
			what: `has ${slides.length} slides; a carousel has ${minimum} to ${maximum}`,
		});
	}
	if (slides.length > 0 && slides[0]?.role !== "hook") {
		problems.push({ where: slideName(0), what: "opens the carousel, so its role is hook" });
	}
	const last = slides.length - 1;
	if (slides.length > 1 && slides[last]?.role !== "cta") {
		problems.push({ where: slideName(last), what: "ends the carousel, so its role is cta" });
	}
	slides.forEach((slide, i) => {
		problems.push(...slideProblems(slide, i, photoOf));
	});
	return problems;
};

// --- Pictures --------------------------------------------------------------------------------

/**
 * How much a photo is enlarged to cover `size`, as a share: 0 when it's big enough. Above 0 the
 * slide is softer than the photo, which is a warning, since often no larger picture exists.
 */
export const upscaleOf = (
	photo: { readonly width: number; readonly height: number },
	size: { readonly width: number; readonly height: number },
): number => Math.max(0, size.width / photo.width - 1, size.height / photo.height - 1);

/**
 * How far each of `layout`'s text stacks reaches into the edges `platform`'s app covers, at
 * `size`. From the layout's shape alone, since its boxes are where text can go whatever it says.
 */
export const safeAreaProblems = (
	layout: Layout,
	platform: CarouselPlatform,
	size: { readonly width: number; readonly height: number },
	textSize: number,
): ReadonlyArray<Problem> => {
	return layout.stacks.flatMap((stack) => {
		const rows = stackRows(stack, textSize, size.height);
		const reach = reachInto(stack, rows, SAFE_AREAS[platform], size.height);
		return (Object.keys(reach) as ReadonlyArray<keyof typeof reach>)
			.filter((edge) => reach[edge] > 0)
			.map((edge) => ({
				where: `${layout.name} at ${size.width}×${size.height}, ${stack.boxes.map((box) => box.role).join(" and ")}`,
				what: `can reach under ${platform}'s ${edge} interface`,
				amount: Math.ceil(reach[edge]),
				unit: "px",
			}));
	});
};
