import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { IMAGE_SIZE } from "@shorts-studio/domain/manifest/image-size";
import { imageAmount, type Model, price } from "@shorts-studio/domain/models";
import { avoidRouteOf } from "@shorts-studio/usecases/image-look";
import { ImageMaker } from "@shorts-studio/usecases/images/ports";
import type { QueuedRequest } from "@shorts-studio/usecases/ports";
import { imageMakerContract } from "@shorts-studio/usecases/test/image-maker.contract";
import { Effect, Layer, Schema } from "effect";
import { FetchHttpClient } from "effect/http";
import { describe, expect, it, onTestFinished } from "vitest";
import { ProviderEnv } from "./env.ts";
import { FAL_MODELS, falLayer } from "./fal.ts";
import { makeFalQueue } from "./fal-queue.ts";
import { closedUrl, providerContext, providerOf } from "./test/context.ts";
import { type FakeFalOptions, type FalOutcome, startFakeFal } from "./test/fal-server.ts";

/** FAL's provider talking to `url`, with FAL_KEY set unless `secrets` says otherwise. */
const falAt = (url: string, secrets: Readonly<Record<string, string>> = { FAL_KEY: "test-key" }) =>
	providerOf(ImageMaker, falLayer, providerContext({ endpoints: { fal: url }, secrets }));

/** FAL's provider talking to a local fake of FAL's queue. */
const withFakeFal = async (
	options: FakeFalOptions = {},
	secrets?: Readonly<Record<string, string>>,
) => {
	const fake = await startFakeFal(options);
	onTestFinished(() => fake.close());
	return { fake, fal: await falAt(fake.url, secrets) };
};

imageMakerContract("FAL", {
	make: async ({ answer, withKey }) => {
		if (answer === "unreachable") return falAt(await closedUrl(), withKey ? undefined : {});
		const { fal } = await withFakeFal(fakeAnswering[answer], withKey ? undefined : {});
		return fal;
	},
});

/** How the fake FAL is set up for each of the contract's answers it can give. */
const fakeAnswering: Readonly<
	Record<"image" | "flagged" | "ended" | "gone" | "refused" | "unknown", FakeFalOptions>
> = {
	image: {},
	flagged: { nsfw: () => [true] },
	ended: { outcome: () => "ended" },
	gone: { outcome: () => "expired" },
	refused: { submitStatus: 403 },
	unknown: { submitStatus: 502 },
};

/** A request's image as a use case fetches it: where it is, then its bytes. */
const collect = (fal: ImageMaker["Service"], request: QueuedRequest) =>
	fal
		.result(request)
		.pipe(
			Effect.flatMap((media) =>
				fal.download(media).pipe(Effect.map((bytes) => ({ bytes, flagged: media.flagged }))),
			),
		);

/** Submits an image with `prompt` to `fal`, then collects it. */
const submitAndCollect = (fal: ImageMaker["Service"], prompt = "a red door") =>
	fal
		.submit(schnell, { prompt, seed: 7, pictures: [] })
		.pipe(Effect.flatMap((request) => collect(fal, request)));

const schnell = FAL_MODELS["flux-schnell"];

/** A server that only records the requests it gets, standing in for an address that isn't FAL. */
const startListener = async () => {
	const requests: Array<string | undefined> = [];
	const server = createServer((req, res) => {
		requests.push(req.headers.authorization);
		res.end("{}");
	});
	await new Promise<void>((listening) => server.listen(0, "127.0.0.1", () => listening()));
	const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
	const close = () => new Promise<void>((closed) => server.close(() => closed()));
	onTestFinished(() => (server.listening ? close() : undefined));
	return { url, requests, close };
};

describe("FAL's own models", () => {
	it("should price each image by whole megapixels, as FAL bills them", async () => {
		// GIVEN FAL's models, and images of 1344×2400 (3.2 megapixels)
		const { fal } = await withFakeFal();
		const imagePrice = (name: string) => {
			const model = fal.models[name];
			return model === undefined ? undefined : price(model, imageAmount(model));
		};

		// WHEN one image is priced with each model
		// THEN each is billed as 4 megapixels
		expect(imagePrice("flux-schnell")?.units).toBe(4);
		expect(imagePrice("flux-schnell")?.usd).toBeCloseTo(4 * 0.003);
		expect(imagePrice("flux-dev")?.usd).toBeCloseTo(4 * 0.025);
	});
});

