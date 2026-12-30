import { BROKEN_CONFIG, testContext } from "@shorts-studio/manifest/test";
import { describe, expect, it } from "vitest";
import { run } from "../test/fakes.ts";
import { modelsList } from "./models.ts";

const MODE = { dryRun: false, confirmed: true } as const;

describe("models list", () => {
	it("should list every setting that can't be used, since a price may then be the default", async () => {
		// GIVEN a config.json that couldn't be used
		const ctx = testContext({ settingsIssues: [BROKEN_CONFIG] });

		// WHEN the models are listed
		const result = await run(modelsList.run({}, ctx, MODE));

		// THEN the result names the file and the problem
		expect(result.settingsIssues).toEqual([BROKEN_CONFIG]);
	});

	it("should list no settings problems when there are none", async () => {
		// GIVEN settings that can all be used
		const ctx = testContext();

		// WHEN the models are listed
		const result = await run(modelsList.run({}, ctx, MODE));

		// THEN the list is there, and empty
		expect(result.settingsIssues).toEqual([]);
	});

	it("should list the rest, and name the entry to fix, when one in config.json isn't whole", async () => {
		// GIVEN config.json adding an image model without its endpoint
		const ctx = testContext({
			config: {
				models: {
					"fake-pro": {
						provider: "fake-images",
						job: "image",
						billedBy: "image",
						usdPerUnit: 0.1,
						priceChecked: "2026-11-02",
					},
				},
			},
		});

		// WHEN the models are listed
		const result = await run(modelsList.run({}, ctx, MODE));

		// THEN every whole model is still listed
		expect(result.models.map((m) => m.name)).toEqual([
			"fake-fast",
			"fake-fine",
			"fake-cast",
			"fake-whisper",
			"fake-motion",
			"fake-short",
			"fake-voice",
			"fake-bytes",
			"fake-music",
		]);
		// AND the bad entry is named once, with its missing field and the fix
		expect(result.problems).toHaveLength(1);
		expect(result.problems[0]?.message).toContain("models.fake-pro");
		expect(result.problems[0]?.message).toContain("endpoint");
	});

	it("should list each job's models with its price, when it was checked and the one in use", async () => {
		// GIVEN the fake providers' own models, priced on 2026-11-01, and today 2026-11-04
		const ctx = testContext();

		// WHEN the models are listed
		const result = await run(modelsList.run({}, ctx, MODE));

		// THEN each job's models come with their price and age, and the defaults are in use
		expect(
			result.models.map((m) => [m.job, m.name, m.usdPerUnit, m.daysSinceChecked, m.inUse]),
		).toEqual([
			["image", "fake-fast", 0.01, 3, true],
			["image", "fake-fine", 0.05, 3, false],
			["image", "fake-cast", 0.02, 3, false],
			["transcribe", "fake-whisper", 0.006, 3, true],
			["clip", "fake-motion", 0.1, 3, true],
			["clip", "fake-short", 0.05, 3, false],
			["voice", "fake-voice", 0.0001, 3, true],
			["voice", "fake-bytes", 0.00001, 3, false],
			["music", "fake-music", 0.2, 3, true],
		]);
		expect(result.staleAfterDays).toBe(90);
		// AND the model that takes reference pictures says how many, and what each adds
		expect(result.models.find((m) => m.name === "fake-cast")?.references).toEqual({
			maxPictures: 3,
			usdPerPicture: 0.005,
		});
	});

	it("should show a model config.json adds, a price it changes, and the model it chooses", async () => {
		// GIVEN config.json adding fake-pro, repricing fake-fine, and choosing fake-fine for images
		const ctx = testContext({
			config: {
				image: { model: "fake-fine" },
				models: {
					"fake-fine": { usdPerUnit: 0.07, priceChecked: "2026-11-04" },
					"fake-pro": {
						provider: "fake-images",
						job: "image",
						endpoint: "fake/pro",
						billedBy: "image",
						usdPerUnit: 0.1,
						priceChecked: "2026-11-02",
					},
				},
			},
		});

		// WHEN the models are listed
		const result = await run(modelsList.run({}, ctx, MODE));

		// THEN the image models show those changes, with fake-fine in use
		const images = result.models.filter((m) => m.job === "image");
		expect(images.map((m) => [m.name, m.usdPerUnit, m.daysSinceChecked, m.inUse])).toEqual([
			["fake-fast", 0.01, 3, false],
			["fake-fine", 0.07, 0, true],
			["fake-cast", 0.02, 3, false],
			["fake-pro", 0.1, 2, false],
		]);
	});
});
