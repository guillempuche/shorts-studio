import { chmodSync, rmSync, writeFileSync } from "node:fs";
import { isScriptApproved, type Post } from "@shorts-studio/domain/post";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import type { Context } from "../context.ts";
import { type Freshness, UP_TO_DATE, type WorldToFix } from "../manifest/freshness.ts";
import { readPost } from "../post-store.ts";
import { testContext } from "../test/context.ts";
import { run, runFailure } from "../test/fakes.ts";
import { stepsOf } from "../test/post-status.ts";
import {
	approveAsIs,
	approvedAsIs,
	type PostFields,
	readyForImages,
	seedPost,
	seedUpToDate,
	withDraft,
} from "../test/posts.ts";
import { seedWorld } from "../test/worlds.ts";
import { worldFile } from "../world-files.ts";
import { usableWorld } from "../worlds.ts";
import { beatSet } from "./beat.ts";
import { postCreate } from "./post.ts";
import { postShow } from "./post-show.ts";
import { worldAdd } from "./world.ts";

const MODE = { dryRun: false, confirmed: true } as const;
const SLUG = "2026-11-04-worlds";

const create = (ctx: Context, world: string | undefined) =>
	postCreate.run(
		{ post: SLUG, title: undefined, notes: undefined, mode: undefined, brand: undefined, world },
		ctx,
		MODE,
	);

const setWorld = (ctx: Context, beat: number, world: string) =>
	beatSet.run(
		{
			post: SLUG,
			beats: undefined,
			from: undefined,
			beat,
			prompt: undefined,
			moment: undefined,
			motion: undefined,
			characters: undefined,
			world,
			continues: undefined,
		},
		ctx,
		MODE,
	);

const postOf = (ctx: Context) => Effect.runPromise(readPost(ctx, SLUG));

/** A data folder with the worlds daylight and dream. */
const withWorlds = (ctx: Context): Context => {
	seedWorld(ctx, "daylight", { style: "soft daylight" });
	seedWorld(ctx, "dream", { style: "pastel haze" });
	return ctx;
};

describe("post create --world", () => {
	it("should record the world asked for", async () => {
		// GIVEN the worlds daylight and dream
		const ctx = withWorlds(testContext());

		// WHEN a post is created in daylight
		const result = await run(create(ctx, "daylight"));

		// THEN post.json names daylight
		expect(result.world).toBe("daylight");
		expect((await postOf(ctx)).world).toBe("daylight");
	});

	it("should record the brand's default world, which a later default doesn't change", async () => {
		// GIVEN a brand whose default world is daylight
		const ctx = withWorlds(testContext({ brand: { defaultWorld: "daylight" } }));

		// WHEN a post is created without --world, and the default later becomes dream
		await run(create(ctx, undefined));
		const later = { ...ctx, brand: { ...ctx.brand, defaultWorld: "dream" } };

		// THEN the post still names daylight
		expect((await Effect.runPromise(readPost(later, SLUG))).world).toBe("daylight");
	});

	it("should refuse a misspelt world, suggest the closest, and create nothing", async () => {
		// GIVEN the worlds daylight and dream
		const ctx = withWorlds(testContext());

		// WHEN a post is created in dayligt
		const error = await runFailure(create(ctx, "dayligt"));

		// THEN it fails with usage, suggesting daylight, and there's no post
		expect(error.code).toBe("usage");
		expect(error.fix).toContain("daylight");
		expect(error.nextSteps?.[0]?.args).toMatchObject({ world: "daylight" });
		await runFailure(readPost(ctx, SLUG));
	});

	it("should make a post without a world when the brand's default has no file, saying so", async () => {
		// GIVEN a brand whose default world isn't there
		const ctx = testContext({ brand: { defaultWorld: "gone" } });

		// WHEN a post is created
		const result = await run(create(ctx, undefined));

		// THEN it has no world, and the note names the default
		expect((await postOf(ctx)).world).toBeUndefined();
		expect(result.worldNote).toContain("gone");
	});
});

