// A local stand-in for ElevenLabs (text to speech, the shared voice library, adding a voice, and
// music), so its provider's tests and the verify skill run without a key or spending anything.
// It records each paid request, which is how its tests check what was sent.
//
// Run on its own (`node packages/providers/src/test/elevenlabs-server.ts --url-file <file>`), its
// speech is a tone as long as the text would take to say, and its music a click track at
// 120 BPM, so beats can be found on it (see standalone.ts).
//
// It fails on cue with the error bodies ElevenLabs documents (`ELEVENLABS_FAILURES`), for the
// verify skill's walk: a voice id `fails-<code>` for speech, a word `fails-<code>` in a music
// prompt, or a search for `fails-<code>`. Never a marker in the spoken text: square brackets
// there are ElevenLabs' own audio tags. `json-200` answers a paid call with JSON, status 200;
// `empty-200` with no bytes.

import { execFileSync } from "node:child_process";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { answerIdentity, runStandalone, type Standalone } from "./standalone.ts";

export interface FakeElevenLabs {
	readonly url: string;
	/** Paid requests in the order they came: speech and music. */
	readonly requests: Array<{
		readonly path: string;
		readonly key: string | undefined;
		readonly body: Readonly<Record<string, unknown>>;
	}>;
	readonly close: () => Promise<void>;
}

export interface FakeElevenLabsOptions {
	/** HTTP status to answer every paid request with, to test refusals. */
	readonly status?: number;
	/** The failure every call answers with, by its code in `ELEVENLABS_FAILURES`. */
	readonly failure?: string;
	/** The content type paid audio comes back with; `audio/mpeg` unless set. */
	readonly contentType?: string;
	/** The shared voices a search finds, in place of the fake's own. */
	readonly voices?: ReadonlyArray<Readonly<Record<string, unknown>>>;
	/** The audio for a request, from what it asked for. */
	readonly audio?: (path: string, body: Readonly<Record<string, unknown>>) => Uint8Array;
	readonly standalone?: Standalone;
}

const PLACEHOLDER = new Uint8Array([0x49, 0x44, 0x33, 0x04]);

/** An error body as ElevenLabs documents it, with `code` also under its older name, `status`. */
const detailOf = (code: string, message: string, extra: Record<string, unknown> = {}) => ({
	detail: {
		type: "error",
		code,
		message,
		status: code,
		request_id: "fake-request-1",
		param: null,
		...extra,
	},
});

/** The failures the fake answers on cue, by code: the HTTP status and the body ElevenLabs sends. */
export const ELEVENLABS_FAILURES: Readonly<Record<string, { status: number; body: unknown }>> = {
	invalid_api_key: {
		status: 401,
		body: detailOf("invalid_api_key", "The provided API key is invalid."),
	},
	// Reported in the field for a key scoped without the endpoint: the older `status` only.
	missing_permissions: {
		status: 401,
		body: {
			detail: {
				status: "missing_permissions",
				message: "The API key you used is missing the permission needed to execute this operation.",
			},
		},
	},
	insufficient_permissions: {
		status: 403,
		body: detailOf(
			"insufficient_permissions",
			"You do not have the required permissions for this action.",
		),
	},
	feature_not_available: {
		status: 403,
		body: detailOf("feature_not_available", "This feature is not available on your current plan."),
	},
	insufficient_credits: {
		status: 402,
		body: detailOf(
			"insufficient_credits",
			"Your account does not have enough credits for this operation.",
		),
	},
	voice_not_found: {
		status: 404,
		body: detailOf("voice_not_found", "A voice with that id was not found."),
	},
	rate_limit_exceeded: { status: 429, body: detailOf("rate_limit_exceeded", "Too many requests.") },
	concurrent_limit_exceeded: {
		status: 429,
		body: detailOf("concurrent_limit_exceeded", "Maximum number of concurrent requests exceeded."),
	},
	system_busy: { status: 429, body: detailOf("system_busy", "The system is currently busy.") },
	daily_generation_limit_reached: {
		status: 429,
		body: detailOf(
			"daily_generation_limit_reached",
			"You have reached the daily generation limit.",
		),
	},
	bad_prompt: {
		status: 400,
		body: {
			detail: {
				status: "bad_prompt",
				message: "The prompt names a copyrighted work.",
				data: { prompt_suggestion: "An upbeat indie pop track with bright guitars" },
			},
		},
	},
	validation: {
		status: 422,
		body: { detail: [{ loc: ["body", "text"], msg: "Field required", type: "missing" }] },
	},
};

/** The failure a cue asks for: a `fails-<code>` word in `text`. */
export const failureOfCue = (text: string | null | undefined): string | undefined =>
	/\bfails-([a-z0-9_-]+)/u.exec(text ?? "")?.[1];

