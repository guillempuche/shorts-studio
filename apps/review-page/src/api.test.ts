// What the page makes of the server's answers when it sends something.

import { afterEach, describe, expect, it, vi } from "vitest";
import { NoAnswer, send } from "./api.ts";
import { askTheMac, Cancelled } from "./sign.ts";

describe("send", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it("should give the server's own reason when it refuses", async () => {
		// GIVEN a server that refuses with a reason
		const refusal = { message: "a post changed since you read it" };
		vi.stubGlobal("fetch", async () => Response.json(refusal, { status: 409 }));

		// WHEN something is sent
		const error = await send("POST /api/challenge", {}).catch((e: unknown) => e);

		// THEN the error is that reason, and not a missing answer
		expect(error).toMatchObject(refusal);
		expect(error).not.toBeInstanceOf(NoAnswer);
	});

	it.each([
		["closes the connection", () => Promise.reject(new TypeError("Failed to fetch"))],
		["stops with an empty 503", async () => new Response(null, { status: 503 })],
		["stops half way through its answer", async () => new Response('{"recorded":[{"post"')],
		["says it's done with no word on what", async () => new Response(null, { status: 200 })],
	])("should say there was no answer when the server %s", async (_, answer) => {
		// GIVEN a server that stops while it works
		vi.stubGlobal("fetch", answer);

		// WHEN something is sent
		// THEN the page can't tell whether it was recorded
		await expect(send("POST /api/challenge", {})).rejects.toBeInstanceOf(NoAnswer);
	});
});

describe("askTheMac", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	const ITEMS = [{ kind: "approve-script", post: "demo", version: "v1" }] as const;

	it("should send the batch under a fresh nonce, with nothing signed", async () => {
		// GIVEN a server that gives a nonce and records what the Mac's owner confirms
		const sent: Array<readonly [string, unknown]> = [];
		vi.stubGlobal("fetch", async (path: string, init: RequestInit) => {
			sent.push([path, JSON.parse(String(init.body))]);
			return Response.json(path === "api/challenge" ? { nonce: "n1" } : { recorded: [] });
		});

		// WHEN the page asks
		const receipt = await askTheMac(ITEMS, new AbortController().signal);

		// THEN it's the batch and its nonce
		expect(receipt).toEqual({ recorded: [] });
		expect(sent).toEqual([
			["api/challenge", {}],
			["api/confirm", { nonce: "n1", batch: JSON.stringify({ items: ITEMS }) }],
		]);
	});

	it("should say the page closed, and not that it may be recorded, when nothing was sent", async () => {
		// GIVEN a server that's gone
		vi.stubGlobal("fetch", () => Promise.reject(new TypeError("Failed to fetch")));

		// WHEN the page asks
		const error = await askTheMac(ITEMS, new AbortController().signal).catch((e: unknown) => e);

		// THEN the user learns where to get it again
		expect(error).not.toBeInstanceOf(NoAnswer);
		expect(error).toMatchObject({ message: expect.stringContaining("Ask for it again") });
	});

	it("should count as cancelled when the user closes the dialog while the Mac asks", async () => {
		// GIVEN a Mac nobody has answered yet
		const abort = new AbortController();
		vi.stubGlobal("fetch", (path: string, init: RequestInit) =>
			path === "api/challenge"
				? Promise.resolve(Response.json({ nonce: "n1" }))
				: new Promise((_, reject) => {
						init.signal?.addEventListener("abort", () => reject(init.signal?.reason));
						abort.abort();
					}),
		);

		// WHEN the dialog closes
		const asked = askTheMac(ITEMS, abort.signal);

		// THEN it isn't reported as a refusal or a lost answer
		await expect(asked).rejects.toBeInstanceOf(Cancelled);
	});
});