describe("FAL submit", () => {
	it("should send reference pictures inline, in the model's field, to its reference endpoint", async () => {
		// GIVEN FLUX 3.1, which takes pictures at its edit endpoint, and two JPEG pictures
		const { fake, fal } = await withFakeFal();
		const flux31 = FAL_MODELS["flux-3.1"];
		const pictures = [Uint8Array.of(0xff, 0xd8, 1), Uint8Array.of(0xff, 0xd8, 2)];

		// WHEN an image is submitted with them
		await Effect.runPromise(
			fal.submit(flux31, { prompt: "the woman in image 1", seed: 7, pictures }),
		);

		// THEN it goes to the edit endpoint, the pictures as JPEG data URIs in image_urls, in order,
		// with the model's 9:16 options
		const sent = fake.submits[0];
		expect(sent?.endpoint).toBe("blackforestlabs/flux-3.1/edit-image");
		expect(sent?.extra["image_urls"]).toEqual([
			`data:image/jpeg;base64,${Buffer.from(pictures[0] as Uint8Array).toString("base64")}`,
			`data:image/jpeg;base64,${Buffer.from(pictures[1] as Uint8Array).toString("base64")}`,
		]);
		expect(sent?.extra).toMatchObject({ aspect_ratio: "9:16", resolution: "2k" });
	});

	it("should make Nano Banana 3 the default, sending 9:16 at 2K to its own endpoint for each", async () => {
		// GIVEN FAL's provider and one JPEG picture
		const { fake, fal } = await withFakeFal();
		const model = FAL_MODELS[fal.defaultModel as keyof typeof FAL_MODELS];
		const picture = Uint8Array.of(0xff, 0xd8, 1);

		// WHEN the default model makes an image without pictures, then one with the picture
		await Effect.runPromise(fal.submit(model, { prompt: "a red door", seed: 7, pictures: [] }));
		await Effect.runPromise(fal.submit(model, { prompt: "image 1", seed: 7, pictures: [picture] }));

		// THEN it is nano-banana-3: text alone goes to google/nano-banana-3, pictures to its edit
		// endpoint, both asking for a 9:16 image at 2K
		expect(fal.defaultModel).toBe("nano-banana-3");
		expect(fake.submits.map((sent) => sent.endpoint)).toEqual([
			"google/nano-banana-3",
			"google/nano-banana-3/edit",
		]);
		for (const sent of fake.submits) {
			expect(sent.extra).toMatchObject({ aspect_ratio: "9:16", resolution: "2K" });
		}
	});

	it("should send a world's avoid list as exclusions to GPT Image and Nano Banana, and not to FLUX", () => {
		// GIVEN FAL's own image models
		// WHEN each one's avoid route is read
		const routes = Object.fromEntries(
			Object.entries(FAL_MODELS).map(([name, model]) => [name, avoidRouteOf(model as Model)]),
		);

		// THEN the models whose output follows exclusions get them, and the FLUX models get none
		expect(routes).toEqual({
			"flux-schnell": "omitted",
			"flux-dev": "omitted",
			"gpt-image-2.6": "exclude",
			"flux-3.1": "omitted",
			"nano-banana-2.1": "exclude",
			"nano-banana-3": "exclude",
		});
	});

	it("should let a check list what the fake was sent, pictures cut to their type and length", async () => {
		// GIVEN a request sent with one picture to the fake FAL
		const { fake, fal } = await withFakeFal();
		const picture = Uint8Array.of(0xff, 0xd8, 0xff);
		await Effect.runPromise(
			fal.submit(FAL_MODELS["flux-3.1"], { prompt: "p", seed: 1, pictures: [picture] }),
		);

		// WHEN its submits are listed
		const listed = (await (await fetch(`${fake.url}/submits`)).json()) as ReadonlyArray<{
			endpoint: string;
			authorization?: string;
			extra: Record<string, unknown>;
		}>;

		// THEN the picture shows as a JPEG data URI and its length, and the key isn't listed
		expect(listed[0]?.endpoint).toBe("blackforestlabs/flux-3.1/edit-image");
		expect(listed[0]?.extra["image_urls"]).toEqual(["data:image/jpeg;base64,… (27 characters)"]);
		expect(listed[0]).not.toHaveProperty("authorization");
	});

	it("should send a beat without pictures to the model's text-to-image endpoint", async () => {
		// GIVEN FLUX 3.1, which has an endpoint for each
		const { fake, fal } = await withFakeFal();

		// WHEN an image is submitted without pictures
		await Effect.runPromise(
			fal.submit(FAL_MODELS["flux-3.1"], { prompt: "a red door", seed: 7, pictures: [] }),
		);

		// THEN it goes to the text-to-image endpoint, with no picture field
		expect(fake.submits[0]?.endpoint).toBe("blackforestlabs/flux-3.1/text-to-image");
		expect(fake.submits[0]?.extra).not.toHaveProperty("image_urls");
	});

	it("should keep a config.json option from replacing the pictures", async () => {
		// GIVEN a model whose options set its picture field
		const { fake, fal } = await withFakeFal();
		const meddling: Model = {
			...FAL_MODELS["flux-3.1"],
			options: { ...FAL_MODELS["flux-3.1"].options, image_urls: "https://elsewhere.test/a.jpg" },
		};

		// WHEN an image is submitted with one picture
		await Effect.runPromise(
			fal.submit(meddling, { prompt: "p", seed: 1, pictures: [Uint8Array.of(0xff, 0xd8)] }),
		);

		// THEN the picture approved is what's sent
		expect(fake.submits[0]?.extra["image_urls"]).toEqual(["data:image/jpeg;base64,/9g="]);
	});

	it("should send the prompt, seed, image size and model's options to its endpoint with the key", async () => {
		// GIVEN FAL and a key
		const { fake, fal } = await withFakeFal();

		// WHEN a flux-schnell image is submitted
		const request = await Effect.runPromise(
			fal.submit(schnell, { prompt: "a red door", seed: 7, pictures: [] }),
		);

		// THEN FAL received the prompt, seed, image size and the model's steps on its endpoint,
		// with the key
		expect(fake.submits).toEqual([
			{
				endpoint: "fal-ai/flux/schnell",
				authorization: "Key test-key",
				prompt: "a red door",
				seed: 7,
				imageSize: IMAGE_SIZE,
				extra: {
					num_images: 1,
					num_inference_steps: 4,
					output_format: "jpeg",
					enable_safety_checker: true,
				},
			},
		]);
		// AND the request comes back with where to check on it
		expect(request).toEqual({
			requestId: "req-1",
			statusUrl: `${fake.url}/requests/req-1/status`,
			responseUrl: `${fake.url}/requests/req-1`,
		});
	});

	it("should report a refused connection as never sent, saying why", async () => {
		// GIVEN FAL at an address where nothing listens any more
		const fal = await falAt(await closedUrl());

		// WHEN an image is submitted
		const error = await Effect.runPromise(
			Effect.flip(fal.submit(schnell, { prompt: "a red door", seed: 7, pictures: [] })),
		);

		// THEN it is a provider failure that sent nothing, so the ledger frees it
		expect(error.code).toBe("provider");
		expect(error.reason._tag).toBe("NotSent");
		// AND it says why, so the user has something to go on
		expect(error.message).toContain("ECONNREFUSED");
	});

	it("should leave a connection dropped after sending as an unknown outcome", async () => {
		// GIVEN FAL that reads the request, then drops the connection without answering
		const server = createServer((req) => req.socket.destroy());
		await new Promise<void>((listening) => server.listen(0, "127.0.0.1", () => listening()));
		onTestFinished(() => new Promise<void>((closed) => server.close(() => closed())));
		const fal = await falAt(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);

		// WHEN an image is submitted
		const error = await Effect.runPromise(
			Effect.flip(fal.submit(schnell, { prompt: "a red door", seed: 7, pictures: [] })),
		);

		// THEN its outcome is unknown, so its cost stays counted
		expect(error.reason._tag).toBe("ProviderFailed");
		expect(error.fix).toContain("its cost stays counted");
	});

	it("should fail with missing-key, before sending anything, when FAL_KEY isn't set", async () => {
		// GIVEN FAL and no key
		const { fake, fal } = await withFakeFal({}, {});

		// WHEN an image is submitted
		const error = await Effect.runPromise(
			Effect.flip(fal.submit(schnell, { prompt: "a red door", seed: 7, pictures: [] })),
		);

		// THEN it says FAL_KEY isn't set
		expect(error.code).toBe("missing-key");
		expect(error.message).toContain("FAL_KEY");
		// AND nothing reached FAL
		expect(fake.submits).toHaveLength(0);
	});

	it("should send a model it doesn't ship to that model's endpoint, with its options", async () => {
		// GIVEN FAL, and a model added in config.json, with options of its own
		const { fake, fal } = await withFakeFal();
		const added: Model = {
			provider: "fal",
			job: "image",
			endpoint: "fal-ai/flux-pro/v1.1",
			billedBy: "megapixel",
			usdPerUnit: 0.04,
			roundUp: true,
			priceChecked: "2026-11-07",
			options: { safety_tolerance: "2" },
		};

		// WHEN an image is submitted with it
		await Effect.runPromise(fal.submit(added, { prompt: "a red door", seed: 7, pictures: [] }));

		// THEN FAL received it on that model's endpoint, with its options and no other model's
		expect(fake.submits[0]?.endpoint).toBe("fal-ai/flux-pro/v1.1");
		expect(fake.submits[0]?.extra["safety_tolerance"]).toBe("2");
		expect(fake.submits[0]?.extra).not.toHaveProperty("num_inference_steps");
	});

	it("should send the avoid list in the field a model names for its negative prompt", async () => {
		// GIVEN FAL, and a model added in config.json that takes a negative prompt
		const { fake, fal } = await withFakeFal();
		const negative: Model = { ...schnell, negativePrompt: "negative_prompt" };

		// WHEN an image is submitted with what to avoid, with that model and then with flux-schnell
		const ask = { prompt: "a red door", negativePrompt: "text, logos", seed: 7, pictures: [] };
		await Effect.runPromise(fal.submit(negative, ask));
		await Effect.runPromise(fal.submit(schnell, ask));

		// THEN the first request carries it in that field, and flux-schnell's carries none
		expect(fake.submits[0]?.extra["negative_prompt"]).toBe("text, logos");
		expect(fake.submits[1]?.extra).not.toHaveProperty("negative_prompt");
		expect(fake.submits[1]?.prompt).toBe("a red door");
	});

	it("should send the size, count, seed and prompt the estimate used, whatever a model's options say", async () => {
		// GIVEN FAL, and a model added in config.json whose options ask for four landscape images
		// of another prompt and seed
		const { fake, fal } = await withFakeFal();
		const greedy: Model = {
			...schnell,
			options: {
				num_images: 4,
				image_size: "landscape_16_9",
				seed: 1,
				prompt: "something else",
				output_format: "png",
			},
		};

		// WHEN an image is submitted with it
		await Effect.runPromise(fal.submit(greedy, { prompt: "a red door", seed: 7, pictures: [] }));

		// THEN FAL was asked for the one image, size, seed and prompt the estimate was made for
		expect(fake.submits[0]).toMatchObject({
			prompt: "a red door",
			seed: 7,
			imageSize: IMAGE_SIZE,
			extra: { num_images: 1 },
		});
		// AND options that don't change the bill still apply
		expect(fake.submits[0]?.extra["output_format"]).toBe("png");
	});
});

