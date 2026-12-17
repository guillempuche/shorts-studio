import { Result, Schema } from "effect";
import { describe, expect, it } from "vitest";
import { ModelSettings } from "./manifest/model-settings.ts";
import { audioAmount, imageAmount, Model, picturesUsd, price } from "./models.ts";

const flux: Model = {
	provider: "fal",
	job: "image",
	endpoint: "fal-ai/flux/schnell",
	billedBy: "megapixel",
	usdPerUnit: 0.003,
	roundUp: true,
	priceChecked: "2026-11-07",
};

const decode = (input: unknown) => Schema.decodeUnknownResult(Model)(input);

describe("price", () => {
	it("should bill a 1344×2400 image as 4 megapixels when the model rounds up", () => {
		// GIVEN a model at $0.003 per megapixel, rounded up
		// WHEN one image at the frame size is priced
		const cost = price(flux, imageAmount(flux));

		// THEN it is 4 megapixels, $0.012
		expect(cost.units).toBe(4);
		expect(cost.usd).toBeCloseTo(0.012);
	});

	it("should bill the exact amount when the model doesn't round", () => {
		// GIVEN a model at $0.0015 a minute, not rounded
		const whisper: Model = {
			provider: "together",
			job: "transcribe",
			endpoint: "openai/whisper-large-v3",
			billedBy: "minute",
			usdPerUnit: 0.0015,
			priceChecked: "2026-11-07",
		};

		// WHEN 1.5 minutes (90 seconds) are priced
		const cost = price(whisper, 1.5);

		// THEN it is 1.5 minutes
		expect(cost.units).toBe(1.5);
		expect(cost.usd).toBeCloseTo(0.00225);
	});

	it("should bill a whole number blurred by float maths as that number, not the next", () => {
		// GIVEN a model billed in whole units, rounded up
		// WHEN 3.0000000000000004 units are priced, as float maths can turn 3 into
		const cost = price(flux, 3.0000000000000004);

		// THEN it is 3 units, not 4
		expect(cost.units).toBe(3);
	});

	it("should bill any amount above zero as at least one whole unit", () => {
		// GIVEN a model billed in whole units, rounded up
		// WHEN a tiny amount is priced, and nothing at all
		// THEN the tiny amount is one unit, and nothing is none
		expect(price(flux, 1e-12).units).toBe(1);
		expect(price(flux, 0).units).toBe(0);
	});

	it("should count one unit per image when a model is billed by the image", () => {
		// GIVEN a model billed by the image
		const perImage: Model = { ...flux, billedBy: "image", usdPerUnit: 0.04 };

		// WHEN one image is priced
		const cost = price(perImage, imageAmount(perImage));

		// THEN it is one image
		expect(cost).toEqual({ units: 1, usd: 0.04 });
	});
});

const editing = {
	endpoint: "fal-ai/example/edit",
	imageField: "image_urls",
	maxPictures: 10,
	usdPerPicture: 0.01,
};

describe("picturesUsd", () => {
	it("should price each reference picture, and nothing without pictures or a picture price", () => {
		// GIVEN a model that bills $0.01 a picture, and one with no reference settings
		const reference = { ...flux, reference: editing };

		// WHEN 3 pictures, then none, are priced
		// THEN 3 pictures cost $0.03, none cost nothing, and a model without references adds nothing
		expect(picturesUsd(reference, 3)).toBeCloseTo(0.03);
		expect(picturesUsd(reference, 0)).toBe(0);
		expect(picturesUsd(flux, 3)).toBe(0);
	});
});

describe("audioAmount", () => {
	it("should turn seconds into minutes for a model billed by the minute, and keep them per second", () => {
		// GIVEN models billed by the minute and by the second
		const perMinute: Model = { ...flux, job: "transcribe", billedBy: "minute", roundUp: false };
		const perSecond: Model = { ...perMinute, billedBy: "second" };

		// WHEN 90 seconds of audio are measured for each
		// THEN it is 1.5 minutes, and 90 seconds
		expect(audioAmount(perMinute, 90)).toBe(1.5);
		expect(audioAmount(perSecond, 90)).toBe(90);
	});
});

