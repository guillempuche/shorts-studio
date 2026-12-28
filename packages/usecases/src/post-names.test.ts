// Which post a name without its date stands for, and which commands need the full slug. Run
// through the registry where the operation matters, since that's where the names are resolved.

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cliOf, commandPath, typed } from "@shorts-studio/kernel";
import { Effect, Schema } from "effect";
import { describe, expect, it } from "vitest";
import type { Context } from "./context.ts";
import { readLedger, reserve } from "./ledger.ts";
import { isUserDecision } from "./manifest/user-decisions.ts";
import { defineOperation, p, stepArgs } from "./operation.ts";
import { type AppOperation, operations } from "./operations/index.ts";
import { withPostBrand } from "./post-brand.ts";
import { dateNote, fullNames, shortNamesIn, withPostNames } from "./post-names.ts";
import { minePath, postDir } from "./post-store.ts";
import { fakeBrands } from "./test/brands.ts";
import { testContext } from "./test/context.ts";
import { fakePorts, run, runFailure } from "./test/fakes.ts";
import { type PostFields, seedPost } from "./test/posts.ts";

const DEMO = "2026-11-04-demo";
const CONFIRMED = { dryRun: false, confirmed: true } as const;
const DRY_RUN = { dryRun: true, confirmed: false } as const;

const named = (name: string): AppOperation => {
	const op = operations.find((each) => each.name === name);
	if (op === undefined) throw new Error(`No operation ${name}`);
	return op;
};

const shortNames = (ctx: Context, post: string, op = "post_show") =>
	run(shortNamesIn(named(op), { post }, ctx));

describe("a name without its date", () => {
	it("should stand for the one post that has it", async () => {
		// GIVEN one post called demo, and one whose name only ends in it
		const ctx = testContext();
		await seedPost(ctx, DEMO);
		await seedPost(ctx, "2026-11-04-my-demo");

		// WHEN demo is looked up
		const found = await shortNames(ctx, "demo");

		// THEN it's the post called exactly that
		expect(found).toEqual([{ name: "demo", slug: DEMO }]);
	});

	it.each([
		["a full slug", DEMO],
		["a name no post has", "nope"],
		["a date no post has", "2026-11-09-demo"],
		["a saved collection", "saved/demo"],
		["an empty name", ""],
		["a name that isn't a slug", "../demo"],
	])("should leave %s as it is", async (_what, name) => {
		// GIVEN one post called demo
		const ctx = testContext();
		await seedPost(ctx, DEMO);

		// WHEN the name is looked up
		// THEN it stands for no other post
		expect(await shortNames(ctx, name)).toEqual([]);
	});

	it("should stand for none when several posts have it, an archived one included", async () => {
		// GIVEN two posts called demo, the older one archived
		const ctx = testContext();
		await seedPost(ctx, "2026-11-03-demo", { archivedAt: "2026-11-03T20:00:00.000Z" });
		await seedPost(ctx, DEMO);

		// WHEN demo is looked up, and shown
		const found = await shortNames(ctx, "demo");
		const error = await runFailure(named("post_show").run({ post: "demo" }, ctx, CONFIRMED));

		// THEN it stands for neither, and the command names both, newest first
		expect(found).toEqual([]);
		expect(error.code).toBe("not-found");
		expect(error.fix).toContain(`${DEMO}, 2026-11-03-demo`);
	});

	it("should count a post that can't be read", async () => {
		// GIVEN a post called demo whose post.json is cut off
		const ctx = testContext();
		await seedPost(ctx, DEMO);
		writeFileSync(join(postDir(ctx, DEMO), "post.json"), "{ cut off");

		// WHEN it is shown as demo
		const error = await runFailure(named("post_show").run({ post: "demo" }, ctx, CONFIRMED));

		// THEN it fails on that post's file, not as a post that isn't there
		expect(error.code).toBe("failed");
		expect(error.message).toContain(DEMO);
	});

	it("should give way to a post whose slug is exactly that name", async () => {
		// GIVEN an undated post demo beside the dated one
		const ctx = testContext();
		await seedPost(ctx, DEMO);
		await seedPost(ctx, "demo");

		// WHEN demo is looked up
		// THEN it's the undated post, as given
		expect(await shortNames(ctx, "demo")).toEqual([]);
	});

	it("should look past a folder of that name with no post in it", async () => {
		// GIVEN a leftover folder demo beside the dated post
		const ctx = testContext();
		await seedPost(ctx, DEMO);
		mkdirSync(join(minePath(ctx), "demo"));

		// WHEN demo is looked up
		// THEN it's the dated post
		expect(await shortNames(ctx, "demo")).toEqual([{ name: "demo", slug: DEMO }]);
	});

	it("should name each post of a list once", async () => {
		// GIVEN two posts
		const ctx = testContext();
		await seedPost(ctx, DEMO);
		await seedPost(ctx, "2026-11-04-other");

		// WHEN a command is given demo both ways, and the other post
		const { input } = await run(
			fullNames(named("post_show"), { post: `demo, ${DEMO},other` }, ctx, CONFIRMED),
		);

		// THEN each post is there once, by its full slug
		expect(input.post).toBe(`${DEMO},2026-11-04-other`);
	});

	it("should name the source of a fork, not the new post", async () => {
		// GIVEN a post called demo
		const ctx = testContext();
		await seedPost(ctx, DEMO);

		// WHEN a fork is given demo as both
		const { input } = await run(
			fullNames(named("post_fork"), { from: "demo", post: "demo" }, ctx, CONFIRMED),
		);

		// THEN only the source becomes the full slug
		expect(input).toEqual({ from: DEMO, post: "demo" });
	});
});