describe("FAL's fixes", () => {
	it.each([
		[401, "FAL refused the request, so nothing was counted.", "FAL_KEY"],
		[403, "FAL refused the request, so nothing was counted.", "spending limit"],
		[429, "FAL refused the request, so nothing was counted.", "queue for this model is full"],
		[502, "The outcome is unknown, so its cost stays counted.", "pays for a new request"],
	])(
		"should say whether an HTTP %i was counted, and what to do next",
		async (status, first, next) => {
			// GIVEN FAL answering every submit with that status
			const { fal } = await withFakeFal({ submitStatus: status });

			// WHEN an image is submitted
			const error = await Effect.runPromise(
				Effect.flip(fal.submit(schnell, { prompt: "a red door", seed: 7, pictures: [] })),
			);

			// THEN the fix starts by saying whether it was counted, then what to do
			expect(error.fix.slice(0, first.length)).toBe(first);
			expect(error.fix).toContain(next);
		},
	);

	it("should say a refused connection sent nothing, and to tell the user", async () => {
		// GIVEN FAL at an address where nothing listens any more
		const fal = await falAt(await closedUrl());

		// WHEN an image is submitted
		const error = await Effect.runPromise(
			Effect.flip(fal.submit(schnell, { prompt: "a red door", seed: 7, pictures: [] })),
		);

		// THEN the fix says nothing was counted, that FAL can't be reached, and to tell the user
		const first = "Nothing was sent, so nothing was counted.";
		expect(error.fix.slice(0, first.length)).toBe(first);
		expect(error.fix).toContain("FAL can't be reached");
		expect(error.fix).toContain("Tell the user");
	});
});

