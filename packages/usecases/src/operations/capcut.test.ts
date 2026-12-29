import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CAPCUT_TARGET, CapcutDraft } from "@shorts-studio/domain/capcut-draft";
import type { BeatClip } from "@shorts-studio/domain/manifest/clip";
import { isClipBeat } from "@shorts-studio/domain/render/numbers";
import { Effect, Exit, Schema } from "effect";
import { describe, expect, it } from "vitest";
import type { Context } from "../context.ts";
import { postDir, updatePost } from "../post-store.ts";
import { fakeCapcutApp } from "../test/capcut-app.ts";
import { beatClip } from "../test/clip-tools.ts";
import { testContext } from "../test/context.ts";
import { fakePorts, run, runFailure } from "../test/fakes.ts";
import { addBrandFont } from "../test/fonts.ts";
import { seedUpToDate, withDraft } from "../test/posts.ts";
import { type FakeRenderer, fakeRenderer } from "../test/renderer.ts";
import { seedWorld } from "../test/worlds.ts";
import { capcutExport } from "./capcut.ts";
import { postReview } from "./post-review.ts";

const SLUG = "2026-11-05-capcut";
const MODE = { dryRun: false, confirmed: true } as const;

/** A post whose draft the user decided on, with the audio and captions the render left. */
const reviewed = async (
	ctx: Context,
	decision: "approve" | "fix" | undefined,
	options: {
		readonly origin?: "mine" | "others";
		readonly beatNotes?: string;
		/** What rendered the draft, which sets its look. */
		readonly renderer?: FakeRenderer;
		readonly hook?: string;
		/** A clip on beat 1. */
		readonly clip?: BeatClip;
		/** Beat 1's world, its image made there. */
		readonly world?: string;
	} = {},
) => {
	const { origin = "mine", beatNotes, renderer, hook, clip, world } = options;
	const fields = withDraft();
	const items = (fields.beats?.items ?? []).map((b) =>
		b.index !== 1
			? b
			: {
					...b,
					...(clip === undefined ? {} : { clip }),
					...(world === undefined
						? {}
						: { world, ...(b.image === undefined ? {} : { image: { ...b.image, world } }) }),
				},
	);
	// The draft was rendered from the beats as they are, as draft render records it.
	await seedUpToDate(
		ctx,
		SLUG,
		{
			...fields,
			...(fields.audio && { audio: { ...fields.audio, origin } }),
			...(fields.script && hook !== undefined && { script: { ...fields.script, hook } }),
			beats: { inputHash: "b", items },
		},
		renderer,
	);
	const dir = postDir(ctx, SLUG);
	mkdirSync(join(dir, "audio"), { recursive: true });
	writeFileSync(join(dir, "audio", "audio.m4a"), "voice");
	writeFileSync(join(dir, "captions.srt"), "1\n00:00:00,000 --> 00:00:01,000\nHello\n");
	// Without a decision, the draft waits for the user's review.
	if (decision !== undefined) {
		await run(
			postReview.run(
				{ post: SLUG, decision, note: undefined, beatNotes, animate: undefined, noteAt: undefined },
				ctx,
				MODE,
			),
		);
	}
	return dir;
};