describe("a command run on a name without its date", () => {
	it("should use the brand the post was made for", async () => {
		// GIVEN a post called demo made for north
		const ctx = testContext();
		await seedPost(ctx, DEMO, { brand: "north" });
		// A command that says which post and brand it ran with.
		const seen: Array<string | undefined> = [];
		const command = defineOperation({
			name: "draft_render",
			description: "Says what it ran with",
			params: { post: p.string("Post slug") },
			output: Schema.Struct({}),
			surface: "cli-and-mcp",
			spends: false,
			hints: { readonly: true, destructive: false, idempotent: true, openWorld: false },
			run: (input, runCtx) =>
				Effect.sync(() => {
					seen.push(input.post, runCtx.brandProfile?.name);
					return {};
				}),
		});

		// WHEN it runs on demo
		await run(
			withPostNames(withPostBrand(command)).run({ post: "demo" }, ctx, CONFIRMED),
			fakePorts({ brands: fakeBrands({ north: { brand: {} } }) }),
		);

		// THEN it ran on the full slug, with north
		expect(seen).toEqual([DEMO, "north"]);
	});

	it("should count what it spends on the post's own slug", async () => {
		// GIVEN a post called demo with audio to transcribe
		const ctx = testContext();
		await seedPost(ctx, DEMO, {
			audio: {
				file: "audio/audio.m4a",
				hash: "a",
				origin: "mine",
				kind: "speech",
				durationSec: 120,
				source: "talk.m4a",
			},
		});

		// WHEN it is transcribed as demo, which needs no --yes
		await run(
			named("audio_transcribe").run({ post: "demo", force: false }, ctx, {
				dryRun: false,
				confirmed: false,
			}),
		);

		// THEN the ledger holds it under the full slug
		const entries = await run(readLedger(ctx));
		expect(new Set(entries.map((entry) => entry.post))).toEqual(new Set([DEMO]));
	});
});

describe("budget show on the name of a post that's gone", () => {
	it("should show that name's own spending, not another post's", async () => {
		// GIVEN a deleted post called demo that spent $0.50, and a later post with a date in front
		const ctx = testContext();
		await seedPost(ctx, DEMO);
		await run(
			reserve(ctx, {
				provider: "fake-images",
				model: "fake-fast",
				post: "demo",
				unit: "image",
				units: 1,
				usdPerUnit: 0.5,
				usd: 0.5,
			}),
		);

		// WHEN the budget is shown for demo
		const shown = await run(
			named("budget_show").run({ post: "demo", by: undefined }, ctx, {
				dryRun: false,
				confirmed: false,
			}),
		);

		// THEN it lists what demo spent
		expect(shown).toMatchObject({ posts: [{ post: "demo", usd: 0.5 }] });
	});
});

