import { describe, expect, it } from "vitest";
import { ELEVENLABS_FAILURES, failureOfCue } from "./elevenlabs-server.ts";

describe("the fake ElevenLabs' cues", () => {
	it("should read a failure from a fails-<code> word, and nothing from audio tags", () => {
		// GIVEN a voice id, a music prompt and a spoken line
		// WHEN their cues are read
		// THEN only the fails- words name a failure
		expect(failureOfCue("fails-insufficient_permissions")).toBe("insufficient_permissions");
		expect(failureOfCue("slow piano fails-bad_prompt")).toBe("bad_prompt");
		expect(failureOfCue("[whispers] Hello there.")).toBeUndefined();
	});

	it("should answer each documented failure with ElevenLabs' error shape", () => {
		// GIVEN every failure the fake knows
		// THEN each is an error status with a detail
		for (const [code, { status, body }] of Object.entries(ELEVENLABS_FAILURES)) {
			expect(status, code).toBeGreaterThanOrEqual(400);
			expect(body, code).toHaveProperty("detail");
		}
	});
});
