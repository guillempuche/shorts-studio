import type { Carousel } from "@shorts-studio/domain/manifest/carousel";
import { describe, expect, it } from "vitest";
import { carouselLook } from "./carousel-checks.ts";
import { testContext } from "./test/context.ts";
import { fakePorts, run } from "./test/fakes.ts";
import { fakeLayoutDrawer } from "./test/fonts.ts";

describe("carouselLook", () => {
	const slideOf = (title: string): Carousel => ({
		platforms: ["tiktok"],
		slides: [{ role: "hook", title, layout: "text-only" }],
	});

	it("should change for a slide with a word wider than its box, and no other", async () => {
		// GIVEN titles of ordinary words, of a long word that fits, and of a link that doesn't
		const lookOf = (title: string) => run(carouselLook(testContext(), slideOf(title)));

		// WHEN each look is worked out
		const ordinary = await lookOf("Walk before nine");

		// THEN only the link gives another look
		expect(await lookOf("Internationalise")).toBe(ordinary);
		expect(await lookOf("Read https://www.example.com/morning-walks-guide")).not.toBe(ordinary);
	});

	it("should not call the look changed when a long word can't be measured", async () => {
		// GIVEN a link, on a machine without Takumi
		const ports = fakePorts({ layoutDrawer: fakeLayoutDrawer({ unavailable: true }) });

		// WHEN the look is worked out
		const look = await run(
			carouselLook(testContext(), slideOf("https://www.example.com/morning-walks-guide")),
			ports,
		);

		// THEN it's one that never counts as changed
		expect(look).toBe("unavailable");
	});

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
