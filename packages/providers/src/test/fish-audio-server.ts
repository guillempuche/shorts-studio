// A local stand-in for Fish Audio (text to speech and its public voice library), so its
// provider's tests and the verify skill run without a key or spending anything. It records each
// paid request, which is how its tests check what was sent.
//
// Run on its own (`node packages/providers/src/test/fish-audio-server.ts --url-file <file>`), its
// speech is a tone as long as the text would take to say (see standalone.ts).

import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { toneOrClicks } from "./elevenlabs-server.ts";
import { answerIdentity, runStandalone, type Standalone } from "./standalone.ts";

export interface FakeFish {
	readonly url: string;
	readonly requests: Array<{
		readonly model: string | undefined;
		readonly authorization: string | undefined;
		readonly body: Readonly<Record<string, unknown>>;
	}>;
	readonly close: () => Promise<void>;
}

export interface FakeFishOptions {
	/** HTTP status to answer every paid request with, to test refusals. */
	readonly status?: number;
	readonly audio?: (path: string, body: Readonly<Record<string, unknown>>) => Uint8Array;
	readonly standalone?: Standalone;
}

const PLACEHOLDER = new Uint8Array([0x49, 0x44, 0x33, 0x04]);

const VOICES = [
	{
		_id: "fish-warm",
		title: "Warm narrator",
		languages: ["en", "es"],
		tags: ["warm"],
		samples: [{ audio: "https://voices.example/warm.mp3" }],
	},
	{ _id: "fish-calm", title: "Calm teacher", languages: ["ca"], tags: ["calm"], samples: [] },
];

export const startFakeFish = (options: FakeFishOptions = {}): Promise<FakeFish> => {
	const requests: FakeFish["requests"] = [];
	const server: Server = createServer((req, res) => {
		if (answerIdentity(options.standalone, req, res)) return;
		const url = new URL(req.url ?? "/", "http://fake");
		const json = (status: number, body: unknown) => {
			res.writeHead(status, { "content-type": "application/json" });
			res.end(JSON.stringify(body));
		};
		if (req.method === "GET" && url.pathname === "/model") {
			const language = url.searchParams.get("language");
			const items = VOICES.filter(
				(voice) => language === null || voice.languages.includes(language),
			);
			return json(200, { total: items.length, items, has_more: false });
		}
		let raw = "";
		req.on("data", (chunk) => {
			raw += chunk;
		});
		req.on("end", () => {
			if (req.method !== "POST" || url.pathname !== "/v1/tts")
				return json(404, { detail: "not found" });
			const body = (raw === "" ? {} : JSON.parse(raw)) as Record<string, unknown>;
			requests.push({
				model: req.headers["model"] as string | undefined,
				authorization: req.headers.authorization,
				body,
			});
			if (options.status !== undefined) return json(options.status, { detail: "not taken" });
			res.writeHead(200, { "content-type": "audio/mpeg" });
			res.end(options.audio?.(url.pathname, body) ?? PLACEHOLDER);
		});
	});
	return new Promise((resolve) => {
		server.listen(0, "127.0.0.1", () => {
			resolve({
				url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
				requests,
				close: () => new Promise((done) => server.close(() => done())),
			});
		});
	});
};

if (import.meta.url === `file://${process.argv[1]}`) {
	await runStandalone((standalone) => startFakeFish({ audio: toneOrClicks, standalone }));
}
