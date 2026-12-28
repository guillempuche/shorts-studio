import type { Carousel } from "@shorts-studio/domain/manifest/carousel";
import { describe, expect, it } from "vitest";
import { carouselLook } from "./carousel-checks.ts";
import { testContext } from "./test/context.ts";
import { run } from "./test/fakes.ts";

describe("carouselLook", () => {
	it("should record how Arabic slides are ordered, and nothing for Catalan ones", async () => {
		// GIVEN a carousel of one slide, whose title and body change
		const lookOf = (title: string, body: string) => {
			const carousel: Carousel = {
				platforms: ["tiktok"],
				slides: [{ role: "hook", title, body, layout: "text-only" }],
			};
			return run(carouselLook(testContext(), carousel));
		};

		// WHEN each look is worked out
		const catalan = await lookOf("Bon dia, món!", "Camina abans de les nou.");

		// THEN Arabic with an English name is a look of its own, in the title or in the body
		expect(await lookOf("أحب New York", "Camina abans de les nou.")).not.toBe(catalan);
		expect(await lookOf("Bon dia, món!", "أحب New York")).not.toBe(catalan);
		// AND the Catalan ones share theirs
		expect(await lookOf("Bona nit", "Dorm vuit hores.")).toBe(catalan);
	});
});
