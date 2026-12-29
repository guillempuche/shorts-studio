import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { type Beat, mapBeats, type Post } from "@shorts-studio/domain/post";
import { hashOf } from "@shorts-studio/kernel";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import type { Context } from "./context.ts";
import { type BeatHints, beatHintsOf, hasHints, NO_HINTS } from "./draft-hints.ts";
import { imageInputHash } from "./images/freshness.ts";
import { seedOf } from "./manifest/beat-seed.ts";
import { freshnessOf, UP_TO_DATE } from "./manifest/freshness.ts";
import { postDir } from "./post-store.ts";
import { draftInputHash, draftLook, legacyDraftInputHash } from "./render/freshness.ts";
import { LayoutDrawer, Renderer, ShippedFonts } from "./render/ports.ts";
import { planInputHash, recutInputHash } from "./story/freshness.ts";
import { beatClip } from "./test/clip-tools.ts";
import { testContext } from "./test/context.ts";
import { run } from "./test/fakes.ts";
import { fakeLayoutDrawer, sharedShippedFonts } from "./test/fonts.ts";
import { seedUpToDate, withDraft } from "./test/posts.ts";
import { fakeRenderer } from "./test/renderer.ts";
import { seedWorld } from "./test/worlds.ts";
import { worldFile } from "./world-files.ts";

const SLUG = "2026-11-04-fresh";
const RENDERER = fakeRenderer().videoVersion;

/** The look the fake renderer draws `p` with under `ctx`'s settings. */
const lookOf = (ctx: Context, p: Post) =>
	Effect.runSync(
		draftLook(ctx, p).pipe(
			Effect.provideService(Renderer, fakeRenderer()),
			Effect.provideService(LayoutDrawer, fakeLayoutDrawer()),
			Effect.provideService(ShippedFonts, sharedShippedFonts),
		),
	);

const audio = (hash = "a1", kind: "speech" | "music" = "speech") => ({
	file: "audio/audio.m4a",
	hash,
	origin: "mine" as const,
	kind,
	durationSec: 4,
	source: "voice.m4a",
});

const transcript = (fields: { audioHash?: string; inputHash?: string; hash?: string } = {}) => ({
	file: "transcript.json",
	hash: fields.hash ?? "t1",
	inputHash: fields.inputHash ?? "made-elsewhere",
	provider: "fake-transcriber",
	model: "whisper",
	language: "es",
	...(fields.audioHash === undefined ? {} : { audioHash: fields.audioHash }),
});

const post = (fields: Partial<Post> = {}): Post => ({
	manifestVersion: 1,
	slug: SLUG,
	createdAt: "2026-11-04T09:00:00.000Z",
	revision: 1,
	...fields,
});

const beat = (index: number, fields: Partial<Beat> = {}): Beat => ({
	index,
	start: index * 2,
	end: index * 2 + 2,
	text: `beat ${index}`,
	prompt: `prompt ${index}`,
	...fields,
});

/** A speech post whose transcript and beats were cut from its audio, as this version records. */
const planned = (items: ReadonlyArray<Beat>): Post => {
	const base = post({ audio: audio(), transcript: transcript({ audioHash: "a1" }) });
	const plan = planInputHash(base) ?? "";
	return { ...base, beats: { inputHash: plan, sourceHash: plan, items } };
};

/** Writes `file` in the post's folder, so it counts as there. */
const touch = (ctx: Context, file: string) => {
	const path = join(postDir(ctx, SLUG), file);
	mkdirSync(dirname(path), { recursive: true });
	writeFileSync(path, "x");
};

