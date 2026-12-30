import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { price } from "@shorts-studio/domain/models";
import type { QueuedRequest } from "@shorts-studio/kernel";
import { ClipMaker } from "@shorts-studio/usecases/render/ports";
import { clipMakerContract } from "@shorts-studio/usecases/test/clip-maker.contract";
import { Effect } from "effect";
import { describe, expect, it, onTestFinished } from "vitest";
import { FAL_VIDEO_MODELS, falVideoLayer } from "./fal-video.ts";
import { closedUrl, providerContext, providerOf, runWithoutPauses } from "./test/context.ts";
import { type FakeFalOptions, startFakeFal } from "./test/fal-server.ts";

/** FAL's clip provider talking to `url`, with FAL_KEY set unless `secrets` says otherwise. */
const falVideoAt = (
	url: string,
	secrets: Readonly<Record<string, string>> = { FAL_KEY: "test-key" },
) => providerOf(ClipMaker, falVideoLayer, providerContext({ endpoints: { fal: url }, secrets }));

const withFakeFal = async (
	options: FakeFalOptions = {},
	secrets?: Readonly<Record<string, string>>,
) => {
	const fake = await startFakeFal(options);
	onTestFinished(() => fake.close());
	return { fake, fal: await falVideoAt(fake.url, secrets) };
};

/** A still and where its clip goes. */
const still = () => {
	const dir = mkdtempSync(join(tmpdir(), "fal-video-"));
	const image = join(dir, "still.jpg");
	writeFileSync(image, new Uint8Array([0xff, 0xd8, 0xff, 0xd9]));
	return { image, output: join(dir, "clip.mp4") };
};

/** How the fake FAL is set up for each of the contract's answers it can give. */
const fakeAnswering: Readonly<
	Record<"video" | "ended" | "gone" | "refused" | "unknown", FakeFalOptions>
> = {
	video: {},
	ended: { outcome: () => "ended" },
	gone: { outcome: () => "expired" },
	refused: { submitStatus: 403 },
	unknown: { submitStatus: 502 },
};

/** A request's video written to `output`, as a use case fetches it. */
const collect = (fal: ClipMaker["Service"], request: QueuedRequest, output: string) =>
	fal.result(request).pipe(Effect.flatMap((media) => fal.download(media, output)));

clipMakerContract("FAL", {
	make: async ({ answer, withKey }) => {
		if (answer === "unreachable") return falVideoAt(await closedUrl(), withKey ? undefined : {});
		const { fal } = await withFakeFal(fakeAnswering[answer], withKey ? undefined : {});
		return fal;
	},
});

describe("FAL's clip models", () => {
	it("should price a clip by the whole second it was asked for", () => {
		// GIVEN Kling 3.0 Standard, at $0.084 a second with its sound off
		const kling = FAL_VIDEO_MODELS["kling-v3-standard"];

		// WHEN a 4-second clip is priced
		const cost = price(kling, 4);

		// THEN it's 4 seconds' worth
		expect(cost.units).toBe(4);
		expect(cost.usd).toBeCloseTo(0.336);
	});
});

describe("FAL clip submit", () => {
	it.each([
		["kling-v3-standard", "start_image_url", "5"],
		["minimax-h3", "image_url", 5],
		["veo-3.1-fast", "image_url", "5s"],
	] as const)(
		"should send %s the still in its image field and the length as it writes one",
		async (name, imageField, duration) => {
			// GIVEN FAL and a still
			const { fake, fal } = await withFakeFal();
			const { image } = still();

			// WHEN a 5-second clip is submitted with that model
			await runWithoutPauses(
				fal.submit(FAL_VIDEO_MODELS[name], { image, prompt: "slow push in", seconds: 5 }),
			);

			// THEN FAL got the prompt, the still inline in that field, and the length its way
			const sent = fake.submits[0];
			expect(sent?.endpoint).toBe(FAL_VIDEO_MODELS[name].endpoint);
			expect(sent?.prompt).toBe("slow push in");
			expect(sent?.extra[imageField]).toBe("data:image/jpeg;base64,/9j/2Q==");
			expect(sent?.extra["duration"]).toBe(duration);
		},
	);

	it("should keep the length and prompt it was priced for, whatever a model's options say", async () => {
		// GIVEN a model added in config.json whose options ask for a longer clip of another prompt
		const { fake, fal } = await withFakeFal();
		const greedy = {
			...FAL_VIDEO_MODELS["kling-v3-standard"],
			options: { duration: "15", prompt: "something else", generate_audio: false },
		};

		// WHEN a 5-second clip is submitted with it
		await runWithoutPauses(
			fal.submit(greedy, { image: still().image, prompt: "slow push in", seconds: 5 }),
		);

		// THEN FAL was asked for the 5 seconds and the prompt the estimate was made for
		expect(fake.submits[0]?.extra["duration"]).toBe("5");
		expect(fake.submits[0]?.prompt).toBe("slow push in");
		// AND the other options still apply
		expect(fake.submits[0]?.extra["generate_audio"]).toBe(false);
	});
});

describe("FAL clip collect", () => {
	it("should stream the finished video into the file", async () => {
		// GIVEN a clip request FAL finishes after one more check
		const video = new Uint8Array(200_000).fill(7);
		const { fal } = await withFakeFal({ pollsBeforeDone: 1, video: () => video });
		const { image, output } = still();
		const request = await runWithoutPauses(
			fal.submit(FAL_VIDEO_MODELS["kling-v3-standard"], { image, prompt: "drift", seconds: 5 }),
		);

		// WHEN it's collected
		await runWithoutPauses(collect(fal, request, output));

		// THEN the file holds the video's bytes
		expect(new Uint8Array(readFileSync(output))).toEqual(video);
	});

	it("should fail as this machine's problem when the file can't be written", async () => {
		// GIVEN a finished clip request, and a folder that isn't there
		const { fal } = await withFakeFal();
		const { image } = still();
		const request = await runWithoutPauses(
			fal.submit(FAL_VIDEO_MODELS["kling-v3-standard"], { image, prompt: "drift", seconds: 5 }),
		);

		// WHEN it's collected into that folder
		const error = await runWithoutPauses(
			Effect.flip(collect(fal, request, join(tmpdir(), "no-such-folder-here", "clip.mp4"))),
		);

		// THEN it fails with failed, saying the paid video is fetched again without paying
		expect(error.code).toBe("failed");
		expect(error.fix).toContain("without paying");
	});
});
