// A local stand-in for FAL's queue API (submit → status → result → image or video download), so
// the FAL providers' tests and the verify skill run without a key or spending anything. It records
// each submit, which is how its tests check what was sent. An endpoint ending in `-to-video`
// answers with a video.
//
// Run on its own (`node packages/providers/src/test/fal-server.ts --url-file <file>`), its images
// are colour cards made by ffmpeg, a new hue per request, and its videos ffmpeg's test pattern for
// the length asked (see standalone.ts). A prompt containing `[flagged]` comes back as FAL returns
// an image its safety checker flagged: black, with `has_nsfw_concepts: [true]`. `GET /submits`
// lists what was sent, each data URI cut to its type and length, so a check can see which
// pictures went where without printing them.
//
// It answers as FAL documents its queue: 202 while a request waits or runs, 200 once it's
// COMPLETED, and a failed request COMPLETED with `error`, its result answering the model's error.
// A prompt marker picks how a request ends, for the verify skill's walk (`FAL_MARKS`):
//   [ended]      the model failed: status `error`, result 500 with `error_type` (FAL bills nothing)
//   [rejected]   result 422 `content_policy_violation` on the prompt, echoing it back
//   [cancelled]  result 499 `client_cancelled`
//   [expired]    status 404 `NOT_FOUND`, result 404: FAL no longer keeps it
//   [queued]     IN_QUEUE for good, its place falling to 1

import { execFileSync } from "node:child_process";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { IMAGE_SIZE } from "@shorts-studio/domain/manifest/image-size";
import { FRAME } from "@shorts-studio/domain/manifest/numbers";
import { answerIdentity, runStandalone, type Standalone } from "./standalone.ts";

export interface FakeFal {
	readonly url: string;
	/** Requests in the order they were submitted. */
	readonly submits: Array<{
		readonly endpoint: string;
		readonly authorization: string | undefined;
		readonly prompt: string;
		/** Undefined for a video. */
		readonly seed: number | undefined;
		readonly imageSize: { readonly width: number; readonly height: number } | undefined;
		/** Every other field of the request, such as the model's options. */
		readonly extra: Readonly<Record<string, unknown>>;
	}>;
	readonly close: () => Promise<void>;
}

export interface FakeFalOptions {
	/** How many status polls answer IN_PROGRESS before COMPLETED; read on every poll. */
	pollsBeforeDone?: number;
	/** Bytes served as the image for a request. */
	readonly image?: (prompt: string, index: number) => Uint8Array;
	/** Bytes served as the video for a request, asked for `duration` as sent (5, "5" or "5s"). */
	readonly video?: (duration: unknown, index: number) => Uint8Array;
	/**
	 * What an image result answers as `has_nsfw_concepts`, left out when undefined; `[false]`,
	 * as FAL answers for an image its safety checker passed, unless set.
	 */
	readonly nsfw?: (prompt: string, index: number) => unknown;
	/** How each request ends, from its prompt; it finishes with its media when undefined. */
	readonly outcome?: (prompt: string) => FalOutcome | undefined;
	/** HTTP status to answer every submit with instead of queueing it, to test refusals. */
	readonly submitStatus?: number;
	/** Set only when run on its own, to answer the sandbox's identity check. */
	readonly standalone?: Standalone;
}

const PLACEHOLDER = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);

/**
 * How a request can end besides with its media: the five the markers pick, and `hiccup` (its
 * result answers 503 from the queue itself, without an error on its status), `failed-hiccup`
 * (the same 503 after a status with an error), `no-media` (a 200 without media), `media-gone`
 * (its media answers 404), `media-forbidden` (403) and `media-busy` (503).
 */
export type FalOutcome =
	| "ended"
	| "rejected"
	| "cancelled"
	| "expired"
	| "queued"
	| "hiccup"
	| "failed-hiccup"
	| "no-media"
	| "media-gone"
	| "media-forbidden"
	| "media-busy";

/** The outcomes a prompt marker picks in the standalone fake, by marker. */
export const FAL_MARKS: Readonly<Record<string, FalOutcome>> = {
	"[ended]": "ended",
	"[rejected]": "rejected",
	"[cancelled]": "cancelled",
	"[expired]": "expired",
	"[queued]": "queued",
};

/** The outcome a prompt's marker picks, if it has one. */
export const outcomeOfMark = (prompt: string): FalOutcome | undefined =>
	Object.entries(FAL_MARKS).find(([mark]) => prompt.includes(mark))?.[1];

/** What FAL's status says about a finished request that failed: only failures carry `error`. */
const failedStatus: Partial<Record<FalOutcome, { error: string; error_type?: string }>> = {
	ended: { error: "Runner disconnected", error_type: "runner_disconnected" },
	rejected: { error: "The content could not be processed." },
	cancelled: { error: "Request cancelled", error_type: "client_cancelled" },
	"failed-hiccup": { error: "The content could not be processed." },
};

