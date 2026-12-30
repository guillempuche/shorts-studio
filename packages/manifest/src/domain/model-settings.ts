// The part of models's schema that post.json stores, kept with the manifest so every context
// that reads a post can decode it. The rules that use it are in packages/domain/src/models.ts.

import { Schema, Struct } from "effect";

export const Job = Schema.Literals(["image", "transcribe", "clip", "voice", "music"]);

export type Job = typeof Job.Type;

/** What a provider bills a call by. */
export const Unit = Schema.Literals([
	"megapixel",
	"image",
	"second",
	"character",
	"byte",
	"minute",
]);

export type Unit = typeof Unit.Type;

/** A value sent with every request to a model, such as FAL's `num_inference_steps`. */
export const OptionValue = Schema.Union([Schema.String, Schema.Finite, Schema.Boolean]);

/** How much one request to a voice model may say, so a long script is sent in parts. */
export const VoiceLimits = Schema.Struct({
	maxChars: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)).annotate({
		description: "The most characters one request may hold.",
	}),
});

export type VoiceLimits = typeof VoiceLimits.Type;

/** How long a track a music model makes. */
export const MusicLimits = Schema.Struct({
	minSec: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)).annotate({
		description: "The shortest track it makes, in seconds.",
	}),
	maxSec: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)).annotate({
		description: "The longest track it makes, in seconds.",
	}),
});

export type MusicLimits = typeof MusicLimits.Type;

/**
 * How a clip model is asked for its video. Image-to-video models differ in the field that takes the
 * image and in how they write a length, and each makes only some lengths.
 */
export const ClipRequestShape = Schema.Struct({
	lengths: Schema.NonEmptyArray(Schema.Int.check(Schema.isGreaterThan(0))).annotate({
		description: "The lengths it can make, in whole seconds, e.g. [5, 10].",
	}),
	imageField: Schema.NonEmptyString.annotate({
		description: 'The request field that takes the image, e.g. "image_url" or "start_image_url".',
	}),
	lengthAs: Schema.Literals(["number", "text", "seconds"]).annotate({
		description: 'How `duration` is written: 5, "5" or "5s".',
	}),
});

export type ClipRequestShape = typeof ClipRequestShape.Type;

/**
 * How an image model takes reference pictures, so a person or product stays recognisable from
 * beat to beat. Most take them at an endpoint of their own next to their text-to-image one.
 */
export const ReferenceShape = Schema.Struct({
	endpoint: Schema.optionalKey(
		Schema.NonEmptyString.annotate({
			description:
				"Where a request with pictures goes, when not the model's own endpoint, e.g. FAL's \"…/edit\".",
		}),
	),
	imageField: Schema.NonEmptyString.annotate({
		description: 'The request field that takes the list of pictures, e.g. "image_urls".',
	}),
	maxPictures: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)).annotate({
		description: "The most pictures one request may hold.",
	}),
	// Required, 0 allowed: left out, it would price pictures at nothing.
	usdPerPicture: Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0)).annotate({
		description: "What each picture adds to a request, in US dollars; 0 when they're free.",
	}),
});

export type ReferenceShape = typeof ReferenceShape.Type;

// The fields without the unit check, so `ModelSettings` can make each one optional.
export const ModelFields = Schema.Struct({
	provider: Schema.String.annotate({ description: 'The provider that runs it, e.g. "fal".' }),
	job: Job.annotate({ description: "The job it does." }),
	endpoint: Schema.String.annotate({
		description: "What the provider calls it: a path on FAL, a model id on Together.",
	}),
	billedBy: Unit.annotate({ description: "The unit the provider bills it by." }),
	usdPerUnit: Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0)).annotate({
		description: "Price of one unit in US dollars. On a plan, what one unit costs on it.",
	}),
	roundUp: Schema.optionalKey(
		Schema.Boolean.annotate({
			description: "Billed in whole units, rounded up: FAL bills 3.2 megapixels as 4.",
		}),
	),
	priceChecked: Schema.String.check(
		// The shape alone lets 2026-02-30 through, and doctor counts days from this date.
		Schema.makeFilter((day) => {
			const time = Date.parse(`${day}T00:00:00Z`);
			return !Number.isNaN(time) && new Date(time).toISOString().startsWith(day)
				? undefined
				: "a real date";
		}),
		// Last, so the description below lands on a check the JSON Schema can show.
		Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/u),
	).annotate({
		description: "The day the price was last checked on the provider's site, as YYYY-MM-DD.",
	}),
	options: Schema.optionalKey(
		Schema.Record(Schema.String, OptionValue).annotate({
			description: "Fields sent with every request, e.g. FAL's num_inference_steps.",
		}),
	),
	clip: Schema.optionalKey(
		ClipRequestShape.annotate({ description: "For a clip model: how it's asked for a video." }),
	),
	voice: Schema.optionalKey(
		VoiceLimits.annotate({ description: "For a voice model: how much one request may say." }),
	),
	music: Schema.optionalKey(
		MusicLimits.annotate({ description: "For a music model: how long a track it makes." }),
	),
	negativePrompt: Schema.optionalKey(
		Schema.String.annotate({
			description:
				'For an image model that takes a negative prompt: the request field it goes in, e.g. "negative_prompt". A world\'s avoid list is sent there.',
		}),
	),
	avoid: Schema.optionalKey(
		Schema.Literal("exclude").annotate({
			description:
				"For an image model without a negative prompt that reads exclusions, such as GPT Image: a world's avoid list is added to the prompt as \"Leave out: …\". Without it or negativePrompt, the list isn't sent: most models draw what a prompt says to leave out.",
		}),
	),
	promptWords: Schema.optionalKey(
		Schema.Int.check(Schema.isGreaterThan(0)).annotate({
			description:
				"For an image model whose maker advises a prompt length: the most words a beat's prompt should have. Longer ones are saved with a warning.",
		}),
	),
	reference: Schema.optionalKey(
		ReferenceShape.annotate({
			description: "For an image model that takes reference pictures: how it takes them.",
		}),
	),
});

/**
 * A model as config.json sets it. Every field is optional: changing a price only needs the
 * price and the day it was checked. Once merged with the built-in model of the same name, it
 * must be a whole `Model`.
 */
export const ModelSettings = ModelFields.mapFields(Struct.map(Schema.optionalKey));

export type ModelSettings = typeof ModelSettings.Type;
