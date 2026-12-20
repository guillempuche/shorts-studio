// Models as data: what each paid model is called, where it's sent and what it costs. Providers
// ship the models they know, and config.json can add more or change a price, so a new model
// from a family a provider already handles needs no code.

import { Schema } from "effect";
import { IMAGE_SIZE } from "./manifest/image-size.ts";
import { type Job, ModelFields, type Unit } from "./manifest/model-settings.ts";

/** The units each job can be billed by; a model billed any other way can't be priced. */
export const UNITS_BY_JOB: Readonly<Record<Job, ReadonlyArray<Unit>>> = {
	image: ["megapixel", "image"],
	transcribe: ["minute", "second"],
	clip: ["second"],
	// Fish Audio bills UTF-8 bytes, so an accented letter costs two.
	voice: ["character", "byte"],
	music: ["minute", "second"],
};

const JOB_NAMES: Readonly<Record<Job, string>> = {
	image: "an image model",
	transcribe: "a transcription model",
	clip: "a clip model",
	voice: "a voice model",
	music: "a music model",
};

/** Each job's own settings: a model of that job needs them, and no other model takes them. */
const JOB_SETTINGS = {
	clip: "lengths, imageField and lengthAs",
	voice: "maxChars",
	music: "minSec and maxSec",
} as const;

export const Model = ModelFields.check(
	Schema.makeFilter((model) => {
		const allowedUnits = UNITS_BY_JOB[model.job];
		return allowedUnits.includes(model.billedBy)
			? undefined
			: {
					path: ["billedBy"],
					issue: `${JOB_NAMES[model.job]} is billed by ${allowedUnits.join(" or ")}`,
				};
	}),
	// Without them a request can't be shaped, nor its size checked before it's paid for.
	Schema.makeFilter((model) => {
		for (const job of ["clip", "voice", "music"] as const) {
			if ((model.job === job) === (model[job] !== undefined)) continue;
			return {
				path: [job],
				issue:
					model.job === job
						? `${JOB_NAMES[job]} needs ${job}: its ${JOB_SETTINGS[job]}`
						: `only ${JOB_NAMES[job]} takes ${job}`,
			};
		}
		return undefined;
	}),
	// Optional for image models, unlike the job settings above, and meaningless for the others.
	Schema.makeFilter((model) =>
		model.reference === undefined || model.job === "image"
			? undefined
			: { path: ["reference"], issue: "only an image model takes reference pictures" },
	),
	Schema.makeFilter((model) =>
		model.negativePrompt === undefined || model.job === "image"
			? undefined
			: { path: ["negativePrompt"], issue: "only an image model takes a negative prompt" },
	),
	Schema.makeFilter((model) => {
		for (const key of ["avoid", "promptWords"] as const) {
			if (model[key] !== undefined && model.job !== "image") {
				return { path: [key], issue: `only an image model takes ${key}` };
			}
		}
		return undefined;
	}),
);
export type Model = typeof Model.Type;

/** What a call costs: its amount in the model's unit, rounded up if billed whole, times the price. */
export const price = (model: Model, amount: number) => {
	// A whole number blurred by float maths (3.0000000000000004) is billed as that number. Not
	// near 0: any amount above it is billed as at least one unit.
	const nearest = Math.round(amount);
	const whole = nearest > 0 && Math.abs(amount - nearest) < 1e-9 ? nearest : Math.ceil(amount);
	const units = model.roundUp === true ? whole : amount;
	return { units, usd: units * model.usdPerUnit };
};

/** What `pictures` reference pictures add to one request, in US dollars. */
export const picturesUsd = (model: Model, pictures: number): number =>
	pictures === 0 ? 0 : pictures * (model.reference?.usdPerPicture ?? 0);

/** What `seconds` of audio come to in a transcription model's unit. */
export const audioAmount = (model: Model, seconds: number): number =>
	model.billedBy === "minute" ? seconds / 60 : seconds;

/** What `text` comes to in a voice model's unit: characters, or UTF-8 bytes. */
export const voiceAmount = (model: Model, text: string): number =>
	model.billedBy === "byte" ? new TextEncoder().encode(text).length : [...text].length;

/** What `seconds` of music come to in a music model's unit. */
export const musicAmount = (model: Model, seconds: number): number =>
	model.billedBy === "minute" ? seconds / 60 : seconds;

/** What one image at `IMAGE_SIZE` comes to in an image model's unit. */
export const imageAmount = (model: Model): number =>
	model.billedBy === "megapixel" ? (IMAGE_SIZE.width * IMAGE_SIZE.height) / 1_000_000 : 1;