/** The result call's error reply for an outcome, in the shapes FAL documents. */
const resultError = (
	outcome: FalOutcome,
	prompt: string,
): { status: number; body: unknown } | undefined => {
	switch (outcome) {
		case "ended":
			return {
				status: 500,
				body: { detail: "Runner disconnected", error_type: "runner_disconnected" },
			};
		case "rejected":
			return {
				status: 422,
				body: {
					detail: [
						{
							loc: ["body", "prompt"],
							msg: "The content could not be processed because it contained material flagged by a content checker.",
							type: "content_policy_violation",
							url: "https://docs.fal.ai/errors#content_policy_violation",
							input: prompt,
						},
					],
				},
			};
		case "cancelled":
			return { status: 499, body: { detail: "Request cancelled", error_type: "client_cancelled" } };
		case "expired":
			return { status: 404, body: { detail: "Request not found" } };
		case "hiccup":
		case "failed-hiccup":
			return { status: 503, body: { detail: "Internal error" } };
		default:
			return undefined;
	}
};

export const startFakeFal = (options: FakeFalOptions = {}): Promise<FakeFal> => {
	const submits: FakeFal["submits"] = [];
	const polls = new Map<string, number>();
	const videoIds = new Set<string>();
	const prompts = new Map<string, { prompt: string; index: number; duration: unknown }>();
	const outcomeOf = (id: string) => {
		const prompt = prompts.get(id)?.prompt;
		return prompt === undefined ? undefined : options.outcome?.(prompt);
	};
	let base = "";
	const nsfwOf = options.nsfw ?? (() => [false]);

	const server: Server = createServer((req, res) => {
		if (answerIdentity(options.standalone, req, res)) return;
		const path = req.url ?? "/";
		const json = (status: number, body: unknown) => {
			res.writeHead(status, { "content-type": "application/json" });
			res.end(JSON.stringify(body));
		};
		if (req.method === "POST") {
			let body = "";
			req.on("data", (chunk) => {
				body += chunk;
			});
			req.on("end", () => {
				const { prompt, seed, image_size, ...extra } = JSON.parse(body) as {
					prompt: string;
					seed?: number;
					image_size?: { width: number; height: number };
					duration?: unknown;
				};
				if (options.submitStatus !== undefined) {
					return json(options.submitStatus, { detail: `Refused with ${options.submitStatus}` });
				}
				const id = `req-${submits.length + 1}`;
				if (path.endsWith("-to-video")) videoIds.add(id);
				submits.push({
					endpoint: path.slice(1),
					authorization: req.headers.authorization,
					prompt,
					seed,
					imageSize: image_size,
					extra,
				});
				prompts.set(id, { prompt, index: submits.length - 1, duration: extra.duration });
				json(200, {
					request_id: id,
					status_url: `${base}/requests/${id}/status`,
					response_url: `${base}/requests/${id}`,
				});
			});
			return;
		}
		if (req.method === "GET" && path === "/submits") {
			return json(200, submits.map(summaryOf));
		}
		const statusMatch = /^\/requests\/([^/]+)\/status$/.exec(path);
		if (statusMatch?.[1] !== undefined) {
			const id = statusMatch[1];
			const outcome = outcomeOf(id);
			if (outcome === "expired") return json(404, { status: "NOT_FOUND" });
			const count = (polls.get(id) ?? 0) + 1;
			polls.set(id, count);
			if (outcome === "queued") {
				return json(202, {
					status: "IN_QUEUE",
					request_id: id,
					queue_position: Math.max(1, 4 - count),
				});
			}
			if (count <= (options.pollsBeforeDone ?? 0)) {
				return json(202, { status: "IN_PROGRESS", request_id: id });
			}
			const failure = outcome === undefined ? undefined : failedStatus[outcome];
			return json(200, { status: "COMPLETED", request_id: id, ...failure });
		}
		const resultMatch = /^\/requests\/([^/]+)$/.exec(path);
		if (resultMatch?.[1] !== undefined) {
			const id = resultMatch[1];
			const outcome = outcomeOf(id);
			const error =
				outcome === undefined ? undefined : resultError(outcome, prompts.get(id)?.prompt ?? "");
			if (error !== undefined) return json(error.status, error.body);
			const media =
				outcome === "media-gone"
					? "gone"
					: outcome === "media-forbidden"
						? "forbidden"
						: outcome === "media-busy"
							? "busy"
							: id;
			if (videoIds.has(id)) {
				return json(200, {
					video: { url: outcome === "no-media" ? "" : `${base}/videos/${media}.mp4` },
				});
			}
			if (outcome === "no-media") return json(200, { images: [] });
			const request = prompts.get(id);
			const nsfw = request === undefined ? [false] : nsfwOf(request.prompt, request.index);
			return json(200, {
				images: [{ url: `${base}/images/${media}.jpg` }],
				...(nsfw === undefined ? {} : { has_nsfw_concepts: nsfw }),
			});
		}
		const videoMatch = /^\/videos\/([^/]+)\.mp4$/.exec(path);
		if (videoMatch?.[1] !== undefined) {
			// FAL's CDN keeps media for days, then answers 404.
			if (videoMatch[1] === "gone") return json(404, { detail: "Not found" });
			if (videoMatch[1] === "forbidden") return json(403, { detail: "Forbidden" });
			if (videoMatch[1] === "busy") return json(503, { detail: "Busy" });
			const request = prompts.get(videoMatch[1]);
			res.writeHead(200, { "content-type": "video/mp4" });
			res.end(
				request && options.video ? options.video(request.duration, request.index) : PLACEHOLDER,
			);
			return;
		}
		const imageMatch = /^\/images\/([^/]+)\.jpg$/.exec(path);
		if (imageMatch?.[1] !== undefined) {
			// FAL's CDN keeps media for days, then answers 404.
			if (imageMatch[1] === "gone") return json(404, { detail: "Not found" });
			if (imageMatch[1] === "forbidden") return json(403, { detail: "Forbidden" });
			if (imageMatch[1] === "busy") return json(503, { detail: "Busy" });
			const request = prompts.get(imageMatch[1]);
			res.writeHead(200, { "content-type": "image/jpeg" });
			res.end(
				request && options.image ? options.image(request.prompt, request.index) : PLACEHOLDER,
			);
			return;
		}
		json(404, { detail: "not found" });
	});

	return new Promise((resolve) => {
		server.listen(0, "127.0.0.1", () => {
			base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
			resolve({
				url: base,
				submits,
				close: () => new Promise((done) => server.close(() => done())),
			});
		});
	});
};