/** Beat `index`'s generated image, made from its prompt and seed, with its file there. */
const generated = (ctx: Context, b: Beat, fields: { older?: boolean; model?: string } = {}) => {
	const file = `images/beat-0${b.index}.jpg`;
	touch(ctx, file);
	const seed = seedOf(SLUG, b);
	const model = fields.model ?? "fake-fast";
	return {
		...b,
		image: {
			file,
			hash: `i${b.index}`,
			inputHash: imageInputHash(ctx, model, b, seed, []),
			provider: "fake-images",
			model,
			seed,
			source: "generated" as const,
			// An image made before images recorded their prompt has none.
			...(fields.older ? {} : { prompt: b.prompt ?? "" }),
		},
	};
};

const freshness = (ctx: Context, p: Post) => run(freshnessOf(ctx, p));

describe("imageInputHash", () => {
	it("should hash an image without reference pictures as earlier versions did, so none goes out of date", () => {
		// GIVEN a beat with a prompt, and no reference pictures
		const ctx = testContext();
		const beat: Beat = { index: 0, start: 0, end: 2, text: "", prompt: "a red door" };

		// WHEN its image's input hash is taken, with and without pictures
		const plain = imageInputHash(ctx, "fake-fast", beat, 7, []);
		const cast = imageInputHash(ctx, "fake-fast", beat, 7, [{ character: "maria", hash: "m1" }]);

		// THEN without pictures it's the hash images were made with before, and pictures change it
		expect(plain).toBe(hashOf("a red door", "fake-fast", 7, { width: 1344, height: 2400 }));
		expect(cast).not.toBe(plain);
	});

	it("should hash a brand style and a world as before prompts became sentences, so no paid image looks new", () => {
		// GIVEN a brand style, and a beat in a world with a style and an avoid list
		const ctx = testContext({ brand: { imagePrompt: { suffix: "film grain" } } });
		const beat: Beat = { index: 0, start: 0, end: 2, text: "", prompt: "a red door" };
		const world = { name: "dusk", style: "warm light", avoid: ["text"] };

		// WHEN its image's input hash is taken
		const hash = imageInputHash(ctx, "fake-fast", beat, 7, [], world);

		// THEN it's made from the comma-joined text, with "no" phrases, as images were made with
		expect(hash).toBe(
			hashOf(
				"a red door, warm light, film grain, no text",
				"fake-fast",
				7,
				{ width: 1344, height: 2400 },
				"dusk",
				"",
			),
		);
	});
});

