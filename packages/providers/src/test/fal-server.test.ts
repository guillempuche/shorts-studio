import { describe, expect, it, onTestFinished } from "vitest";
import { FAL_MARKS, outcomeOfMark, startFakeFal } from "./fal-server.ts";

describe("the fake FAL's markers", () => {
	it.each(Object.entries(FAL_MARKS))("should end a prompt marked %s as %s", (mark, outcome) => {
		// GIVEN a prompt with the marker
		// WHEN its outcome is read
		// THEN it's the one the marker names
		expect(outcomeOfMark(`a red door ${mark}`)).toBe(outcome);
	});

	it("should finish a prompt without a marker with its media", () => {
		expect(outcomeOfMark("a red door [whispers]")).toBeUndefined();
	});

	it("should answer 202 while a request runs, then COMPLETED with the error of one that failed", async () => {
		// GIVEN a fake that ends every request as failed, after one check
		const fake = await startFakeFal({ pollsBeforeDone: 1, outcome: () => "ended" });
		onTestFinished(() => fake.close());
		const submitted = (await (
			await fetch(`${fake.url}/fal-ai/flux/schnell`, {
				method: "POST",
				body: JSON.stringify({ prompt: "a red door" }),
			})
		).json()) as { status_url: string; response_url: string };

		// WHEN its status is checked twice, then its result read
		const first = await fetch(submitted.status_url);
		const second = await fetch(submitted.status_url);
		const result = await fetch(submitted.response_url);

		// THEN it runs with 202, finishes COMPLETED with an error, and its result is the model's 500
		expect(first.status).toBe(202);
		expect(await second.json()).toMatchObject({
			status: "COMPLETED",
			error_type: "runner_disconnected",
		});
		expect(result.status).toBe(500);
	});
});
