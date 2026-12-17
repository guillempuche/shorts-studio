// What every CapCut lookup must do, as a test suite. The provider and the in-memory fake both run
// it, so the use-case tests' fake can't drift from the real lookup.

import { isAbsolute } from "node:path";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import type { CapcutApp } from "../render/ports.ts";

export interface CapcutAppHarness {
	/** A lookup on a machine where CapCut `version` is installed, or none when undefined. */
	readonly make: (version: string | undefined) => CapcutApp["Service"];
}

export const capcutAppContract = (name: string, harness: CapcutAppHarness): void => {
	describe(`${name}, as a CapCut lookup`, () => {
		it("should give the installed version as CapCut writes it", async () => {
			// GIVEN CapCut 10.0.0-beta5 installed
			// WHEN its version is asked for
			const version = await Effect.runPromise(harness.make("10.0.0-beta5").version());

			// THEN it comes back unchanged
			expect(version).toBe("10.0.0-beta5");
		});

		it("should give no version, without failing, when CapCut isn't installed", async () => {
			// GIVEN no CapCut
			// WHEN its version is asked for
			const version = await Effect.runPromise(harness.make(undefined).version());

			// THEN there is none
			expect(version).toBeUndefined();
		});

		it("should name CapCut's projects folder by an absolute path, if it names one", () => {
			// GIVEN a lookup
			// WHEN its projects folder is read
			const dir = harness.make(undefined).projectsDir;

			// THEN it's absolute, or there's none
			if (dir !== undefined) expect(isAbsolute(dir)).toBe(true);
		});
	});
};