describe("FAL's outcomes", () => {
	/** FAL ending every request the way `outcome` says. */
	const endingAs = (outcome: FalOutcome) => withFakeFal({ outcome: () => outcome });

	it("should end a request FAL's model failed on, which FAL never bills", async () => {
		// GIVEN a request COMPLETED with an error, whose result answers 500 with an error_type
		const { fal } = await endingAs("ended");

		// WHEN its image is collected
		const error = await Effect.runPromise(Effect.flip(submitAndCollect(fal)));

		// THEN it ended without being billed, naming FAL's own reason
		expect(error.reason._tag).toBe("RequestEnded");
		expect(error.message).toContain("Runner disconnected (runner_disconnected)");
		expect(error.fix).toContain("nothing was counted");
	});

	it("should drop a request the model rejected, keeping it counted, without echoing the prompt", async () => {
		// GIVEN a request whose result answers 422 content_policy_violation, echoing the prompt
		const { fal } = await endingAs("rejected");

		// WHEN its image is collected
		const error = await Effect.runPromise(Effect.flip(submitAndCollect(fal, "a secret prompt")));

		// THEN it's gone and may have been billed
		expect(error.reason._tag).toBe("RequestGone");
		expect(error.fix).toMatch(/^Its cost stays counted\. FAL may bill a rejected request\./);
		expect(error.fix).toContain("rewrite the prompt");
		// AND the message gives the model's words and the field, not the prompt it echoed
		expect(error.message).toContain("prompt: The content could not be processed");
		expect(error.message).toContain("(content_policy_violation)");
		expect(error.message).not.toContain("a secret prompt");
	});

	it.each([
		["cancelled", "was cancelled"],
		["expired", "no longer has request"],
		["no-media", "returned no image"],
	] as const)("should drop a request that's %s and keep it counted", async (outcome, words) => {
		// GIVEN a request FAL ends that way
		const { fal } = await endingAs(outcome);

		// WHEN its image is collected
		const error = await Effect.runPromise(Effect.flip(submitAndCollect(fal)));

		// THEN it's gone, and may have been billed
		expect(error.reason._tag).toBe("RequestGone");
		expect(error.message).toContain(words);
		expect(error.fix).toMatch(/^Its cost stays counted/);
	});

	it("should keep a request whose result answers 503 after a clean finish, to check again within the hour", async () => {
		// GIVEN a request COMPLETED without an error, whose result FAL's queue answers 503
		const { fal } = await endingAs("hiccup");

		// WHEN its image is collected
		const error = await Effect.runPromise(Effect.flip(submitAndCollect(fal)));

		// THEN it stays resumable and counted, to be checked on again soon
		expect(error.reason._tag).toBe("ProviderFailed");
		expect(error.fix).toContain("its cost stays counted");
		expect(error.fix).toContain("within the hour");
	});

	it("should keep a request whose result answers 503 from the queue, even after a failed status", async () => {
		// GIVEN a request COMPLETED with an error, whose result read meets the queue's own 503
		const { fal } = await endingAs("failed-hiccup");

		// WHEN its image is collected
		const error = await Effect.runPromise(Effect.flip(submitAndCollect(fal)));

		// THEN it isn't freed: only the model's own answer says FAL billed nothing
		expect(error.reason._tag).toBe("ProviderFailed");
		expect(error.fix).toContain("within the hour");
	});

	it.each(["media-gone", "media-forbidden"] as const)(
		"should drop media FAL no longer serves (%s), and keep it counted",
		async (outcome) => {
			// GIVEN a request whose result points at media that answers 404, or 403 without a key sent
			const { fal } = await endingAs(outcome);
			const request = await Effect.runPromise(
				fal.submit(schnell, { prompt: "a red door", seed: 7, pictures: [] }),
			);
			const media = await Effect.runPromise(fal.result(request));

			// WHEN its image is downloaded
			const error = await Effect.runPromise(Effect.flip(fal.download(media)));

			// THEN it's gone, and may have been billed
			expect(error.reason._tag).toBe("RequestGone");
			expect(error.message).toContain(media.url);
		},
	);

	it("should keep media that fails to download for now, without naming the key it never sends", async () => {
		// GIVEN a request whose media answers 503
		const { fal } = await endingAs("media-busy");
		const request = await Effect.runPromise(
			fal.submit(schnell, { prompt: "a red door", seed: 7, pictures: [] }),
		);
		const media = await Effect.runPromise(fal.result(request));

		// WHEN its image is downloaded
		const error = await Effect.runPromise(Effect.flip(fal.download(media)));

		// THEN it stays resumable and counted, and the fix points at the connection, not FAL_KEY
		expect(error.reason._tag).toBe("ProviderFailed");
		expect(error.fix).toContain("downloads the same media without paying again");
		expect(error.fix).not.toContain("FAL_KEY");
	});

	it("should stop waiting on a queued request after its limit, resumable, naming its place", async () => {
		// GIVEN a request that stays IN_QUEUE, and a queue checked every 10 ms for at most 100 ms
		const fake = await startFakeFal({ outcome: () => "queued" });
		onTestFinished(() => fake.close());
		const logs: Array<string> = [];
		const ctx = providerContext({
			endpoints: { fal: fake.url },
			secrets: { FAL_KEY: "test-key" },
			log: (line) => logs.push(line),
		});
		const queue = makeFalQueue({ checkEvery: "10 millis" }).pipe(
			Effect.provide([Layer.succeed(ProviderEnv, ctx), FetchHttpClient.layer]),
		);

		// WHEN its result is waited for
		const error = await Effect.runPromise(
			Effect.flip(
				Effect.gen(function* () {
					const fal = yield* queue;
					const request = yield* fal.submit("fal-ai/flux/schnell", { prompt: "a red door" });
					return yield* fal.result(request, Schema.Unknown, "100 millis");
				}),
			),
		);

		// THEN it fails as resumable, still counted, naming the last place it was told. How many
		// checks fit in 100 ms depends on the machine, so the place is read from the log.
		const places = logs.map((line) => Number(/place (\d+)/.exec(line)?.[1]));
		const last = places.at(-1);
		expect(error.reason._tag).toBe("ProviderFailed");
		expect(error.message).toContain(`still IN_QUEUE after 100 millis (place ${last} in the queue)`);
		expect(error.fix).toContain("Check on it within the hour");
		// AND each change of place was logged once, from the first place down
		expect(places).toEqual([3, 2, 1].slice(0, places.length));
		expect(places.length).toBeGreaterThan(0);
	});
});

