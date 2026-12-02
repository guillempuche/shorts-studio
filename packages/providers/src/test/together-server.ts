/**
 * A local stand-in for Together's transcription endpoint. Tests get fixed words, none, or a
 * refusal; run on its own (standalone.ts), it fills the uploaded audio's length with words.
 */

import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { answerIdentity, runStandalone, type Standalone } from "./standalone.ts";

export interface FakeTogether {
	readonly url: string;
	/** The Authorization header of each request, in order. */
	readonly authorizations: Array<string | undefined>;
	/** The `model` form field of each request, in order. */
	readonly models: Array<string | undefined>;
	readonly close: () => Promise<void>;
}

/** What Together's verbose_json returns for a short clip. */
export const FAKE_TRANSCRIPT = {
	language: "english",
	text: " Hello there.",
	words: [
		{ word: "Hello", start: 0, end: 0.4 },
		{ word: "there.", start: 0.5, end: 0.9 },
	],
};

const STEADY = { words: ["one", "two", "three", "four", "five", "six", "seven", "eight"] } as const;
const WORD_SEC = 0.3;
const PACE_SEC = 0.35;
const PAUSE_SEC = 0.6;

/**
 * Placeholder speech for `durationSec` of audio: a word every 0.35 s, and after every eighth a
 * full stop and a 0.6 s pause, so captions break at sentences and at pauses as they do for speech.
 */
export const steadyTranscript = (durationSec: number) => {
	const words: Array<{ word: string; start: number; end: number }> = [];
	let start = 0;
	while (start + WORD_SEC <= durationSec) {
		const index = words.length % STEADY.words.length;
		const endsSentence = index === STEADY.words.length - 1;
		words.push({
			word: `${STEADY.words[index]}${endsSentence ? "." : ""}`,
			start: Number(start.toFixed(3)),
			end: Number((start + WORD_SEC).toFixed(3)),
		});
		start += endsSentence ? WORD_SEC + PAUSE_SEC : PACE_SEC;
	}
	return { language: "english", text: words.map((w) => w.word).join(" "), words };
};

/** The audio's length in seconds, or undefined when ffprobe can't read it. */
const durationOf = (bytes: Uint8Array, uploads: string): number | undefined => {
	mkdirSync(uploads, { recursive: true });
	const dir = mkdtempSync(join(uploads, "upload-"));
	try {
		const file = join(dir, "audio");
		writeFileSync(file, bytes);
		const out = execFileSync(
			"ffprobe",
			["-v", "error", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1", file],
			{ encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
		);
		const seconds = Number.parseFloat(out.trim());
		return Number.isFinite(seconds) ? seconds : undefined;
	} catch {
		return undefined;
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
};

export const startFakeTogether = (
	options: {
		readonly status?: number;
		readonly noWords?: boolean;
		/** Answer with steady words over the upload's length instead of the fixed transcript. */
		readonly fitToAudio?: boolean;
		/** Where uploads are measured; the system's temporary folder unless given. */
		readonly uploads?: string;
		/** Set only when run on its own, to answer the sandbox's identity check. */
		readonly standalone?: Standalone;
	} = {},
): Promise<FakeTogether> => {
	const authorizations: FakeTogether["authorizations"] = [];
	const models: FakeTogether["models"] = [];

	const server: Server = createServer((req, res) => {
		if (answerIdentity(options.standalone, req, res)) return;
		// Read the whole upload as bytes before answering, as the real service does.
		const chunks: Array<Buffer> = [];
		req.on("data", (chunk: Buffer) => chunks.push(chunk));
		req.on("end", async () => {
			const reply = (status: number, body: unknown) => {
				res.writeHead(status, { "content-type": "application/json" });
				res.end(JSON.stringify(body));
			};
			const form = await new Response(Buffer.concat(chunks), {
				headers: { "content-type": req.headers["content-type"] ?? "" },
			})
				.formData()
				.catch(() => undefined);
			authorizations.push(req.headers.authorization);
			const model = form?.get("model");
			models.push(typeof model === "string" ? model : undefined);

			const ok = req.method === "POST" && req.url === "/v1/audio/transcriptions";
			const status = ok ? (options.status ?? 200) : 404;
			if (status !== 200) return reply(status, { error: "refused" });
			if (options.noWords) return reply(200, { ...FAKE_TRANSCRIPT, text: "", words: [] });
			if (!options.fitToAudio) return reply(200, FAKE_TRANSCRIPT);

			const file = form?.get("file");
			const duration =
				file instanceof Blob
					? durationOf(new Uint8Array(await file.arrayBuffer()), options.uploads ?? tmpdir())
					: undefined;
			if (duration === undefined)
				return reply(400, { error: "the upload isn't audio ffprobe can read" });
			reply(200, steadyTranscript(duration));
		});
	});

	return new Promise((resolve) => {
		server.listen(0, "127.0.0.1", () => {
			resolve({
				url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
				authorizations,
				models,
				close: () => new Promise((done) => server.close(() => done())),
			});
		});
	});
};

if (import.meta.url === `file://${process.argv[1]}`) {
	await runStandalone((standalone, { urlFile }) =>
		startFakeTogether({
			fitToAudio: true,
			standalone,
			// Beside the address file, so uploads stay in the sandbox, not the system's temp folder.
			...(urlFile === undefined ? {} : { uploads: join(dirname(urlFile), "tmp") }),
		}),
	);
}