describe("capcut export", () => {
	it("should start its next steps at polishing in CapCut, without exporting again", async () => {
		// GIVEN an approved draft
		const ctx = testContext();
		await reviewed(ctx, "approve");

		// WHEN it is exported
		const result = await run(
			capcutExport.run({ post: SLUG, mute: false, project: false }, ctx, MODE),
		);

		// THEN the first step is the user's polishing, and no step exports again
		expect(result.nextSteps[0]?.by).toBe("user");
		expect(result.nextSteps[0]?.note).toContain("polish in CapCut desktop");
		expect(result.nextSteps.some((step) => step.tool === "capcut_export")).toBe(false);
	});

	it("should refuse to export a draft before the user's review, naming it", async () => {
		// GIVEN a draft the user hasn't reviewed
		const ctx = testContext();
		const dir = await reviewed(ctx, undefined);

		// WHEN it is exported
		const error = await runFailure(
			capcutExport.run({ post: SLUG, mute: false, project: false }, ctx, MODE),
		);

		// THEN nothing is exported, and it waits for the user's review
		expect(error.code).toBe("needs-approval");
		expect(error.fix).toContain(`post review --post ${SLUG} --decision <decision>`);
		expect(existsSync(join(dir, "capcut"))).toBe(false);
	});

	it("should refuse to export a draft that needs fixes, naming each note and draft render", async () => {
		// GIVEN a draft the user asked to fix, with a note on beat 1
		const ctx = testContext();
		const dir = await reviewed(ctx, "fix", { beatNotes: "1:too dark" });

		// WHEN it is exported
		const error = await runFailure(
			capcutExport.run({ post: SLUG, mute: false, project: false }, ctx, MODE),
		);

		// THEN nothing is exported, and the fixes are the agent's
		expect(error.code).toBe("conflict");
		expect(error.fix).toContain('beat 1: "too dark"');
		expect(error.fix).toContain(`draft render --post ${SLUG}`);
		expect(existsSync(join(dir, "capcut"))).toBe(false);
	});

	it("should send a fix to the broken world before draft render, after the notes", async () => {
		// GIVEN a draft the user asked to fix, and beat 1's world broken since
		const ctx = testContext();
		seedWorld(ctx, "dream", { style: "pastel haze" });
		await reviewed(ctx, "fix", { beatNotes: "1:too dark", world: "dream" });
		seedWorld(ctx, "dream", { stile: "pastel haze" });

		// WHEN it is exported
		const error = await runFailure(
			capcutExport.run({ post: SLUG, mute: false, project: false }, ctx, MODE),
		);

		// THEN the steps are the note, the world's repair, then the render
		expect(error.nextSteps?.map((step) => step.tool ?? step.by)).toEqual([
			"agent",
			"world_add",
			"draft_render",
		]);
		// AND the text a terminal shows names the world before the render too
		expect(error.fix).toMatch(/world add --name dream --repair show.*dream\.json.*draft render/);
	});

	it("should refuse to export when an image file is gone, naming how to make it again", async () => {
		// GIVEN an approved draft whose beat 1 image file was deleted
		const ctx = testContext();
		const dir = await reviewed(ctx, "approve");
		rmSync(join(dir, "images", "beat-01.jpg"));

		// WHEN it is exported
		const error = await runFailure(
			capcutExport.run({ post: SLUG, mute: false, project: false }, ctx, MODE),
		);

		// THEN nothing is exported, and it fails with not-found naming beat 1's images dry run
		expect(error.code).toBe("not-found");
		expect(error.message).toContain("beat 1");
		expect(error.fix).toContain(`image generate --post ${SLUG} --beat 1 --dry-run`);
		expect(existsSync(join(dir, "capcut"))).toBe(false);
	});

	it("should export again after the final video, while the review approves the draft", async () => {
		// GIVEN an approved draft with a final video
		const ctx = testContext();
		const dir = await reviewed(ctx, "approve");
		await Effect.runPromise(
			updatePost(ctx, SLUG, "test", (post) =>
				Effect.succeed({
					...post,
					final: { file: "final.mp4", hash: "f", at: "2026-11-05T09:00:00.000Z" },
				}),
			),
		);

		// WHEN it is exported
		const result = await run(
			capcutExport.run({ post: SLUG, mute: false, project: false }, ctx, MODE),
		);

		// THEN the clips are exported
		expect(result.clips).toBe(2);
		expect(existsSync(join(dir, "capcut", "clips"))).toBe(true);
	});

	it("should export one clip per beat, the audio, the captions and a clean draft", async () => {
		// GIVEN an approved draft of two 2-second beats with your own audio
		const ctx = testContext();
		const dir = await reviewed(ctx, "approve");
		const renderer = fakeRenderer();

		// WHEN it is exported
		const result = await run(
			capcutExport.run({ post: SLUG, mute: false, project: false }, ctx, MODE),
			fakePorts({ renderer }),
		);

		// THEN each beat becomes a silent clip from 0 with the beat's length, in order
		const out = join(dir, "capcut");
		const clips = renderer.renders.filter((job) => job.output.includes("clips"));
		expect(clips.map((job) => job.output)).toEqual([
			join("capcut", "clips", "01-beat-00.mp4"),
			join("capcut", "clips", "02-beat-01.mp4"),
		]);
		for (const job of clips) {
			expect(job.beats).toEqual([expect.objectContaining({ start: 0, end: 2 })]);
			expect(job.audio).toBeUndefined();
			expect(job.text).toBeUndefined();
		}
		// AND the clean draft has the audio and no captions
		const clean = renderer.renders.find((job) => job.output.endsWith("draft-clean.mp4"));
		expect(clean?.audio).toBe("audio/audio.m4a");
		expect(clean?.text).toBeUndefined();
		// AND the audio, captions and steps sit beside the clips
		expect(readFileSync(join(out, "audio.m4a"), "utf8")).toBe("voice");
		expect(readFileSync(join(out, "captions.srt"), "utf8")).toContain("Hello");
		expect(readFileSync(join(out, "README.txt"), "utf8")).toContain("Import audio.m4a");
		expect(result).toMatchObject({ dir: out, clips: 2, muted: false });
	});

	it("should export an approved draft after the caption look changed, and with Takumi chosen", async () => {
		// GIVEN an approved draft, then word highlighting turned on and render.text set to takumi
		const ctx = testContext();
		await reviewed(ctx, "approve");
		const changed = {
			...ctx,
			config: { captions: { highlight: true }, render: { text: "takumi" as const } },
		};
		const renderer = fakeRenderer({ text: "takumi" });

		// WHEN it is exported
		const result = await run(
			capcutExport.run({ post: SLUG, mute: false, project: false }, changed, MODE),
			fakePorts({ renderer }),
		);

		// THEN it exports, since the clips carry no text
		expect(result.clips).toBe(2);
		expect(renderer.renders.length).toBeGreaterThan(0);
	});

	it("should leave out audio from someone else's reel", async () => {
		// GIVEN an approved draft over audio from someone else's reel
		const ctx = testContext();
		const dir = await reviewed(ctx, "approve", { origin: "others" });
		const renderer = fakeRenderer();

		// WHEN it is exported
		const result = await run(
			capcutExport.run({ post: SLUG, mute: false, project: false }, ctx, MODE),
			fakePorts({ renderer }),
		);

		// THEN no video carries the audio and no audio file is written
		expect(result.muted).toBe(true);
		expect(renderer.renders.every((job) => job.audio === undefined)).toBe(true);
		expect(existsSync(join(dir, "capcut", "audio.m4a"))).toBe(false);
		// AND the steps say to use the platform's sound
		expect(readFileSync(join(dir, "capcut", "README.txt"), "utf8")).toContain("in-app sound");
	});

	it("should point to the post's copy.md, which copy set may write after the export", async () => {
		// GIVEN an approved draft whose post has no copy yet
		const ctx = testContext();
		const dir = await reviewed(ctx, "approve");

		// WHEN it is exported
		await run(
			capcutExport.run({ post: SLUG, mute: false, project: false }, ctx, MODE),
			fakePorts(),
		);

		// THEN the README names copy.md beside the capcut folder, and copy set
		const readme = readFileSync(join(dir, "capcut", "README.txt"), "utf8");
		expect(readme).toContain("../copy.md");
		expect(readme).toContain("copy set");
	});

	it("should bake a beat's world finish into its clip, and list the cut into it in the README", async () => {
		// GIVEN an approved draft whose beat 1 is in a faded dream that crossfades in
		const ctx = testContext();
		seedWorld(ctx, "dream", { style: "pastel haze", draft: { grade: "faded", cut: "crossfade" } });
		const dir = await reviewed(ctx, "approve", { world: "dream" });
		const renderer = fakeRenderer();

		// WHEN it is exported
		await run(
			capcutExport.run({ post: SLUG, mute: false, project: false }, ctx, MODE),
			fakePorts({ renderer }),
		);

		// THEN beat 1's clip is rendered faded, on its own, with no cut
		const clip = renderer.renders.find((job) => job.output.endsWith("02-beat-01.mp4"));
		expect(clip?.beats).toEqual([expect.objectContaining({ finish: { grade: "faded" } })]);
		// AND the README says not to grade again, and names the crossfade into beat 1
		const readme = readFileSync(join(dir, "capcut", "README.txt"), "utf8");
		expect(readme).toContain("add no CapCut filter on top");
		expect(readme).toContain("- beat 1: a 0.3 s crossfade from beat 0");
	});

	it("should refuse a draft whose world's grade changed after it was approved", async () => {
		// GIVEN an approved draft whose beat 1 is in a faded dream
		const ctx = testContext();
		seedWorld(ctx, "dream", { style: "pastel haze", draft: { grade: "faded" } });
		await reviewed(ctx, "approve", { world: "dream" });

		// WHEN dream turns mono and the draft is exported
		seedWorld(ctx, "dream", { style: "pastel haze", draft: { grade: "mono" } });
		const error = await runFailure(
			capcutExport.run({ post: SLUG, mute: false, project: false }, ctx, MODE),
		);

		// THEN nothing is exported, naming the worlds' hints among what changed
		expect(error.code).toBe("stale");
		expect(error.message).toContain("draft hints");
	});

	it("should refuse a draft whose beats changed after it was approved", async () => {
		// GIVEN an approved draft, whose beat 1 got a new story moment afterwards
		const ctx = testContext();
		const dir = await reviewed(ctx, "approve");
		await Effect.runPromise(
			updatePost(ctx, SLUG, "test", (post) =>
				Effect.succeed({
					...post,
					...(post.beats && {
						beats: {
							...post.beats,
							items: post.beats.items.map((b) => (b.index === 1 ? { ...b, moment: "twist" } : b)),
						},
					}),
				}),
			),
		);

		// WHEN it is exported
		const error = await runFailure(
			capcutExport.run({ post: SLUG, mute: false, project: false }, ctx, MODE),
		);

		// THEN nothing is exported, and the fix renders the draft again for a new review
		expect(error.code).toBe("stale");
		expect(error.fix).toContain("draft render");
		expect(existsSync(join(dir, "capcut"))).toBe(false);
	});

	describe("the styled-caption overlay", () => {
		const HOOK = "Wake before the sun";
		const takumiCtx = () => testContext({ config: { render: { text: "takumi" } } });
		const takumi = () => fakeRenderer({ text: "takumi", takumiLoads: true });

		it("should write the overlay when Takumi drew the draft and the look still matches", async () => {
			// GIVEN an approved draft whose text Takumi drew, and the same look now
			const ctx = takumiCtx();
			const dir = await reviewed(ctx, "approve", { renderer: takumi(), hook: HOOK });
			const renderer = takumi();

			// WHEN it is exported
			const result = await run(
				capcutExport.run({ post: SLUG, mute: false, project: false }, ctx, MODE),
				fakePorts({ renderer }),
			);

			// THEN the overlay is written, as long as the clips laid end to end
			expect(result.textOverlay).toBe(join(dir, "capcut", "text-overlay.mov"));
			expect(result.textOverlayLeftOut).toBeUndefined();
			const clipFrames = renderer.renders
				.filter((job) => job.output.includes("clips"))
				.reduce((sum, job) => sum + Math.round((job.beats[0]?.end ?? 0) * 30), 0);
			expect(renderer.overlays[0]?.frames).toBe(clipFrames);
			// AND the steps say how to use it
			expect(readFileSync(join(dir, "capcut", "README.txt"), "utf8")).toContain("text-overlay.mov");
		});

		it("should leave the overlay out, saying why, when a font changed after the draft", async () => {
			// GIVEN an approved Takumi draft, then a font file replaced
			const ctx = takumiCtx();
			const dir = await reviewed(ctx, "approve", { renderer: takumi(), hook: HOOK });
			addBrandFont(ctx, "Inter-Bold.ttf");
			const renderer = takumi();

			// WHEN it is exported
			const result = await run(
				capcutExport.run({ post: SLUG, mute: false, project: false }, ctx, MODE),
				fakePorts({ renderer }),
			);

			// THEN everything else is exported, without an overlay that wouldn't match the draft
			expect(result.clips).toBe(2);
			expect(renderer.overlays).toHaveLength(0);
			expect(existsSync(join(dir, "capcut", "text-overlay.mov"))).toBe(false);
			expect(result.textOverlayLeftOut).toContain("look");
			// AND the reason covers what may have changed, and how to get an overlay again
			expect(result.textOverlayLeftOut).toContain("orders right-to-left text");
			expect(result.textOverlayLeftOut).toContain(`draft render --post ${SLUG} --force`);
			// AND the next steps ask the user first, since it means another review, then polishing
			expect(result.nextSteps.slice(0, 3)).toEqual([
				{ by: "user", note: expect.stringContaining("styled captions") },
				expect.objectContaining({
					by: "agent",
					tool: "draft_render",
					args: { post: SLUG, force: true },
					note: expect.stringContaining("only if the user wants"),
				}),
				expect.objectContaining({ by: "user", note: expect.stringContaining("CapCut") }),
			]);
		});

		it("should leave the overlay out, naming the fix, on a machine without Takumi", async () => {
			// GIVEN an approved Takumi draft, exported where Takumi doesn't load
			const ctx = takumiCtx();
			await reviewed(ctx, "approve", { renderer: takumi(), hook: HOOK });
			const renderer = fakeRenderer({ text: "takumi" });

			// WHEN it is exported
			const result = await run(
				capcutExport.run({ post: SLUG, mute: false, project: false }, ctx, MODE),
				fakePorts({ renderer }),
			);

			// THEN the rest is exported, and the reason is Takumi itself
			expect(result.clips).toBe(2);
			expect(result.textOverlayLeftOut).toContain("ass");
		});

		it("should name a font with no file, not a changed look, as the reason", async () => {
			// GIVEN an approved Takumi draft, then brand.json naming a family with no file
			const ctx = takumiCtx();
			await reviewed(ctx, "approve", { renderer: takumi(), hook: HOOK });
			const now = { ...ctx, brand: { look: { fonts: { captions: "Lora" } } } };

			// WHEN it is exported
			const result = await run(
				capcutExport.run({ post: SLUG, mute: false, project: false }, now, MODE),
				fakePorts({ renderer: takumi() }),
			);

			// THEN the overlay is left out, naming the family and how to add it
			expect(result.textOverlayLeftOut).toContain('"Lora"');
			expect(result.textOverlayLeftOut).toContain("font add");
			expect(result.textOverlayLeftOut).not.toContain("changed since");
		});

		it("should write no overlay for a Takumi draft with no captions and no hook", async () => {
			// GIVEN an approved Takumi draft with no transcript words and no hook
			const ctx = takumiCtx();
			await reviewed(ctx, "approve", { renderer: takumi() });
			const renderer = takumi();

			// WHEN it is exported
			const result = await run(
				capcutExport.run({ post: SLUG, mute: false, project: false }, ctx, MODE),
				fakePorts({ renderer }),
			);

			// THEN nothing was drawn, and nothing needs explaining
			expect(renderer.overlays).toHaveLength(0);
			expect(result.textOverlay).toBeUndefined();
			expect(result.textOverlayLeftOut).toBeUndefined();
		});

		it("should say nothing about an overlay for a draft ASS drew", async () => {
			// GIVEN an approved draft whose captions ASS burned in, with Takumi chosen since
			const ctx = takumiCtx();
			await reviewed(ctx, "approve");
			const renderer = takumi();

			// WHEN it is exported
			const result = await run(
				capcutExport.run({ post: SLUG, mute: false, project: false }, ctx, MODE),
				fakePorts({ renderer }),
			);

			// THEN there's no overlay and nothing to explain
			expect(result.textOverlay).toBeUndefined();
			expect(result.textOverlayLeftOut).toBeUndefined();
			expect(renderer.overlays).toHaveLength(0);
		});
	});
	describe("with clips", () => {
		it("should export a clip beat cropped, frame for frame, and name someone else's video", async () => {
			// GIVEN an approved draft whose beat 1 is someone else's clip
			const ctx = testContext();
			const dir = await reviewed(ctx, "approve", { clip: beatClip({ origin: "others" }) });
			const renderer = fakeRenderer();

			// WHEN it's exported
			const result = await run(
				capcutExport.run({ post: SLUG, mute: false, project: false }, ctx, MODE),
				fakePorts({ renderer }),
			);

			// THEN beat 1's CapCut clip is its video from 0, for its 60 frames
			expect(renderer.renders[1]?.beats).toEqual([
				{
					start: 0,
					end: 2,
					clip: { file: beatClip().file, focus: { x: 0.5, y: 0.5 }, sound: "mute", hold: false },
				},
			]);
			// AND the result and the README name beat 1 as someone else's video
			expect(result.clipsFromOthers).toEqual([1]);
			expect(readFileSync(join(dir, "capcut", "README.txt"), "utf8")).toContain(
				"Someone else's video: beat 1.",
			);
		});

		it("should keep the user's own clip sound, unless --mute", async () => {
			// GIVEN an approved draft whose beat 1 clip plays its sound under someone else's audio
			const ctx = testContext();
			await reviewed(ctx, "approve", { origin: "others", clip: beatClip({ sound: "under" }) });

			/** Exports, and gives the clip's sound in each render that has it. */
			const clipSounds = async (mute: boolean) => {
				const renderer = fakeRenderer();
				await run(
					capcutExport.run({ post: SLUG, mute, project: false }, ctx, MODE),
					fakePorts({ renderer }),
				);
				return renderer.renders.flatMap((job) => {
					const clipBeat = job.beats.find(isClipBeat);
					return clipBeat === undefined ? [] : [clipBeat.clip.sound];
				});
			};

			// WHEN it's exported, then exported with --mute
			const unmuted = await clipSounds(false);
			const muted = await clipSounds(true);

			// THEN without --mute, the clip and the clean draft keep its sound; with it, neither does
			expect(unmuted).toEqual(["under", "under"]);
			expect(muted).toEqual(["mute", "mute"]);
		});

		it("should refuse when a clip's working copy is gone, naming clip import", async () => {
			// GIVEN an approved draft whose clip's copy was deleted
			const ctx = testContext();
			const dir = await reviewed(ctx, "approve", { clip: beatClip() });
			rmSync(join(dir, beatClip().file));

			// WHEN it's exported
			const error = await runFailure(
				capcutExport.run({ post: SLUG, mute: false, project: false }, ctx, MODE),
			);

			// THEN nothing is exported, and the fix imports it again
			expect(error.code).toBe("not-found");
			expect(error.fix).toContain(`clip import --post ${SLUG} --beat 1`);
			expect(existsSync(join(dir, "capcut"))).toBe(false);
		});
	});

	describe("the CapCut project experiment", () => {
		/** The project's folder name: the post and the test clock's time, in UTC. */
		const NAME = `${SLUG}-20261104-090000`;
		const projectDir = (dir: string) => join(dir, "capcut", "project", NAME);
		const draftOf = (dir: string) =>
			Schema.decodeUnknownSync(Schema.fromJsonString(CapcutDraft))(
				readFileSync(join(projectDir(dir), "draft_info.json"), "utf8"),
			);
		const exportWith = (ctx: Context, ports = fakePorts()) =>
			run(capcutExport.run({ post: SLUG, mute: false, project: true }, ctx, MODE), ports);

		it("should write no project without --project", async () => {
			// GIVEN an approved draft
			const ctx = testContext();
			const dir = await reviewed(ctx, "approve");

			// WHEN it's exported without --project
			const result = await run(
				capcutExport.run({ post: SLUG, mute: false, project: false }, ctx, MODE),
			);

			// THEN there's no project, and the output says nothing of one
			expect(existsSync(join(dir, "capcut", "project"))).toBe(false);
			expect(Object.keys(result).filter((key) => key.startsWith("project"))).toEqual([]);
		});

		it("should write a project beside the whole plain export, its media at their absolute paths", async () => {
			// GIVEN an approved draft of two beats with your own audio and one caption
			const ctx = testContext();
			const dir = await reviewed(ctx, "approve");

			// WHEN it's exported with --project
			const result = await exportWith(ctx);

			// THEN the plain export is whole
			const out = join(dir, "capcut");
			for (const file of ["clips/01-beat-00.mp4", "audio.m4a", "captions.srt", "draft-clean.mp4"]) {
				expect(existsSync(join(out, file))).toBe(true);
			}
			// AND the project is named after the post and the time, its timeline written twice
			expect(result.project).toBe(projectDir(dir));
			const info = readFileSync(join(projectDir(dir), "draft_info.json"), "utf8");
			expect(readFileSync(join(projectDir(dir), "draft_content.json"), "utf8")).toBe(info);
			expect(existsSync(join(projectDir(dir), "draft_meta_info.json"))).toBe(true);
			// AND it plays the export's own clips and audio, and its caption
			const draft = draftOf(dir);
			expect(draft.tracks.map((track) => track.type)).toEqual(["video", "text", "audio"]);
			expect(draft.materials.videos.map((video) => video.path)).toEqual([
				join(out, "clips", "01-beat-00.mp4"),
				join(out, "clips", "02-beat-01.mp4"),
			]);
			expect(draft.materials.audios.map((audio) => audio.path)).toEqual([join(out, "audio.m4a")]);
			expect(JSON.parse(draft.materials.texts[0]?.content ?? "{}").text).toBe("Hello");
			// AND the steps start with the project
			expect(readFileSync(join(out, "README.txt"), "utf8")).toContain(`project/${NAME}`);
		});

		it("should point the project at CapCut's own projects folder, where it will be copied", async () => {
			// GIVEN CapCut keeping its projects in a known folder
			const ctx = testContext();
			const dir = await reviewed(ctx, "approve");
			const capcutApp = fakeCapcutApp({ projectsDir: "/CapCut/Projects" });

			// WHEN it's exported with --project
			await exportWith(ctx, fakePorts({ capcutApp }));

			// THEN the meta file names the folder it'll be in, and the steps name the folder to copy to
			const meta = JSON.parse(readFileSync(join(projectDir(dir), "draft_meta_info.json"), "utf8"));
			expect(meta.draft_fold_path).toBe(join("/CapCut/Projects", NAME));
			expect(meta.draft_root_path).toBe("/CapCut/Projects");
			expect(readFileSync(join(dir, "capcut", "README.txt"), "utf8")).toContain(
				"copy that folder into /CapCut/Projects",
			);
		});

		it("should name in the steps only what the project holds, no captions for a post without words", async () => {
			// GIVEN an approved draft whose captions file is empty, as a post without words leaves it
			const ctx = testContext();
			const dir = await reviewed(ctx, "approve");
			writeFileSync(join(dir, "captions.srt"), "");

			// WHEN it's exported with --project
			await exportWith(ctx);

			// THEN the project has no text track, and the steps don't promise captions
			expect(draftOf(dir).tracks.map((track) => track.type)).toEqual(["video", "audio"]);
			expect(readFileSync(join(dir, "capcut", "README.txt"), "utf8")).toContain(
				"has the clips and audio on the timeline",
			);
		});

		it("should warn when the installed CapCut is another release, and still write the project", async () => {
			// GIVEN CapCut 9.8 installed, and another post with a patch of the target's release
			const ctx = testContext();
			const dir = await reviewed(ctx, "approve");
			const [major, minor] = CAPCUT_TARGET.split(".");
			const samePatch = fakeCapcutApp({ version: `${major}.${minor}.99` });

			// WHEN each is exported with --project
			const older = await exportWith(
				ctx,
				fakePorts({ capcutApp: fakeCapcutApp({ version: "9.8.0" }) }),
			);
			const patched = await exportWith(ctx, fakePorts({ capcutApp: samePatch }));

			// THEN only the other release gets a warning, naming both versions and the fix
			expect(older.projectWarning).toContain("9.8.0");
			expect(older.projectWarning).toContain(CAPCUT_TARGET);
			expect(older.projectWarning).toContain("plain export");
			expect(patched.projectWarning).toBeUndefined();
			// AND the project is there either way
			expect(existsSync(projectDir(dir))).toBe(true);
		});

		// Windows renames a folder over a file in its place, so nothing is in the way there.
		it.skipIf(process.platform === "win32")(
			"should report a project it can't write, leaving the plain export whole and no half project",
			async () => {
				// GIVEN a file where the project's folder must go, put there while the export runs, so
				// its files are written and then can't be moved into place
				const ctx = testContext();
				const dir = await reviewed(ctx, "approve");
				const capcutApp = {
					...fakeCapcutApp(),
					version: () =>
						Effect.sync(() => {
							mkdirSync(join(dir, "capcut", "project"), { recursive: true });
							writeFileSync(projectDir(dir), "in the way");
							return undefined;
						}),
				};

				// WHEN it's exported with --project
				const result = await exportWith(ctx, fakePorts({ capcutApp }));

				// THEN there's no project, and the output says why
				expect(result.project).toBeUndefined();
				expect(result.projectLeftOut).toContain("writable");
				expect(result.projectLeftOut).toContain(`capcut export --post ${SLUG} --project`);
				// AND the plain export is whole, its steps without the project
				const out = join(dir, "capcut");
				expect(existsSync(join(out, "captions.srt"))).toBe(true);
				expect(readFileSync(join(out, "README.txt"), "utf8")).not.toContain("CapCut project");
				// AND nothing is left of the half-written project
				expect(readdirSync(join(out, "project"))).toEqual([NAME]);
			},
		);

		it("should report a bug while writing the project as one, not fail the export", async () => {
			// GIVEN a CapCut lookup that dies
			const ctx = testContext();
			await reviewed(ctx, "approve");
			const capcutApp = { ...fakeCapcutApp(), version: () => Effect.die(new Error("boom")) };

			// WHEN it's exported with --project
			const result = await exportWith(ctx, fakePorts({ capcutApp }));

			// THEN the export succeeds, and says why there's no project
			expect(result.clips).toBe(2);
			expect(result.projectLeftOut).toContain("boom");
			expect(result.projectLeftOut).toContain("bug");
		});

		it("should still stop when interrupted while writing the project", async () => {
			// GIVEN a CapCut lookup that's interrupted, as by Ctrl-C
			const ctx = testContext();
			await reviewed(ctx, "approve");
			const capcutApp = { ...fakeCapcutApp(), version: () => Effect.interrupt };

			// WHEN it's exported with --project
			const exit = await Effect.runPromiseExit(
				capcutExport
					.run({ post: SLUG, mute: false, project: true }, ctx, MODE)
					.pipe(Effect.provide(fakePorts({ capcutApp }))),
			);

			// THEN the export stops as interrupted, not as a success without a project
			expect(Exit.hasInterrupts(exit)).toBe(true);
		});

		it("should put Takumi's overlay above the clips and hide the captions under it, with no audio from others", async () => {
			// GIVEN an approved draft whose text Takumi drew, over someone else's audio
			const ctx = testContext({ config: { render: { text: "takumi" } } });
			const takumi = () => fakeRenderer({ text: "takumi", takumiLoads: true });
			const dir = await reviewed(ctx, "approve", {
				renderer: takumi(),
				origin: "others",
				hook: "Wake before the sun",
			});

			// WHEN it's exported with --project
			const result = await exportWith(ctx, fakePorts({ renderer: takumi() }));
			expect(result.textOverlay).toBeDefined();

			// THEN the overlay has its own video track, the captions are hidden, and there's no audio
			const draft = draftOf(dir);
			expect(draft.tracks.map((track) => track.type)).toEqual(["video", "video", "text"]);
			expect(draft.materials.videos.at(-1)?.path).toBe(join(dir, "capcut", "text-overlay.mov"));
			expect(draft.tracks[2]?.segments.map((segment) => segment.visible)).toEqual([false]);
			// AND the steps name only what the project holds
			expect(readFileSync(join(dir, "capcut", "README.txt"), "utf8")).toContain(
				"has the clips, captions and the styled-caption overlay on the timeline",
			);
		});
	});
});
