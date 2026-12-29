// What the page makes of the server's answers when it sends something.

import { afterEach, describe, expect, it, vi } from "vitest";
import { NoAnswer, send } from "./api.ts";

describe("send", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it("should give the server's own reason when it refuses", async () => {
		// GIVEN a server that refuses with a reason
		const refusal = { message: "a post changed since you read it" };
		vi.stubGlobal("fetch", async () => Response.json(refusal, { status: 409 }));

		// WHEN something is sent
		const error = await send("api/submit", {}).catch((e: unknown) => e);

		// THEN the error is that reason, and not a missing answer
		expect(error).toMatchObject(refusal);
		expect(error).not.toBeInstanceOf(NoAnswer);
	});

	it.each([
		["closes the connection", () => Promise.reject(new TypeError("Failed to fetch"))],
		["stops with an empty 503", async () => new Response(null, { status: 503 })],
	])("should say there was no answer when the server %s", async (_, answer) => {
		// GIVEN a server that stops while it works
		vi.stubGlobal("fetch", answer);

		// WHEN something is sent
		// THEN the page can't tell whether it was recorded
		await expect(send("api/submit", {})).rejects.toBeInstanceOf(NoAnswer);
	});
});