describe("freshnessOf", () => {
	describe("transcript", () => {
		it("should be none without a transcript, and for music whatever it has", async () => {
			// GIVEN speech without a transcript, and music with one
			const ctx = testContext();

			// THEN both read as none
			expect((await freshness(ctx, post({ audio: audio() }))).transcript).toBe("none");
			const music = post({ audio: audio("a1", "music"), transcript: transcript() });
			expect((await freshness(ctx, music)).transcript).toBe("none");
		});

		it("should be current when it records the audio it was made from", async () => {
			// GIVEN a transcript that records the post's audio
			const ctx = testContext();
			const p = post({ audio: audio("a1"), transcript: transcript({ audioHash: "a1" }) });

			// THEN it's current
			expect((await freshness(ctx, p)).transcript).toBe("current");
		});

		it("should count a transcript as out of date after new audio", async () => {
			// GIVEN a transcript made from other audio than the post's
			const ctx = testContext();
			const p = post({ audio: audio("a2"), transcript: transcript({ audioHash: "a1" }) });

			// THEN it was made from other audio
			expect((await freshness(ctx, p)).transcript).toBe("other-audio");
		});

		it("should read an older transcript by its hash, detected or in the language it records", async () => {
			// GIVEN older transcripts of audio a1, detected and forced to Spanish
			const ctx = testContext();
			const older = (language: string) =>
				post({
					audio: audio("a1"),
					transcript: transcript({
						inputHash: hashOf("a1", "fake-transcriber", "whisper", language),
					}),
				});

			// THEN both are current, and one made from other audio isn't
			expect((await freshness(ctx, older("auto"))).transcript).toBe("current");
			expect((await freshness(ctx, older("es"))).transcript).toBe("current");
			const moved = { ...older("auto"), audio: audio("a2") };
			expect((await freshness(ctx, moved)).transcript).toBe("other-audio");
		});
	});

	describe("beats", () => {
		it("should be none without beats", async () => {
			// GIVEN a post with a transcript and no beats
			const ctx = testContext();
			const p = post({ audio: audio(), transcript: transcript({ audioHash: "a1" }) });

			// THEN beats are none, and not a re-cut
			const f = await freshness(ctx, p);
			expect(f.beats).toBe("none");
			expect(f.recut).toBe(false);
		});

		it("should be current when cut from the current transcript, and stale after it changed", async () => {
			// GIVEN beats cut from transcript t1
			const ctx = testContext();
			const p = planned([beat(0)]);

			// THEN they're current, until the transcript is made again with other words
			expect((await freshness(ctx, p)).beats).toBe("current");
			const remade = { ...p, transcript: transcript({ audioHash: "a1", hash: "t2" }) };
			expect((await freshness(ctx, remade)).beats).toBe("stale");
		});

		it("should count a re-cut of the current moments as current", async () => {
			// GIVEN beats re-cut by moment from the current transcript
			const ctx = testContext();
			const p = planned([beat(0, { moment: "hook" }), beat(1, { moment: "payoff" })]);
			const items = p.beats?.items ?? [];
			const recut = {
				...p,
				beats: {
					...(p.beats ?? { items }),
					inputHash: recutInputHash(p.beats?.sourceHash ?? "", items),
				},
			};

			// THEN they're current, and a re-cut
			const f = await freshness(ctx, recut);
			expect(f.beats).toBe("current");
			expect(f.recut).toBe(true);
		});

		it("should read older beats by their hash: a plain plan, a re-cut, and moments with an older transcript", async () => {
			// GIVEN older plans without sourceHash, next to an older transcript
			const ctx = testContext();
			const base = post({ audio: audio(), transcript: transcript() });
			const plan = planInputHash(base) ?? "";
			const withBeats = (inputHash: string, items: ReadonlyArray<Beat>) => ({
				...base,
				beats: { inputHash, items },
			});
			const moments = [beat(0, { moment: "hook" as const })];

			// THEN a plain plan, a re-cut and an edited plan with moments are current
			expect((await freshness(ctx, withBeats(plan, [beat(0)]))).beats).toBe("current");
			const recut = await freshness(ctx, withBeats(recutInputHash(plan, moments), moments));
			expect(recut).toMatchObject({ beats: "current", recut: true });
			expect((await freshness(ctx, withBeats("edited", moments))).beats).toBe("current");
			// AND a plan without moments cut from other words is stale
			expect((await freshness(ctx, withBeats("other", [beat(0)]))).beats).toBe("stale");
		});

		it("should count music's beats as stale after new audio", async () => {
			// GIVEN music beats cut from audio a1, with moments
			const ctx = testContext();
			const base = post({ audio: audio("a1", "music") });
			const plan = planInputHash(base) ?? "";
			const items = [beat(0, { moment: "hook" as const })];
			const p = { ...base, beats: { inputHash: plan, items } };

			// THEN they're current, until other music is imported
			expect((await freshness(ctx, p)).beats).toBe("current");
			expect((await freshness(ctx, { ...p, audio: audio("a2", "music") })).beats).toBe("stale");
		});
	});

	describe("images", () => {
		it("should list only the beats whose image needs work, and why", async () => {
			// GIVEN beat 0 up to date, beat 1 without an image, beat 2 in flight, beat 3 with a new
			// prompt, beat 4 with a new seed, and beat 5 whose file is gone
			const ctx = testContext();
			const pending = {
				provider: "fake-images",
				model: "fake-fast",
				requestId: "r2",
				statusUrl: "s",
				responseUrl: "r",
				inputHash: "h",
				seed: 1,
				ledgerId: "l",
			};
			const gone = generated(ctx, beat(5));
			const items = [
				generated(ctx, beat(0)),
				beat(1),
				{ ...beat(2), pending },
				{ ...generated(ctx, beat(3)), prompt: "a new prompt" },
				{ ...generated(ctx, beat(4)), seed: 99 },
				{ ...gone, image: { ...gone.image, file: "images/missing.jpg" } },
			];

			// WHEN its freshness is read
			const f = await freshness(ctx, planned(items));

			// THEN each beat that needs work is listed, with why
			expect(f.images).toEqual([
				{ beat: 1, imported: false, why: "none" },
				{ beat: 2, imported: false, why: "pending" },
				{ beat: 3, imported: false, why: "changed" },
				{ beat: 4, imported: false, why: "changed" },
				{ beat: 5, imported: false, why: "file-gone" },
			]);
		});

		it("should keep an imported image whatever its prompt, until its file is gone", async () => {
			// GIVEN an imported image whose file is there, and one whose file is gone
			const ctx = testContext();
			touch(ctx, "images/beat-00-imported.png");
			const imported = (file: string) => ({
				file,
				hash: "h",
				inputHash: "imported",
				provider: "import",
				model: "none",
				seed: 0,
				source: "imported" as const,
			});
			const p = planned([
				beat(0, { image: imported("images/beat-00-imported.png") }),
				beat(1, { image: imported("images/beat-01-imported.png") }),
			]);

			// THEN only the one whose file is gone is listed
			expect((await freshness(ctx, p)).images).toEqual([
				{ beat: 1, imported: true, why: "file-gone" },
			]);
		});

		it("should read an older image by its hash with today's brand style", async () => {
			// GIVEN an image made before images recorded their prompt
			const ctx = testContext();
			const older = generated(ctx, beat(0), { older: true });

			// THEN it's up to date, until its prompt changes
			expect((await freshness(ctx, planned([older]))).images).toEqual([]);
			const reprompted = { ...older, prompt: "another prompt" };
			expect((await freshness(ctx, planned([reprompted]))).images).toEqual([
				{ beat: 0, imported: false, why: "changed" },
			]);
		});

		it("should keep images up to date after config.json names another image model", async () => {
			// GIVEN images made with fake-fast, and config.json now naming fake-fine
			const ctx = testContext({ config: { image: { model: "fake-fine" } } });
			const p = planned([generated(ctx, beat(0)), generated(ctx, beat(1))]);

			// THEN no image needs work
			expect((await freshness(ctx, p)).images).toEqual([]);
		});
	});

	describe("clips", () => {
		it("should need no image on a beat with a clip", async () => {
			// GIVEN a beat with a clip and neither an image nor a prompt
			const ctx = testContext();
			touch(ctx, beatClip().file);
			const { prompt: _, ...unprompted } = beat(0);
			const f = await freshness(ctx, planned([{ ...unprompted, clip: beatClip() }]));

			// THEN neither its image nor its clip needs work
			expect(f.images).toEqual([]);
			expect(f.clips).toEqual([]);
		});

		it("should find a clip whose working copy is gone, or that its beat outgrew", async () => {
			// GIVEN a clip whose file is gone, and a 90-frame clip on a beat that grew to 4 s
			const ctx = testContext();
			touch(ctx, "clips/there.mp4");
			const f = await freshness(
				ctx,
				planned([
					beat(0, { clip: beatClip({ file: "clips/gone.mp4" }) }),
					beat(1, { start: 2, end: 6, clip: beatClip({ file: "clips/there.mp4" }) }),
				]),
			);

			// THEN both are named, with why
			expect(f.clips).toEqual([
				{ beat: 0, why: "file-gone" },
				{ beat: 1, why: "too-short" },
			]);
		});

		it("should not count a held clip as too short", async () => {
			// GIVEN a held 90-frame clip on a 4 s beat
			const ctx = testContext();
			touch(ctx, beatClip().file);
			const held = beat(0, { end: 4, clip: beatClip({ hold: true }) });

			// THEN it's fine
			expect((await freshness(ctx, planned([held]))).clips).toEqual([]);
		});
	});

	describe("draft", () => {
		/** A post with up-to-date images and a draft rendered from them. */
		const rendered = (ctx: Context, fields: { inputHash?: string; file?: string } = {}) => {
			const p = planned([generated(ctx, beat(0))]);
			touch(ctx, "draft.mp4");
			return {
				...p,
				draft: {
					file: fields.file ?? "draft.mp4",
					hash: "d1",
					inputHash: fields.inputHash ?? draftInputHash(p, RENDERER, NO_HINTS),
					rendererVersion: RENDERER,
					durationSec: 4,
					look: lookOf(ctx, p),
				},
			};
		};

		/** The same, as drafts recorded it before the look was split out, by renderer `version`. */
		const renderedBefore = (ctx: Context, version: number) => {
			const { look: _, ...draft } = rendered(ctx).draft;
			const p = { ...rendered(ctx), draft: { ...draft, rendererVersion: version } };
			const inputHash =
				version === 2
					? legacyDraftInputHash(ctx, p)
					: // The formula of that time, with renderer version 1.
						hashOf(
							p.audio?.hash,
							p.audio?.kind,
							p.transcript?.hash,
							(p.beats?.items ?? []).map((b) => [
								b.start,
								b.end,
								b.image?.hash,
								b.moment,
								b.motion,
							]),
							p.script?.hook,
							{ font: "Arial", fontSize: 80, highlight: false },
							1,
						);
			return { ...p, draft: { ...p.draft, inputHash } };
		};

		it("should be none without a draft", async () => {
			// GIVEN a post without a draft
			const ctx = testContext();
			const f = await freshness(ctx, planned([beat(0)]));

			// THEN the draft is none, and there's nothing to export
			expect(f.draft).toBe("none");
			expect(f.exportMatches).toBe(false);
		});

		it("should be current when draft render would do nothing", async () => {
			// GIVEN a draft rendered from the post as it is
			const ctx = testContext();
			const f = await freshness(ctx, rendered(ctx));

			// THEN it's current, and the export matches it
			expect(f.draft).toBe("current");
			expect(f.exportMatches).toBe(true);
		});

		it("should be stale after its beats changed, or when its file is gone", async () => {
			// GIVEN a draft rendered from other beats, and one whose file is gone
			const ctx = testContext();
			const changed = await freshness(ctx, rendered(ctx, { inputHash: "other" }));
			const gone = await freshness(ctx, rendered(ctx, { file: "missing.mp4" }));

			// THEN both are stale; only the first doesn't match the export
			expect(changed).toMatchObject({ draft: "stale", exportMatches: false });
			expect(gone).toMatchObject({ draft: "stale", exportMatches: true });
		});

		it("should only ask for a new look when the caption style changed, and still export", async () => {
			// GIVEN a draft rendered with plain captions
			const before = testContext();
			const p = rendered(before);

			// WHEN word highlighting is turned on
			const after = { ...before, config: { captions: { highlight: true } } };
			const f = await freshness(after, p);

			// THEN only its look is out of date, and the export still matches it
			expect(f).toMatchObject({ draft: "look", exportMatches: true });
		});

		it("should keep exporting a draft rendered before the look was recorded", async () => {
			// GIVEN a draft recorded by the previous version, with renderer version 2
			const ctx = testContext();
			const f = await freshness(ctx, renderedBefore(ctx, 2));

			// THEN it still matches the export, and draft render would only bring its look up to date
			expect(f).toMatchObject({ draft: "look", exportMatches: true });
		});

		it("should go out of date when a clip's start changes", async () => {
			// GIVEN a draft rendered with a clip from 2.5 s on beat 0
			const ctx = testContext();
			const p = rendered(ctx);
			const withClip = mapBeats(p, (b) => ({ ...b, clip: beatClip({ from: 2.5 }) }));
			touch(ctx, beatClip().file);
			const drafted = {
				...withClip,
				draft: { ...p.draft, inputHash: draftInputHash(withClip, RENDERER, NO_HINTS) },
			};

			// WHEN the clip's start changes to 1 s
			const moved = mapBeats(drafted, (b) => ({ ...b, clip: beatClip({ from: 1 }) }));

			// THEN the draft is current before, and out of date after
			expect((await freshness(ctx, drafted)).draft).toBe("current");
			expect(await freshness(ctx, moved)).toMatchObject({ draft: "stale", exportMatches: false });
		});

		it("should keep the hash of a post without clips as it was before clips", async () => {
			// GIVEN a post without clips
			const ctx = testContext();
			const p = rendered(ctx);

			// WHEN its draft's input hash is worked out
			// THEN it's the hash of the same fields as before clips existed
			expect(draftInputHash(p, RENDERER, NO_HINTS)).toBe(
				hashOf({
					audio: p.audio?.hash,
					audioKind: p.audio?.kind,
					transcript: p.transcript?.hash,
					beats: (p.beats?.items ?? []).map((b) => ({
						start: b.start,
						end: b.end,
						image: b.image?.hash,
						moment: b.moment,
						motion: b.motion,
					})),
					hook: p.script?.hook,
					videoVersion: RENDERER,
				}),
			);
		});

		it("should not export a draft from before the look split once a beat has a clip", async () => {
			// GIVEN a draft recorded before the look split, which can't have seen clips
			const ctx = testContext();
			const older = renderedBefore(ctx, 2);

			// WHEN a clip is put on its beat
			touch(ctx, beatClip().file);
			const withClip = mapBeats(older, (b) => ({ ...b, clip: beatClip() }));

			// THEN the draft no longer matches what the export would make
			expect(await freshness(ctx, withClip)).toMatchObject({
				draft: "stale",
				exportMatches: false,
			});
		});

		it("should still refuse to export a draft from renderer version 1, as before", async () => {
			// GIVEN a draft recorded with renderer version 1
			const ctx = testContext();
			const f = await freshness(ctx, renderedBefore(ctx, 1));

			// THEN it doesn't match the export
			expect(f).toMatchObject({ draft: "stale", exportMatches: false });
		});
	});

	describe("draft hints", () => {
		/** A post whose one beat is in dream, its image made there, with a draft rendered now. */
		const renderedInDream = async (ctx: Context, draft?: Readonly<Record<string, unknown>>) => {
			seedWorld(ctx, "dream", { style: "pastel haze", ...(draft === undefined ? {} : { draft }) });
			const made = generated(ctx, beat(0, { world: "dream" }));
			const p = planned([{ ...made, image: { ...made.image, world: "dream" } }]);
			touch(ctx, "draft.mp4");
			const hints: BeatHints = await run(beatHintsOf(ctx, p));
			return {
				...p,
				draft: {
					file: "draft.mp4",
					hash: "d1",
					inputHash: draftInputHash(p, RENDERER, hints),
					rendererVersion: RENDERER,
					durationSec: 4,
					look: lookOf(ctx, p),
					...(hasHints(hints) ? { hinted: true as const } : {}),
				},
			};
		};

		it("should keep the hash of a beat whose world has no hints", async () => {
			// GIVEN a beat in a world without draft hints
			const ctx = testContext();
			const p = await renderedInDream(ctx);

			// WHEN its draft's input hash is worked out from its hints
			// THEN it's the hash a post had before hints existed
			expect(p.draft.inputHash).toBe(draftInputHash(p, RENDERER, NO_HINTS));
			expect(await freshness(ctx, p)).toMatchObject({ draft: "current", exportMatches: true });
		});

		it("should make the draft out of date, and not the images, when a grade changes", async () => {
			// GIVEN a draft rendered while dream's grade was faded
			const ctx = testContext();
			const p = await renderedInDream(ctx, { grade: "faded" });
			expect((await freshness(ctx, p)).draft).toBe("current");

			// WHEN dream's grade becomes mono
			seedWorld(ctx, "dream", { style: "pastel haze", draft: { grade: "mono" } });

			// THEN the draft is stale and can't export, and the image still fits its beat
			expect(await freshness(ctx, p)).toMatchObject({
				draft: "stale",
				exportMatches: false,
				images: [],
			});
		});

		it("should only count a draft rendered with hints as out of date while its world is gone", async () => {
			// GIVEN one draft rendered in a world without hints and one in a world with a grade
			const plainCtx = testContext();
			const plain = await renderedInDream(plainCtx);
			const gradedCtx = testContext();
			const graded = await renderedInDream(gradedCtx, { grade: "faded" });

			// WHEN each world's file is deleted
			rmSync(worldFile(plainCtx, "dream"));
			rmSync(worldFile(gradedCtx, "dream"));

			// THEN the plain draft stays current, and the graded one can't be trusted
			expect(await freshness(plainCtx, plain)).toMatchObject({
				draft: "current",
				exportMatches: true,
			});
			expect(await freshness(gradedCtx, graded)).toMatchObject({
				draft: "stale",
				exportMatches: false,
			});
		});

		it("should not export a draft from before the look split once its world has hints", async () => {
			// GIVEN a draft recorded before the look split, for a beat in dream
			const ctx = testContext();
			const inDream = await renderedInDream(ctx);
			const { look: _, ...older } = inDream.draft;
			const p = { ...inDream, draft: { ...older, rendererVersion: 2 } };
			const legacy = { ...p, draft: { ...p.draft, inputHash: legacyDraftInputHash(ctx, p) } };
			expect((await freshness(ctx, legacy)).exportMatches).toBe(true);

			// WHEN dream gains a grade
			seedWorld(ctx, "dream", { style: "pastel haze", draft: { grade: "faded" } });

			// THEN its older hash can't see the grade, so it no longer exports
			expect((await freshness(ctx, legacy)).exportMatches).toBe(false);
		});
	});
});