/** A data URI as its type and length: enough to tell pictures apart, without their bytes. */
const shortened = (value: unknown): unknown => {
	if (Array.isArray(value)) return value.map(shortened);
	if (typeof value !== "string" || !value.startsWith("data:")) return value;
	return `${value.slice(0, value.indexOf(",") + 1)}… (${value.length} characters)`;
};

/** A submit as `GET /submits` lists it, without its key or any picture's bytes. */
const summaryOf = ({ authorization: _key, extra, ...submit }: FakeFal["submits"][number]) => ({
	...submit,
	extra: Object.fromEntries(
		Object.entries(extra).map(([field, value]) => [field, shortened(value)]),
	),
});

/** What a prompt holds for the standalone fake to answer as a flagged image. */
export const FLAGGED_MARK = "[flagged]";

const isMarkedFlagged = (prompt: string): boolean => prompt.includes(FLAGGED_MARK);

/** One JPEG frame at `IMAGE_SIZE` from an ffmpeg lavfi source. */
const stillOf = (source: string): Uint8Array =>
	execFileSync("ffmpeg", [
		...["-hide_banner", "-loglevel", "error", "-f", "lavfi"],
		...["-i", `color=c=black:s=${IMAGE_SIZE.width}x${IMAGE_SIZE.height}${source}`],
		...["-frames:v", "1", "-f", "mjpeg", "pipe:1"],
	]);

/**
 * A card of soft colour waves at `IMAGE_SIZE`, from ffmpeg, a different hue per request; black for
 * a prompt marked flagged, as FAL returns an image its safety checker flagged.
 */
export const colourCard = (prompt: string, index: number): Uint8Array => {
	if (isMarkedFlagged(prompt)) return stillOf("");
	const hue = (index * 47) % 360;
	return stillOf(
		`,geq=r='128+100*sin(${hue}*PI/180+X/300)':g='128+100*sin(${hue}*PI/180+Y/300)':b='128+100*cos(${hue}*PI/180)'`,
	);
};

/** `has_nsfw_concepts` as FAL answers it: flagged for a prompt marked so. */
export const nsfwOfMark = (prompt: string): ReadonlyArray<boolean> => [isMarkedFlagged(prompt)];

/** ffmpeg's test pattern at the frame size, 30 fps, for the length a clip model was asked for. */
export const testPattern = (duration: unknown, _index: number): Uint8Array => {
	const seconds = Number.parseFloat(String(duration)) || 5;
	return execFileSync(
		"ffmpeg",
		[
			...["-hide_banner", "-loglevel", "error", "-f", "lavfi"],
			...["-i", `testsrc2=s=${FRAME.width}x${FRAME.height}:r=${FRAME.fps}:d=${seconds}`],
			...["-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p"],
			...["-movflags", "frag_keyframe+empty_moov", "-f", "mp4", "pipe:1"],
		],
		{ maxBuffer: 256 * 1024 * 1024 },
	);
};

if (import.meta.url === `file://${process.argv[1]}`) {
	await runStandalone((standalone) =>
		startFakeFal({
			image: colourCard,
			video: testPattern,
			nsfw: nsfwOfMark,
			outcome: outcomeOfMark,
			standalone,
		}),
	);
}