describe("beat set world", () => {
	it("should give one beat its own world, and take it back with an empty one", async () => {
		// GIVEN a post in daylight
		const ctx = withWorlds(testContext());
		await seedPost(ctx, SLUG, { ...readyForImages(), world: "daylight" });

		// WHEN beat 1 is set to dream, then back to the post's world
		await run(setWorld(ctx, 1, "dream"));
		const moved = (await postOf(ctx)).beats?.items[1]?.world;
		await run(setWorld(ctx, 1, ""));

		// THEN it was in dream, then took the post's world again
		expect(moved).toBe("dream");
		expect((await postOf(ctx)).beats?.items[1]).not.toHaveProperty("world");
	});

	it("should refuse a world with no file and save nothing", async () => {
		// GIVEN a post with beats
		const ctx = withWorlds(testContext());
		await seedPost(ctx, SLUG, readyForImages());
		const before = (await postOf(ctx)).revision;

		// WHEN beat 1 is set to drem
		const error = await runFailure(setWorld(ctx, 1, "drem"));

		// THEN it's a usage error suggesting dream, and nothing changed
		expect(error.code).toBe("usage");
		expect(error.fix).toContain("dream");
		expect((await postOf(ctx)).revision).toBe(before);
	});

	it("should need the script approved again when a beat moves to another world", async () => {
		// GIVEN an approved post in daylight
		const ctx = withWorlds(testContext());
		await seedPost(ctx, SLUG, { ...readyForImages(), world: "daylight" });
		await approveAsIs(ctx, SLUG);
		expect(isScriptApproved(await postOf(ctx))).toBe(true);

		// WHEN beat 1 moves to dream
		await run(setWorld(ctx, 1, "dream"));

		// THEN the approval no longer holds, and post show says the world of beat 1 changed
		expect(isScriptApproved(await postOf(ctx))).toBe(false);
		const shown = await run(postShow.run({ post: SLUG }, ctx, MODE));
		expect(JSON.stringify(shown)).toContain("the world of beat 1");
	});
});

