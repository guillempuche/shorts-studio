// The part of carousel's schema that post.json stores, kept with the manifest so every context
// that reads a post can decode it. The rules that use it are in packages/domain/src/carousel.ts.

import { Schema } from "effect";
import { Focus } from "./beat-media.ts";
import { Decision, ViaFields } from "./decision.ts";
import { Origin } from "./origin.ts";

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
	/** Whether AI made the picture. Absent when nobody said, which reads as unknown rather than no. */
	ai: Schema.optionalKey(Schema.Boolean),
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

export const PlatformCarousel = Schema.Struct({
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

/** Where one platform's slides stand; worked out from the post, never stored. */
export const CarouselStatus = Schema.Literals([
	"written",
	"rendered",
	"needs-fix",
	"rejected",
	"approved",
]);
export type CarouselStatus = typeof CarouselStatus.Type;