describe("FAL collect", () => {
	it("should wait until the request is done and return the image's bytes", async () => {
		// GIVEN a request FAL finishes after one more check
		const image = new Uint8Array([1, 2, 3, 4]);
		const { fal } = await withFakeFal({ pollsBeforeDone: 1, image: () => image });
		const request = await Effect.runPromise(
			fal.submit(schnell, { prompt: "a red door", seed: 7, pictures: [] }),
		);

		// WHEN its image is collected
		const collected = await Effect.runPromise(collect(fal, request));

		// THEN the image's bytes come back, not flagged
		expect(collected).toEqual({ bytes: image, flagged: false });
	});

	it("should return an image FAL's safety checker flagged, with the flag", async () => {
		// GIVEN a request whose image FAL flags, returning it black
		const black = new Uint8Array([0, 0, 0]);
		const { fal } = await withFakeFal({ nsfw: () => [true], image: () => black });
		const request = await Effect.runPromise(
			fal.submit(schnell, { prompt: "a red door", seed: 7, pictures: [] }),
		);

		// WHEN its image is collected
		const collected = await Effect.runPromise(collect(fal, request));

		// THEN the image still comes back, since it's paid for, flagged
		expect(collected).toEqual({ bytes: black, flagged: true });
	});

	it.each([
		["left out", undefined],
		["empty", []],
		["null", null],
		["a lone true, not a list", true],
		["a list of strings", ["true"]],
	])("should count an image as not flagged when has_nsfw_concepts is %s", async (_case, nsfw) => {
		// GIVEN a request whose result's has_nsfw_concepts isn't a list starting with true, as a
		// model added in config.json may answer
		const { fal } = await withFakeFal({ nsfw: () => nsfw });
		const request = await Effect.runPromise(
			fal.submit(schnell, { prompt: "a red door", seed: 7, pictures: [] }),
		);

		// WHEN its image is collected
		const collected = await Effect.runPromise(collect(fal, request));

		// THEN it comes back, not flagged, rather than failing after it was paid for
		expect(collected.flagged).toBe(false);
		expect(collected.bytes.length).toBeGreaterThan(0);
	});

	it("should leave a 404 that isn't FAL's own as an unknown outcome, with the HTTP status", async () => {
		// GIVEN a request whose status address answers a 404 that isn't FAL's NOT_FOUND, as a
		// proxy or another host would
		const { fake, fal } = await withFakeFal();
		const request = { requestId: "req-9", statusUrl: `${fake.url}/nope`, responseUrl: fake.url };

		// WHEN its image is collected
		const error = await Effect.runPromise(Effect.flip(collect(fal, request)));

		// THEN it is a provider failure but not a refusal: FAL took the job on, so it may have
		// billed it, and the reservation must stay counted
		expect(error.code).toBe("provider");
		expect(error.reason._tag).toBe("ProviderFailed");
		// AND it names the HTTP status and the method
		expect(error.message).toContain("HTTP 404 from GET");
	});

	it("should send the key only to FAL, even when post.json names another address", async () => {
		// GIVEN FAL, and a saved request whose status address a hand edit pointed elsewhere
		const { fake, fal } = await withFakeFal();
		const elsewhere = await startListener();
		const request = {
			requestId: "req-1",
			statusUrl: `${elsewhere.url}/requests/req-1/status`,
			responseUrl: `${fake.url}/requests/req-1`,
		};

		// WHEN its image is collected
		const error = await Effect.runPromise(Effect.flip(collect(fal, request)));

		// THEN it fails as a usage error naming the address
		expect(error.code).toBe("usage");
		expect(error.message).toContain(elsewhere.url);
		// AND nothing, and so no key, was sent to that address
		expect(elsewhere.requests).toHaveLength(0);
	});

	it("should fail with missing-key when FAL_KEY isn't set", async () => {
		// GIVEN a request saved earlier, and no key now
		const { fake, fal } = await withFakeFal({}, {});
		const request = {
			requestId: "req-1",
			statusUrl: `${fake.url}/requests/req-1/status`,
			responseUrl: `${fake.url}/requests/req-1`,
		};

		// WHEN its image is collected
		const error = await Effect.runPromise(Effect.flip(collect(fal, request)));

		// THEN it says FAL_KEY isn't set
		expect(error.code).toBe("missing-key");
	});
});