describe("commands that need the full slug", () => {
	const refusal = async (name: string, input: Record<string, unknown>) => {
		const ctx = testContext();
		await seedPost(ctx, DEMO);
		return runFailure(named(name).run({ post: "demo", ...input }, ctx, CONFIRMED));
	};

	it("should give a confirmed paid run its dry run on the full slug", async () => {
		// GIVEN a post called demo
		// WHEN its images are made with --yes
		const error = await refusal("image_generate", { beat: 1, reroll: false });

		// THEN it's a usage error whose step is the dry run, with the flags given
		expect(error.code).toBe("usage");
		expect(error.message).toContain(`demo is ${DEMO}`);
		expect(error.nextSteps).toEqual([
			{
				by: "agent",
				cli: `image generate --post ${DEMO} --beat 1 --dry-run`,
				tool: "image_generate",
				args: { post: DEMO, beat: 1, dryRun: true },
			},
		]);
	});

	it.each(["post_archive", "carousel_remove"])(
		"should give %s, which removes, the same command on the full slug",
		async (name) => {
			// GIVEN a post called demo
			// WHEN the command runs on demo
			const error = await refusal(name, name === "carousel_remove" ? { platform: "tiktok" } : {});

			// THEN it's a usage error whose step names the post in full
			expect(error.code).toBe("usage");
			expect(error.nextSteps?.[0]).toMatchObject({ tool: name, args: { post: DEMO } });
		},
	);

	it("should give a decision to the user, on the full slug", async () => {
		// GIVEN a post called demo
		// WHEN its script is approved as demo
		const error = await refusal("script_approve", {});

		// THEN it waits on the user, with the command in full
		expect(error.code).toBe("needs-approval");
		expect(error.nextSteps).toEqual([
			expect.objectContaining({ by: "user", cli: `shorts-studio script approve --post ${DEMO}` }),
		]);
	});

	it("should count every CLI-only command on a post as a decision", () => {
		// GIVEN the commands that need a post and aren't on MCP
		const cliOnly = operations.filter(
			(op) =>
				op.surface === "cli-only" &&
				op.params["post"] !== undefined &&
				op.params["post"].optional !== true,
		);

		// THEN each is on the list of the user's decisions, so none takes a short name
		expect(cliOnly.length).toBeGreaterThan(0);
		for (const op of cliOnly) {
			expect(isUserDecision(commandPath(op.name).join(" ")), op.name).toBe(true);
		}
	});

	it("should let a dry run and a free run go ahead", async () => {
		// GIVEN a post called demo
		const ctx = testContext();
		await seedPost(ctx, DEMO);
		const op = named("image_generate");

		// WHEN a dry run, and a run nobody confirmed the cost of, are given demo
		const dry = await run(fullNames(op, { post: "demo" }, ctx, DRY_RUN));
		const free = await run(
			fullNames(op, { post: "demo" }, ctx, { dryRun: false, confirmed: false }),
		);

		// THEN both run on the post
		expect([dry.input.post, free.input.post]).toEqual([DEMO, DEMO]);
	});
});

/** What a post holds, by the command that would replace it. */
const HELD = {
	audio: {
		file: "audio/audio.m4a",
		hash: "a",
		origin: "mine",
		kind: "speech",
		durationSec: 10,
		source: "talk.m4a",
	},
	script: { file: "script.md", hash: "s" },
	final: { file: "final.mp4", hash: "f", at: "2026-11-04T10:00:00.000Z" },
	carousel: { platforms: ["tiktok"], slides: [] },
	beats: { inputHash: "b", items: [{ index: 0, start: 0, end: 2, text: "one", prompt: "a door" }] },
} satisfies PostFields;

