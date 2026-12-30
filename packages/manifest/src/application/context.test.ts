import { describe, expect, it } from "vitest";
import { testContext } from "../test/context.ts";
import { defaultRenderSlots, renderSlots } from "./context.ts";

const GB = 1024 ** 3;

describe("defaultRenderSlots", () => {
	it("should give one slot per 4 GB left after the 4 GB kept back, when cores allow more", () => {
		// GIVEN 16 GB and 20 cores
		// WHEN the default is worked out
		// THEN memory holds it to (16 − 4) / 4 = 3, below the cores' 20 / 5 = 4
		expect(defaultRenderSlots(16 * GB, 20)).toEqual({ slots: 3, byMemory: 3, byCores: 4 });
	});

	it("should give one slot per 5 cores, when memory allows more", () => {
		// GIVEN 32 GB and 10 cores
		// WHEN the default is worked out
		// THEN the cores hold it to 2, below memory's 7
		expect(defaultRenderSlots(32 * GB, 10)).toEqual({ slots: 2, byMemory: 7, byCores: 2 });
	});

	it("should still give one slot to a machine too small for any", () => {
		// GIVEN 4 GB and 2 cores, and 2 GB in a container
		// WHEN the default is worked out
		// THEN there's one slot, so renders still run, one at a time
		expect(defaultRenderSlots(4 * GB, 2).slots).toBe(1);
		expect(defaultRenderSlots(2 * GB, 2).slots).toBe(1);
	});
});

describe("renderSlots", () => {
	it("should take render.slots over the default", () => {
		// GIVEN a machine whose default is 2, and render.slots set to 5
		const ctx = testContext({ config: { render: { slots: 5 } } });

		// WHEN the slots are counted
		// THEN render.slots decides
		expect(renderSlots(ctx)).toBe(5);
		expect(renderSlots(testContext())).toBe(2);
	});
});
