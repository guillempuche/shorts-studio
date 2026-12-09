import { describe, expect, it } from "vitest";
import { falSaid, rejectionFix } from "./fal-errors.ts";

describe("falSaid", () => {
	it("should give a model's problems with their fields, without the input it echoed", () => {
		// GIVEN a 422 listing two problems, each echoing the input, one an inline picture
		const body = JSON.stringify({
			detail: [
				{
					loc: ["body", "prompt"],
					msg: "flagged by a content checker",
					type: "content_policy_violation",
					input: "a secret prompt",
				},
				{
					loc: ["body", "image_urls", 0],
					msg: "too small",
					type: "image_too_small",
					input: "data:image/jpeg;base64,/9j/4AAQ",
				},
			],
		});

		// WHEN it's decoded
		const said = falSaid(422, body);

		// THEN each problem names its field, its words and its type, and its code is the first type
		expect(said.words).toBe(
			"prompt: flagged by a content checker (content_policy_violation); image_urls.0: too small (image_too_small)",
		);
		expect(said.code).toBe("content_policy_violation");
		// AND it's the model's own answer, in FAL's shape
		expect(said).toMatchObject({ modelsAnswer: true, falShape: true, notFound: false });
	});

	it("should read a pipeline's error as the model's answer, from its body or its header", () => {
		// GIVEN a 500 with an error_type, and one with only the X-Fal-Error-Type header
		const withType = falSaid(500, '{"detail":"Request timed out","error_type":"request_timeout"}');
		const withHeader = falSaid(500, "upstream failed", {
			"x-fal-error-type": "runner_server_error",
		});

		// THEN both are the model's answer, with their code
		expect(withType).toMatchObject({ words: "Request timed out", code: "request_timeout" });
		expect(withType.modelsAnswer).toBe(true);
		expect(withHeader).toMatchObject({ code: "runner_server_error", modelsAnswer: true });
	});

	it("should not read the queue's own error as the model's", () => {
		// GIVEN a 500 from FAL's queue itself: text only
		const said = falSaid(500, '{"detail":"Internal error"}');

		// THEN it's FAL's shape, but not the model's answer
		expect(said).toMatchObject({ words: "Internal error", modelsAnswer: false, falShape: true });
	});

	it("should tell FAL's NOT_FOUND from any other 404", () => {
		// GIVEN FAL's status answer for a request it doesn't know, and a proxy's page
		const fal = falSaid(404, '{"status":"NOT_FOUND"}');
		const proxy = falSaid(404, "<html>Not Found</html>");

		// THEN only FAL's says not found, and the page keeps its words
		expect(fal.notFound).toBe(true);
		expect(proxy).toMatchObject({
			notFound: false,
			falShape: false,
			words: "<html>Not Found</html>",
		});
	});
});

describe("rejectionFix", () => {
	it.each([
		["content_policy_violation", "rewrite the prompt"],
		["no_media_generated", "change the prompt, or reroll"],
		["value_error", "Check the input"],
		[undefined, "Check the input"],
	])("should say what to change after a %s", (code, change) => {
		// GIVEN a rejection of that type
		// WHEN its fix is made
		const fix = rejectionFix({ words: "rejected", code });

		// THEN it says FAL may bill it, and what to change
		expect(fix).toMatch(/^FAL may bill a rejected request\./);
		expect(fix).toContain(change);
	});
});