describe("next steps when a world can't be read", () => {
	const FILE = "/data/worlds/dream.json";
	const dream = (why: WorldToFix["why"], beats: ReadonlyArray<number>): WorldToFix => ({
		why,
		name: "dream",
		file: FILE,
		problem: 'no field takes "stile"',
		beats,
	});
	const without = (
		worlds: ReadonlyArray<WorldToFix>,
		fresh: Partial<Freshness> = {},
	): Freshness => ({ ...UP_TO_DATE, unreadableWorlds: worlds, ...fresh });
	/** A post in dream, its script approved as it stands there. */
	const inDream = (fields: PostFields): Post => ({
		manifestVersion: 1,
		slug: SLUG,
		createdAt: "2026-11-04T09:00:00.000Z",
		revision: 1,
		...approvedAsIs({ world: "dream", ...fields }),
	});
	const { draft: _, ...withImages } = withDraft();
	/** A draft the user decided on, or one that waits for them; `hinted` as its world's hints left it. */
	const drafted = (hinted: boolean, decision?: "approve" | "fix" | "reject"): PostFields => {
		const fields = withDraft();
		return {
			...fields,
			...(fields.draft && { draft: { ...fields.draft, ...(hinted ? { hinted: true } : {}) } }),
			...(decision && {
				review: { decision, at: "2026-11-04T20:00:00.000Z", draftHash: "d1", note: "slower" },
			}),
		};
	};
	/** Each step as its tool, else its command, else who takes it. */
	const names = (post: Post, fresh: Freshness) =>
		stepsOf(post, fresh).map((step) =>
			[step.or ? "or " : "", step.tool ?? step.cli?.split(" --")[0] ?? step.by].join(""),
		);
	const image = (beat: number, why: "none" | "pending", flagged?: true) => ({
		beat,
		imported: false,
		why,
		...(flagged && { flagged }),
	});
	const STALE = { draft: "stale", exportMatches: false } as const;
	/** As STALE, for a draft made with hints while one of its worlds can't be read. */
	const UNJUDGED = { ...STALE, canJudgeDraft: false } as const;

	it("should show a broken world's repair before the draft, and save only after the user's yes", () => {
		// GIVEN a post ready for its draft, the world of beat 1 with a misspelt key
		const post = inDream(withImages);
		const fresh = without([dream("broken", [1])]);

		// WHEN its next steps are worked out
		const [fix] = stepsOf(post, fresh);

		// THEN the agent shows the repair and asks the user, then the draft renders
		expect(names(post, fresh)).toEqual(["world_add", "draft_render"]);
		expect(fix?.args).toEqual({ name: "dream", repair: "show" });
		expect(fix?.note).toBe(
			`the world dream, used by beat 1, can't be used (no field takes "stile"). This saves nothing: tell the user what's wrong and what it would change, and save only after their yes. They can also correct ${FILE} by hand`,
		);
	});

	it("should offer to make a deleted world again, or another with what that costs, before the approval", () => {
		// GIVEN a post whose script waits for approval, the world of both beats deleted
		const post = { ...inDream(withImages), script: { file: "script.md", hash: "s" } };
		const fresh = without([dream("gone", [0, 1])]);

		// WHEN its next steps are worked out
		const [restore, again, another] = stepsOf(post, fresh);

		// THEN the user restores the file, has it made again or picks another, before the approval
		expect(names(post, fresh)).toEqual([
			"user",
			"or world_add",
			"or beat_set",
			"shorts-studio script approve",
		]);
		expect(restore?.note).toBe(
			`the user restores ${FILE}: the world dream, used by beats 0, 1, is gone`,
		);
		expect(again?.args).toEqual({ name: "dream", style: "<style>" });
		expect(again?.note).toBe(
			"makes it again, with the style the user says or confirms, never one you invent: post history has the style of each image made in dream, with the brand's own at its end, its model, and the avoid list if that model was sent it. Pass the avoid list and model too if the world had them, and ask about its draft hints and test scenes, which aren't recorded. Images already made stay; if it had reference pictures and they're gone too, the script needs the user's approval again, and its images may be made and paid for again",
		);
		expect(another?.fill).toEqual(["beats"]);
		expect(another?.note).toBe(
			'once the user chose another world for beats 0, 1 (world list), each as {"beat": 0, "world": "<world>"}: the script then needs the user\'s approval again, and images made in dream are made and paid for again, except imported ones. One the user picked stays only if neither world has reference pictures and the image it carries on from stays too',
		);
	});

	it("should say a draft is rendered and reviewed again when another world changes it", () => {
		// GIVEN an approved draft whose world was then deleted
		const post = inDream(drafted(true, "approve"));

		// WHEN its next steps are worked out
		const [, again, another] = stepsOf(post, without([dream("gone", [0, 1])], UNJUDGED));

		// THEN the draft stays only with the same hints, and the price of another world includes it
		expect(again?.note).toContain("so does the draft if its draft hints are the same");
		expect(another?.note).toMatch(
			/If any image or draft hint changes, the draft needs a new render and review$/,
		);
	});

	it("should ask to make a file readable when it can't be opened", () => {
		// GIVEN a world whose file is there and won't open
		const post = inDream(withImages);
		const fresh = without([dream("unopenable", [0])]);

		// WHEN its next steps are worked out
		// THEN the only fix is the user's, before the draft
		expect(names(post, fresh)).toEqual(["user", "draft_render"]);
		expect(stepsOf(post, fresh)[0]?.note).toBe(
			`the user makes ${FILE} readable: the world dream, used by beat 0, can't be opened`,
		);
	});

	it("should give each unreadable world its own steps", () => {
		// GIVEN one world gone and another broken
		const post = inDream(withImages);
		const fresh = without([dream("gone", [0]), { ...dream("broken", [1]), name: "neon" }]);

		// WHEN its next steps are worked out
		// THEN each has its fix, then what the agent can do about it
		expect(names(post, fresh)).toEqual([
			"user",
			"or world_add",
			"or beat_set",
			"world_add",
			"draft_render",
		]);
	});

	it.each([false, true])(
		"should keep an approved draft's steps after the world's (rendered with hints: %s)",
		(hinted) => {
			// GIVEN an approved draft whose world was then deleted
			const post = inDream(drafted(hinted, "approve"));
			const fresh = without([dream("gone", [0, 1])], hinted ? UNJUDGED : {});

			// WHEN its next steps are worked out
			// THEN the world comes first, and nothing is rendered or reviewed again
			expect(names(post, fresh)).toEqual([
				"user",
				"or world_add",
				"or beat_set",
				"capcut_export",
				"user",
				"post_finalize",
			]);
		},
	);

	it("should put the world before a storyteller's finalize only when the draft had its hints", () => {
		// GIVEN a storyteller's approved draft, its world then deleted
		const plain = inDream({ ...drafted(false, "approve"), mode: "storyteller" });
		const hinted = inDream({ ...drafted(true, "approve"), mode: "storyteller" });
		const gone = [dream("gone", [0, 1])];

		// WHEN its next steps are worked out
		// THEN a draft without hints is finished as it is, and one with them waits for the world
		expect(names(plain, without(gone))).toEqual(["post_finalize"]);
		expect(names(hinted, without(gone, UNJUDGED))).toEqual([
			"user",
			"or world_add",
			"or beat_set",
			"post_finalize",
		]);
	});

	it.each([false, true])(
		"should leave a rejected draft to the user (rendered with hints: %s)",
		(hinted) => {
			// GIVEN a rejected draft whose world was then deleted
			const post = inDream(drafted(hinted, "reject"));
			const fresh = without([dream("gone", [0, 1])], hinted ? UNJUDGED : {});

			// WHEN its next steps are worked out
			// THEN they ask the user whether to rework or archive
			expect(names(post, fresh)).toEqual(["user", "post_archive"]);
		},
	);

	it("should put the user's notes, then the world, before the render of a fix", () => {
		// GIVEN a draft the user asked to fix, its inputs changed since, and a broken world
		const post = inDream(drafted(false, "fix"));
		const fresh = without([dream("broken", [1])], STALE);

		// WHEN its next steps are worked out
		const steps = stepsOf(post, fresh);

		// THEN the note comes first, then the world's fix, then the render
		expect(steps[0]?.note).toContain("slower");
		expect(names(post, fresh)).toEqual(["agent", "world_add", "draft_render"]);
	});

	it("should put the world before the new render of a hinted draft that waits for its review", () => {
		// GIVEN a draft rendered with hints, not reviewed yet, its world then broken
		const post = inDream(drafted(true));
		const fresh = without([dream("broken", [1])], UNJUDGED);

		// WHEN its next steps are worked out
		// THEN the world is fixed before the render and the review
		expect(names(post, fresh)).toEqual([
			"world_add",
			"draft_render",
			"user",
			"shorts-studio post review",
		]);
	});

	it("should make another beat's image without waiting for the world", () => {
		// GIVEN only beat 1 needs an image, and beat 0's world is broken
		const post = inDream(withImages);
		const fresh = without([dream("broken", [0])], { images: [image(1, "none")] });

		// WHEN its next steps are worked out
		// THEN they start at beat 1's image
		expect(names(post, fresh)).toEqual(["image_generate"]);
		expect(stepsOf(post, fresh)[0]?.args).toMatchObject({ beat: "1" });
	});

	it("should fetch an image already paid for before the world's steps", () => {
		// GIVEN beat 0's image in flight and beat 1 without one, both in a deleted world
		const post = inDream(withImages);
		const fresh = without([dream("gone", [0, 1])], {
			images: [{ ...image(0, "pending"), fetchable: true }, image(1, "none")],
		});

		// WHEN its next steps are worked out
		const steps = stepsOf(post, fresh);

		// THEN beat 0 is fetched on its own, then the world, then beat 1
		expect(names(post, fresh)).toEqual([
			"image_generate",
			"user",
			"or world_add",
			"or beat_set",
			"image_generate",
		]);
		expect(steps[0]?.args).toMatchObject({ beat: "0", dryRun: true });
		expect(steps[4]?.args).toMatchObject({ beat: "1", dryRun: true });
	});

	it("should not fetch apart a paid image the run can't fetch without the world", () => {
		// GIVEN beat 0's image in flight, its request no longer what the beat asks for
		const post = inDream(withImages);
		const fresh = without([dream("gone", [0, 1])], {
			images: [image(0, "pending"), image(1, "none")],
		});

		// WHEN its next steps are worked out
		// THEN the world comes before every image
		expect(names(post, fresh)).toEqual(["user", "or world_add", "or beat_set", "image_generate"]);
	});

	it("should keep a flagged image's two choices together, after the world's steps", () => {
		// GIVEN the safety checker flagged beat 1's image, and its world is broken
		const post = inDream(withImages);
		const fresh = without([dream("broken", [1])], { images: [image(1, "none", true)] });

		// WHEN its next steps are worked out
		// THEN the note about the flag, the world's fix, then a new prompt or a reroll
		expect(names(post, fresh)).toEqual(["agent", "world_add", "beat_set", "or image_generate"]);
	});

	it("should put the world before both of an explorer's choices", () => {
		// GIVEN an explorer's post with every image and no draft, and a broken world
		const post = inDream({ ...withImages, mode: "explorer" });

		// WHEN its next steps are worked out
		// THEN the world is fixed before trying looks or rendering, which both need it
		expect(names(post, without([dream("broken", [1])]))).toEqual([
			"world_add",
			"image_generate",
			"or draft_render",
		]);
	});

	it("should leave steps that need no world as they are", () => {
		// GIVEN posts that need a transcript, prompts or a review, or are published or archived
		const final = { file: "final.mp4", hash: "f", at: "2026-11-05T09:00:00.000Z" };
		const posted = {
			...drafted(true, "approve"),
			final,
			published: [
				{ platform: "instagram", url: "https://x", at: "2026-11-05T10:00:00.000Z" } as const,
			],
		};
		const beats = readyForImages().beats;
		const noPrompts: PostFields = {
			...withImages,
			...(beats && {
				beats: { ...beats, items: beats.items.map(({ prompt: _prompt, ...beat }) => beat) },
			}),
		};
		const cases: ReadonlyArray<readonly [PostFields, Partial<Freshness>]> = [
			[withImages, { transcript: "none" }],
			[noPrompts, {}],
			[drafted(false), {}],
			[posted, STALE],
			[{ ...posted, archivedAt: "2026-11-06T09:00:00.000Z" }, STALE],
		];

		for (const [fields, fresh] of cases) {
			// WHEN a world they use is gone
			const post = inDream(fields);
			// THEN their steps are what they'd be with it there
			expect(stepsOf(post, without([dream("gone", [0, 1])], fresh))).toEqual(
				stepsOf(post, { ...UP_TO_DATE, ...fresh }),
			);
		}
	});

	describe("with the world's file on disk", () => {
		/** A post ready for its draft with beat 1 in dream. */
		const seedInDream = async (ctx: Context) => {
			const { items, ...beats } = withImages.beats ?? { inputHash: "b", items: [] };
			return seedUpToDate(ctx, SLUG, {
				...withImages,
				beats: {
					...beats,
					items: items.map((beat) =>
						beat.index === 1 && beat.image !== undefined
							? {
									...beat,
									world: "dream",
									image: { ...beat.image, world: "dream" },
								}
							: beat,
					),
				},
			}).then(() => approveAsIs(ctx, SLUG));
		};
		const show = (ctx: Context) => run(postShow.run({ post: SLUG }, ctx, MODE));

		it("should name what's wrong with a broken file, and go on once it's fixed", async () => {
			// GIVEN a post ready for its draft, its world's style key misspelt by hand
			const ctx = withWorlds(testContext());
			await seedInDream(ctx);
			seedWorld(ctx, "dream", { stile: "pastel haze" });

			// WHEN it's shown
			const broken = await show(ctx);

			// THEN the repair's step names the file, the beat and the key
			expect(broken.nextSteps.map((step) => step.tool ?? step.by)).toEqual([
				"world_add",
				"draft_render",
			]);
			expect(broken.nextSteps[0]?.note).toContain(worldFile(ctx, "dream"));
			expect(broken.nextSteps[0]?.note).toContain("beat 1");
			expect(broken.nextSteps[0]?.note).toContain("stile");

			// WHEN the file is right again
			seedWorld(ctx, "dream", { style: "pastel haze" });

			// THEN the draft is next
			expect((await show(ctx)).nextSteps.map((step) => step.tool)).toEqual(["draft_render"]);
		});

		it("should say a deleted world is gone", async () => {
			// GIVEN a post ready for its draft, its world deleted
			const ctx = withWorlds(testContext());
			await seedInDream(ctx);
			rmSync(worldFile(ctx, "dream"));

			// WHEN it's shown
			const [restore] = (await show(ctx)).nextSteps;

			// THEN the user restores it
			expect(restore?.note).toContain("the user restores");
			expect(restore?.note).toContain("is gone");
		});

		it("should go back to the export of an approved draft once the same file is back", async () => {
			// GIVEN an approved draft rendered with its world's grade
			const ctx = testContext();
			const graded = { style: "pastel haze", draft: { grade: "faded" } };
			seedWorld(ctx, "dream", graded);
			const { beats, ...fields } = drafted(false, "approve");
			const made = beats?.items.map((beat) =>
				beat.image === undefined ? beat : { ...beat, image: { ...beat.image, world: "dream" } },
			);
			const post = { ...fields, world: "dream", beats: { inputHash: "b", items: made ?? [] } };
			await seedUpToDate(ctx, SLUG, approvedAsIs(post));

			// WHEN the world is deleted, then restored as it was
			rmSync(worldFile(ctx, "dream"));
			const away = await show(ctx);
			seedWorld(ctx, "dream", graded);
			const back = await show(ctx);

			// THEN the world comes first while it's away, and the export once it's back
			expect(away.nextSteps[0]?.note).toContain("the user restores");
			expect(away.nextSteps.map((step) => step.tool)).toContain("post_finalize");
			expect(back.nextSteps[0]?.tool).toBe("capcut_export");
		});

		it.each([
			["the same", { grade: "faded" }, "capcut_export"],
			["other", {}, "draft_render"],
		] as const)(
			"should need a new draft after a repair only when the hints change (%s hints)",
			async (_, flags, next) => {
				// GIVEN an approved draft rendered with its world's grade, which was then mistyped
				const ctx = testContext();
				seedWorld(ctx, "dream", { style: "pastel haze", draft: { grade: "faded" } });
				const { beats, ...fields } = drafted(false, "approve");
				const made = beats?.items.map((beat) =>
					beat.image === undefined ? beat : { ...beat, image: { ...beat.image, world: "dream" } },
				);
				const post = { ...fields, world: "dream", beats: { inputHash: "b", items: made ?? [] } };
				await seedUpToDate(ctx, SLUG, approvedAsIs(post));

				// WHEN the repair is saved, with or without the grade it had
				const add = (input: object) =>
					run(worldAdd.run({ name: "dream", ...flags, ...input } as never, ctx, MODE));
				seedWorld(ctx, "dream", { style: "pastel haze", draft: { grade: "sepia" } });
				const { repair } = await add({ repair: "show" });
				await add({ repair: "save", repairHash: repair?.repairHash });

				// THEN the draft stands only with the hints it was made with
				expect((await show(ctx)).nextSteps[0]?.tool).toBe(next);
			},
		);

		it.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
			"should still show the post when the file can't be opened",
			async () => {
				// GIVEN a post ready for its draft, and no permission to read its world
				const ctx = withWorlds(testContext());
				await seedInDream(ctx);
				const file = worldFile(ctx, "dream");
				chmodSync(file, 0o000);

				// WHEN it's shown
				const [fix] = (await show(ctx)).nextSteps;
				const error = await runFailure(usableWorld(ctx, "dream"));
				chmodSync(file, 0o644);

				// THEN the user makes the file readable
				expect(fix?.note).toContain(`the user makes ${file} readable`);
				// AND a command that needs the world stops with the same step
				expect(error.nextSteps?.[0]).toMatchObject({
					by: "user",
					note: `the user makes ${file} readable: the world dream can't be opened`,
				});
			},
		);

		it("should not read a broken file as gone when it isn't JSON", async () => {
			// GIVEN a world's file cut off mid-way
			const ctx = withWorlds(testContext());
			await seedInDream(ctx);
			writeFileSync(worldFile(ctx, "dream"), '{"style": "pas');

			// WHEN it's shown
			const [fix] = (await show(ctx)).nextSteps;

			// THEN its repair is shown
			expect(fix?.args).toEqual({ name: "dream", repair: "show" });
		});
	});
});