describe("Model", () => {
	it("should refuse a unit its job can't be billed by", () => {
		// GIVEN an image model billed by the minute
		// WHEN it is read
		const result = decode({ ...flux, billedBy: "minute" });

		// THEN it is refused, saying what an image model is billed by
		expect(Result.isFailure(result)).toBe(true);
		if (Result.isFailure(result)) {
			expect(result.failure.message).toContain("an image model is billed by megapixel or image");
		}
	});

	it.each([
		["30 February", "2026-02-30"],
		["a month 13", "2026-13-01"],
	])("should refuse a price checked on a day that doesn't exist (%s)", (_, day) => {
		// GIVEN a model whose price was checked on a day with the right shape but no such date
		// WHEN it is read
		// THEN it is refused, rather than counted from a wrong day
		expect(Result.isFailure(decode({ ...flux, priceChecked: day }))).toBe(true);
	});

	it("should refuse a clip model without its request shape, or with an empty image field", () => {
		// GIVEN a clip model with no clip settings, one whose image field is empty, and an image
		// model that has clip settings
		const kling = {
			provider: "fal",
			job: "clip",
			endpoint: "fal-ai/kling-video/v3/standard/image-to-video",
			billedBy: "second",
			usdPerUnit: 0.084,
			priceChecked: "2026-12-05",
		};
		const shape = { lengths: [5, 10], imageField: "start_image_url", lengthAs: "text" };

		// WHEN each is read
		const bare = decode(kling);
		const emptyField = decode({ ...kling, clip: { ...shape, imageField: "" } });
		const imageWithShape = decode({ ...flux, clip: shape });

		// THEN each is refused, the first saying what a clip model needs
		expect(Result.isFailure(emptyField)).toBe(true);
		expect(Result.isFailure(imageWithShape)).toBe(true);
		expect(Result.isFailure(bare)).toBe(true);
		if (Result.isFailure(bare)) {
			expect(bare.failure.message).toContain("a clip model needs clip");
		}
		// AND the whole model reads
		expect(Result.isSuccess(decode({ ...kling, clip: shape }))).toBe(true);
	});

	it("should read an image model's reference settings, and refuse them on any other job", () => {
		// GIVEN an image model that takes reference pictures, and a voice model given the same
		const voice = {
			provider: "fish",
			job: "voice",
			endpoint: "s1",
			billedBy: "byte",
			usdPerUnit: 0.000015,
			priceChecked: "2026-12-05",
			voice: { maxChars: 1000 },
		};

		// WHEN each is read
		const image = decode({ ...flux, reference: editing });
		const notImage = decode({ ...voice, reference: editing });

		// THEN the image model reads, and the voice model is refused, saying only image models take them
		expect(Result.isSuccess(image)).toBe(true);
		expect(Result.isFailure(notImage)).toBe(true);
		if (Result.isFailure(notImage)) {
			expect(notImage.failure.message).toContain("only an image model takes reference pictures");
		}
	});

	it("should read an image model's avoid route and prompt length, and refuse them on any other job", () => {
		// GIVEN an image model that reads exclusions and advises 80 words, and a music model given the same
		const music = {
			provider: "elevenlabs",
			job: "music",
			endpoint: "music_v2",
			billedBy: "minute",
			usdPerUnit: 0.5,
			priceChecked: "2026-12-05",
			music: { minSec: 10, maxSec: 300 },
		};

		// WHEN each is read, and an image model with a length of 0
		const image = decode({ ...flux, avoid: "exclude", promptWords: 80 });
		const notImage = decode({ ...music, avoid: "exclude" });
		const noWords = decode({ ...flux, promptWords: 0 });

		// THEN only the image model with a positive length reads
		expect(Result.isSuccess(image)).toBe(true);
		expect(Result.isFailure(notImage)).toBe(true);
		if (Result.isFailure(notImage)) {
			expect(notImage.failure.message).toContain("only an image model takes avoid");
		}
		expect(Result.isFailure(noWords)).toBe(true);
	});

	it("should refuse reference settings without a picture price, so pictures are never free by omission", () => {
		// GIVEN reference settings with no usdPerPicture, and with no picture limit
		const { usdPerPicture: _price, ...unpriced } = editing;
		const { maxPictures: _max, ...unlimited } = editing;

		// WHEN each is read
		// THEN both are refused
		expect(Result.isFailure(decode({ ...flux, reference: unpriced }))).toBe(true);
		expect(Result.isFailure(decode({ ...flux, reference: unlimited }))).toBe(true);
	});

	it("should refuse a negative price and a date that isn't YYYY-MM-DD", () => {
		// GIVEN a model with a negative price, and one checked on "last week"
		// WHEN each is read
		// THEN both are refused
		expect(Result.isFailure(decode({ ...flux, usdPerUnit: -1 }))).toBe(true);
		expect(Result.isFailure(decode({ ...flux, priceChecked: "last week" }))).toBe(true);
	});
});

describe("ModelSettings", () => {
	it("should accept a price on its own, to reprice a built-in model", () => {
		// GIVEN a settings entry with only a price and the day it was checked
		// WHEN it is read
		const result = Schema.decodeUnknownResult(ModelSettings)({
			usdPerUnit: 0.03,
			priceChecked: "2026-12-01",
		});

		// THEN it is accepted as it is
		expect(Result.getOrUndefined(result)).toEqual({ usdPerUnit: 0.03, priceChecked: "2026-12-01" });
	});
});