describe("commands that would replace what a post holds", () => {
	/** The refusal `name` gives for demo, or undefined when it takes the short name. */
	const refusalOn = (ctx: Context, name: string, input: Record<string, unknown>) =>
		Effect.runPromise(
			fullNames(named(name), { post: "demo", ...input }, ctx, CONFIRMED).pipe(
				Effect.as(undefined),
				Effect.catch((error) => Effect.succeed(error)),
			),
		);

	it.each([
		["source_import", { file: "new.m4a", origin: "mine", kind: "speech" }, "audio", "has audio"],
		["source_download", { url: "https://example.com/reel/1/" }, "audio", "has audio"],
		["script_set", { text: "# A new hook" }, "script", "has a script"],
		["post_finalize", { file: "final.mp4" }, "final", "has a final video"],
		["carousel_set", { slides: [{ title: "One" }] }, "carousel", "has slides"],
		["beat_plan", { force: true }, "beats", "have prompts"],
	] as const)(
		"should refuse %s on a post that has it already, and take it on one that doesn't",
		async (name, input, held, says) => {
			// GIVEN an older post called demo that holds it, and in another folder one that holds nothing
			const holding = testContext();
			await seedPost(holding, DEMO, { [held]: HELD[held] });
			const empty = testContext();
			await seedPost(empty, DEMO);

			// WHEN the command is given demo in each
			const refused = await refusalOn(holding, name, input);
			const taken = await refusalOn(empty, name, input);

			// THEN the first is a usage error saying what the post has, with the whole command in full
			expect(refused?.code).toBe("usage");
			expect(refused?.message).toContain(`demo is ${DEMO}, and `);
			expect(refused?.message).toContain(says);
			const command = cliOf(name, stepArgs(named(name), { post: DEMO, ...input }));
			// A CLI-only command goes to the user, whole.
			const whole = named(name).surface === "cli-only" ? typed(command) : command;
			expect(refused?.nextSteps?.[0]?.cli).toBe(whole);
			// AND the second runs
			expect(taken).toBeUndefined();
		},
	);

	it("should refuse a CapCut export over an earlier one", async () => {
		// GIVEN a post called demo
		const ctx = testContext();
		await seedPost(ctx, DEMO);

		// WHEN it is exported as demo before and after it has an export
		const first = await refusalOn(ctx, "capcut_export", {});
		mkdirSync(join(postDir(ctx, DEMO), "capcut"));
		const second = await refusalOn(ctx, "capcut_export", {});

		// THEN only the second needs the full slug
		expect(first).toBeUndefined();
		expect(second?.message).toContain("it already has an export");
	});

	it("should always refuse to record a publication", async () => {
		// GIVEN a post called demo that was never published
		const ctx = testContext();
		await seedPost(ctx, DEMO);

		// WHEN it is published as demo
		const input = { platform: "tiktok", url: "https://example.com/1" };
		const refused = await refusalOn(ctx, "post_publish", input);

		// THEN it needs the full slug
		expect(refused?.message).toContain("can't be taken off");
	});

	it("should leave the commands that change one part, or keep what was there", async () => {
		// GIVEN a post called demo that holds everything
		const ctx = testContext();
		await seedPost(ctx, DEMO, HELD);

		// WHEN commands that edit a part of it, or build a file again, are given demo
		// THEN none needs the full slug
		for (const name of ["beat_set", "copy_set", "slide_set", "clip_import", "image_import"]) {
			expect(await refusalOn(ctx, name, {}), name).toBeUndefined();
		}
		expect(await refusalOn(ctx, "beat_plan", { force: false })).toBeUndefined();
	});

	it("should leave a full slug alone", async () => {
		// GIVEN a post with a script
		const ctx = testContext();
		await seedPost(ctx, DEMO, { script: HELD.script });

		// WHEN a new script is set by its full slug
		// THEN it isn't refused
		expect(await refusalOn(ctx, "script_set", { post: DEMO, text: "# New" })).toBeUndefined();
	});
});

describe("the note on a new post's date", () => {
	const note = (ctx: Context, name = "demo") => run(dateNote(ctx, name, `2026-11-04-${name}`));

	it("should say the name works, and where it doesn't, while no other post has it", async () => {
		// GIVEN no posts
		// WHEN demo is about to be made
		const text = await note(testContext());

		// THEN it gives the slug, and says what needs it
		expect(text).toContain(DEMO);
		expect(text).toContain("take demo too");
		expect(text).toContain(
			"the full slug is needed to spend, publish, archive, decide, or replace",
		);
	});

	it.each(["2026-11-03-demo", "demo"])(
		"should name %s, which has the name already",
		async (other) => {
			// GIVEN another post called demo
			const ctx = testContext();
			await seedPost(ctx, other);

			// WHEN demo is about to be made
			const text = await note(ctx);

			// THEN it says the full slug is needed, and why
			expect(text).toContain(`need the full slug, since ${other} has the same name`);
		},
	);

	it("should count the others when there are many", async () => {
		// GIVEN three posts called demo
		const ctx = testContext();
		for (const day of ["01", "02", "03"]) await seedPost(ctx, `2026-11-${day}-demo`);

		// WHEN demo is about to be made
		// THEN it names the newest and counts the rest
		expect(await note(ctx)).toContain("since 2026-11-03-demo and 2 more have the same name");
	});

	it("should say nothing about a name that had its own date", async () => {
		// GIVEN a name with a date
		// WHEN the post keeps it
		// THEN there's nothing to say
		expect(await run(dateNote(testContext(), DEMO, DEMO))).toBeUndefined();
	});
});
