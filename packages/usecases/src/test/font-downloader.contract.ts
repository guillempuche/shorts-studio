// What every font download provider must do, as a test suite. A provider's test file runs it with
// a harness that builds the provider in each state; the in-memory fake runs it too, so the fake
// the use-case tests rely on can't drift from the real providers. Only tests import this file.

import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import type { FontDownloader } from "../render/ports.ts";

export interface FontDownloaderHarness {
	/** A family the provider has upright in 400 and 700. */
	readonly family: string;
	/**
	 * The provider, with its service answering with the family's files, or dropping the
	 * connection partway through them.
	 */
	readonly make: (setup: {
		readonly answer: "fonts" | "dropped";
	}) => Promise<FontDownloader["Service"]>;
}

export const fontDownloaderContract = (name: string, harness: FontDownloaderHarness): void => {
	describe(`${name}, as a font download provider`, () => {
		it("should bring every asked weight upright, each with its file's bytes", async () => {
			// GIVEN the provider
			const downloader = await harness.make({ answer: "fonts" });

			// WHEN 400 and 700 of the family are downloaded
			const fonts = await Effect.runPromise(downloader.download(harness.family, [400, 700]));

			// THEN both come upright, with bytes, and no weight that wasn't asked for
			const upright = fonts.filter((font) => !font.italic).map((font) => font.weight);
			expect(upright.sort((a, b) => a - b)).toEqual([400, 700]);
			for (const font of fonts) {
				expect([400, 700]).toContain(font.weight);
				expect(font.bytes.length).toBeGreaterThan(0);
			}
		});

		it("should fail as not-found, naming a family it doesn't have", async () => {
			// GIVEN the provider
			const downloader = await harness.make({ answer: "fonts" });

			// WHEN a family it doesn't have is downloaded
			const error = await Effect.runPromise(
				Effect.flip(downloader.download("Nosuch Family", [400])),
			);

			// THEN it fails as not-found, naming the family, with a fix
			expect(error.code).toBe("not-found");
			expect(error.message).toContain("Nosuch Family");
			expect(error.fix).not.toBe("");
		});

		it("should fail as a provider error, bringing nothing, when the connection drops", async () => {
			// GIVEN a provider whose connection drops partway through the files
			const downloader = await harness.make({ answer: "dropped" });

			// WHEN the family is downloaded
			const error = await Effect.runPromise(
				Effect.flip(downloader.download(harness.family, [400, 700])),
			);

			// THEN the whole call fails as a provider error that says what to do
			expect(error.code).toBe("provider");
			expect(error.fix).not.toBe("");
		});
	});
};