describe("worlds that can't be read", () => {
	it("should list each with its beats and why, and none for a post whose worlds are fine", async () => {
		// GIVEN beats in a world that's fine, a broken one, a deleted one and one that's a folder
		const ctx = testContext();
		seedWorld(ctx, "dream", { style: "pastel haze" });
		seedWorld(ctx, "neon", { stile: "neon signs" });
		mkdirSync(worldFile(ctx, "paper"), { recursive: true });
		const fine = planned([beat(0, { world: "dream" })]);
		const bad = planned([
			beat(0, { world: "dream" }),
			beat(1, { world: "neon" }),
			beat(2, { world: "dusk" }),
			beat(3, { world: "neon" }),
			beat(4, { world: "paper" }),
		]);

		// WHEN each post's freshness is worked out
		// THEN the worlds that can't be read are listed by name, a folder reading as no file
		expect((await freshness(ctx, fine)).unreadableWorlds).toEqual([]);
		expect((await freshness(ctx, planned([beat(0)]))).unreadableWorlds).toEqual([]);
		expect((await freshness(ctx, bad)).unreadableWorlds).toMatchObject([
			{ name: "dusk", why: "gone", beats: [2] },
			{ name: "neon", why: "broken", beats: [1, 3], problem: expect.stringContaining("stile") },
			{ name: "paper", why: "gone", beats: [4] },
		]);
	});
});

describe("seedUpToDate", () => {
	it("should seed a post whose every output counts as up to date", async () => {
		// GIVEN a post seeded from withDraft() as up to date
		const ctx = testContext();
		const post = await seedUpToDate(ctx, SLUG, withDraft());

		// WHEN its freshness is read
		const f = await freshness(ctx, post);

		// THEN every output is current
		expect(f).toEqual(UP_TO_DATE);
	});
});