const VOICES = [
	{
		voice_id: "v-deep",
		public_owner_id: "owner-1",
		name: "Deep narrator",
		language: "en",
		verified_languages: [{ language: "ca" }, { language: "es" }],
		gender: "male",
		accent: "neutral",
		descriptive: "warm",
		use_case: "narrative_story",
		preview_url: "https://voices.example/deep.mp3",
		is_added_by_user: false,
	},
	{
		voice_id: "v-bright",
		name: "Bright young",
		language: "en",
		gender: "female",
		descriptive: "playful",
		preview_url: null,
		is_added_by_user: true,
	},
];

export const startFakeElevenLabs = (
	options: FakeElevenLabsOptions = {},
): Promise<FakeElevenLabs> => {
	const requests: FakeElevenLabs["requests"] = [];
	const server: Server = createServer((req, res) => {
		if (answerIdentity(options.standalone, req, res)) return;
		const url = new URL(req.url ?? "/", "http://fake");
		const json = (status: number, body: unknown) => {
			res.writeHead(status, { "content-type": "application/json" });
			res.end(JSON.stringify(body));
		};
		const failWith = (code: string | undefined): boolean => {
			if (code === "json-200") {
				json(200, detailOf("unexpected", "Not audio."));
				return true;
			}
			if (code === "empty-200") {
				res.writeHead(200, { "content-type": "audio/mpeg" });
				res.end();
				return true;
			}
			const failure = code === undefined ? undefined : ELEVENLABS_FAILURES[code];
			if (failure === undefined) return false;
			json(failure.status, failure.body);
			return true;
		};
		if (req.method === "GET" && url.pathname === "/v1/shared-voices") {
			if (failWith(options.failure ?? failureOfCue(url.searchParams.get("search")))) return;
			const language = url.searchParams.get("language");
			const size = Number(url.searchParams.get("page_size") ?? 30);
			const voices =
				options.voices ??
				VOICES.filter(
					(voice) =>
						language === null ||
						voice.language === language ||
						(voice.verified_languages ?? []).some((v) => v.language === language),
				);
			return json(200, { voices: voices.slice(0, size), has_more: false });
		}
		let raw = "";
		req.on("data", (chunk) => {
			raw += chunk;
		});
		req.on("end", () => {
			const body = (raw === "" ? {} : JSON.parse(raw)) as Record<string, unknown>;
			const added = /^\/v1\/voices\/add\/[^/]+\/([^/]+)$/u.exec(url.pathname);
			if (req.method === "POST" && added?.[1] !== undefined) {
				if (failWith(options.failure ?? failureOfCue(added[1]))) return;
				return json(200, { voice_id: `${added[1]}-added` });
			}
			const paid = url.pathname.startsWith("/v1/text-to-speech/") || url.pathname === "/v1/music";
			if (req.method !== "POST" || !paid) return json(404, { detail: "not found" });
			requests.push({
				path: url.pathname,
				key: req.headers["xi-api-key"] as string | undefined,
				body,
			});
			if (options.status !== undefined) return json(options.status, { detail: "not taken" });
			const cue =
				url.pathname === "/v1/music"
					? failureOfCue(String(body["prompt"] ?? ""))
					: failureOfCue(decodeURIComponent(url.pathname.slice("/v1/text-to-speech/".length)));
			if (failWith(options.failure ?? cue)) return;
			res.writeHead(200, { "content-type": options.contentType ?? "audio/mpeg" });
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

/** An MP3 from ffmpeg's `source`, `seconds` long. */
const mp3Of = (source: string, seconds: number): Uint8Array =>
	execFileSync("ffmpeg", [
		...[
			"-hide_banner",
			"-loglevel",
			"error",
			"-f",
			"lavfi",
			"-i",
			source,
			"-t",
			seconds.toFixed(2),
		],
		...["-c:a", "libmp3lame", "-b:a", "128k", "-f", "mp3", "pipe:1"],
	]);

/** Speech as a tone, at about 15 characters a second; music as a click track at 120 BPM. */
export const toneOrClicks = (path: string, body: Readonly<Record<string, unknown>>): Uint8Array =>
	path === "/v1/music"
		? mp3Of(
				"aevalsrc='if(lt(mod(t,0.5),0.01),sin(2*PI*1000*t),0)':s=44100",
				Number(body["music_length_ms"] ?? 10000) / 1000,
			)
		: mp3Of("sine=f=220:sample_rate=44100", Math.max(0.5, String(body["text"] ?? "").length / 15));

if (import.meta.url === `file://${process.argv[1]}`) {
	await runStandalone((standalone) => startFakeElevenLabs({ audio: toneOrClicks, standalone }));
}
