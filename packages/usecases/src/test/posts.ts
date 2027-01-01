// Posts seeded at a given stage, as if the commands that record each step had already run.

import { mkdirSync, rmdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { hashBytes, hashOf } from "@shorts-studio/kernel";
import type { Context } from "@shorts-studio/manifest";
import { approvalOf, mapBeats, type Post, postDir, updatePost } from "@shorts-studio/manifest";
import { type PostFields, seedPost } from "@shorts-studio/manifest/test";
import { Effect, Result } from "effect";
import { hasHints, knownHintsOf, NO_HINTS } from "../draft-hints.ts";
import { draftInputHash, draftLook } from "../render/freshness.ts";
import { LayoutDrawer, Renderer, ShippedFonts } from "../render/ports.ts";
import { planInputHash } from "../story/freshness.ts";
import { fakeLayoutDrawer, sharedShippedFonts } from "./fonts.ts";
import { type FakeRenderer, fakeRenderer } from "./renderer.ts";

export { handEdit, type PostFields, seedPost } from "@shorts-studio/manifest/test";

/** These fields with the script approved as they stand, as `script approve` records it. */
export const approvedAsIs = (fields: PostFields): PostFields => {
	// Blank required fields, since `approvalOf` reads only the script, audio and beats.
	const post: Post = { manifestVersion: 1, slug: "", createdAt: "", revision: 1, ...fields };
	return post.script === undefined
		? fields
		: { ...fields, script: { ...post.script, ...approvalOf(post) } };
};

/** Approves the post as it now stands, as `script approve` records it. */
export const approveAsIs = (ctx: Context, slug: string): Promise<Post> =>
	Effect.runPromise(
		updatePost(ctx, slug, "test", (post) =>
			Effect.succeed(
				post.script === undefined
					? post
					: { ...post, script: { ...post.script, ...approvalOf(post) } },
			),
		),
	);

/**
 * `seedPost` with `text` as its saved script, script.md and its hash alike, as `script set` leaves
 * them: the review page takes an approval only of the text it shows.
 */
export const seedWithScript = async (
	ctx: Context,
	slug: string,
	{ script, ...fields }: PostFields = {},
	text = "The story.\n",
): Promise<Post> => {
	const post = await seedPost(ctx, slug, {
		...fields,
		script: { ...script, file: "script.md", hash: hashOf(text) },
	});
	writeFileSync(join(postDir(ctx, slug), "script.md"), text);
	return post;
};

/** An approved script and two beats with prompts and no images: ready for `image generate`. */
export const readyForImages = (): PostFields =>
	approvedAsIs({
		script: { file: "script.md", hash: "s" },
		beats: {
			inputHash: "b",
			items: [
				{ index: 0, start: 0, end: 2, text: "one", prompt: "a red door" },
				{ index: 1, start: 2, end: 4, text: "two", prompt: "a blue sky" },
			],
		},
	});

const generatedImage = (index: number) => ({
	file: `images/beat-0${index}.jpg`,
	hash: `i${index}`,
	inputHash: `h${index}`,
	provider: "fake-images",
	model: "fake-fast",
	seed: 1,
	source: "generated" as const,
});

/** Your own speech audio, its transcript, two beats with images and a draft waiting for review. */
export const withDraft = (draftHash = "d1"): PostFields =>
	approvedAsIs({
		script: { file: "script.md", hash: "s" },
		audio: {
			file: "audio/audio.m4a",
			hash: "a",
			origin: "mine",
			kind: "speech",
			durationSec: 4,
			source: "recording.m4a",
		},
		transcript: {
			file: "transcript.json",
			hash: "t",
			inputHash: "ti",
			provider: "fake-transcriber",
			model: "fake-whisper",
			language: "en",
		},
		beats: {
			inputHash: "b",
			items: [
				{ index: 0, start: 0, end: 2, text: "one", prompt: "a door", image: generatedImage(0) },
				{ index: 1, start: 2, end: 4, text: "two", prompt: "a sky", image: generatedImage(1) },
			],
		},
		draft: {
			file: "draft.mp4",
			hash: draftHash,
			inputHash: "x",
			rendererVersion: 1,
			durationSec: 4,
		},
	});

/** These fields with their audio `durationSec` long, to seed before anything is made from it. */
export const lastingAudio = (fields: PostFields, durationSec: number): PostFields =>
	fields.audio === undefined ? fields : { ...fields, audio: { ...fields.audio, durationSec } };

/** `ctx` whose user says yes, once `change` has run while the question was open. */
export const whileAsked = (ctx: Context, change: () => Promise<unknown>): Context => ({
	...ctx,
	confirmDecision: () =>
		Effect.promise(async () => {
			await change();
			return "yes" as const;
		}),
});

/** Writes `file` in the post's folder, empty unless `content` is given, so it counts as there. */
const placeFile = (ctx: Context, slug: string, file: string, content = "") => {
	const path = join(postDir(ctx, slug), file);
	mkdirSync(dirname(path), { recursive: true });
	writeFileSync(path, content);
};

/** `post` with its draft's file holding `content`, under its real hash. A review of the draft keeps counting. */
const withDraftFile = (ctx: Context, post: Post, content: string): Post => {
	const { draft, review } = post;
	if (draft === undefined) return post;
	placeFile(ctx, post.slug, draft.file, content);
	const hash = hashBytes(Buffer.from(content));
	return {
		...post,
		draft: { ...draft, hash },
		...(review?.draftHash === draft.hash ? { review: { ...review, draftHash: hash } } : {}),
	};
};

/** Gives the post's draft a file holding `content`, recorded under its hash as `draft render` does. */
export const placeDraft = (ctx: Context, slug: string, content: string): Promise<Post> =>
	Effect.runPromise(
		updatePost(ctx, slug, "test", (post) => Effect.succeed(withDraftFile(ctx, post, content))),
	);

/**
 * Makes writing post.json fail, until the function it returns is called: a folder is where its new
 * version is written before the rename.
 */
export const blockManifest = (ctx: Context, slug: string): (() => void) => {
	const blocked = join(postDir(ctx, slug), `post.json.${process.pid}.tmp`);
	mkdirSync(blocked);
	return () => rmdirSync(blocked);
};

/**
 * Creates a post with these fields whose every output counts as up to date: each records what it
 * was made from, as the commands that make them would, and each image's, clip's and the draft's
 * file is there, the draft's under its real hash. A review in `fields` keeps counting.
 */
export const seedUpToDate = async (
	ctx: Context,
	slug: string,
	fields: PostFields = {},
	/** What rendered the draft, which sets its look. */
	renderer: FakeRenderer = fakeRenderer(),
): Promise<Post> => {
	await seedPost(ctx, slug, fields);
	return Effect.runPromise(
		updatePost(ctx, slug, "test", (post): Effect.Effect<Post> => {
			const transcript =
				post.transcript === undefined || post.audio === undefined
					? post.transcript
					: { ...post.transcript, audioHash: post.audio.hash };

			// Each image records its beat's prompt, and the beat keeps the seed it was made with.
			const withImages = mapBeats({ ...post, ...(transcript && { transcript }) }, (beat) =>
				beat.image === undefined
					? beat
					: {
							...beat,
							seed: beat.image.seed,
							image: {
								...beat.image,
								...(beat.prompt === undefined ? {} : { prompt: beat.prompt }),
							},
						},
			);

			const sourceHash = planInputHash(withImages);
			const planned = withDraftFile(
				ctx,
				withImages.beats === undefined || sourceHash === undefined
					? withImages
					: { ...withImages, beats: { ...withImages.beats, sourceHash } },
				"",
			);

			for (const beat of planned.beats?.items ?? []) {
				if (beat.image !== undefined) placeFile(ctx, slug, beat.image.file);
				if (beat.clip !== undefined) placeFile(ctx, slug, beat.clip.file);
			}

			const draft = planned.draft;
			if (draft === undefined) return Effect.succeed(planned);
			return Effect.gen(function* () {
				const hints = Result.getOrElse(yield* knownHintsOf(ctx, planned), () => NO_HINTS);
				const inputHash = draftInputHash(planned, renderer.videoVersion, hints);
				const look = yield* draftLook(ctx, planned).pipe(
					Effect.provideService(Renderer, renderer),
					Effect.provideService(LayoutDrawer, fakeLayoutDrawer()),
					Effect.provideService(ShippedFonts, sharedShippedFonts),
				);
				return {
					...planned,
					draft: {
						...draft,
						inputHash,
						rendererVersion: renderer.videoVersion,
						look,
						...(hasHints(hints) ? { hinted: true as const } : {}),
					},
				};
			});
		}),
	);
};
