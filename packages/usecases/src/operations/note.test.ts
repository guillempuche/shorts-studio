import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { HistoryLine } from "@shorts-studio/domain/attempts";
import { Result } from "effect";
import { parse as parseYaml } from "effect/encoding/Yaml";
import { describe, expect, it } from "vitest";
import type { Context } from "../context.ts";
import { ledgerFile } from "../ledger.ts";
import { postDir } from "../post-store.ts";
import { testContext } from "../test/context.ts";
import { fakePorts, run, runFailure } from "../test/fakes.ts";
import { sharedHistory } from "../test/history.ts";
import { type FakeNotesFolder, fakeNotesFolder } from "../test/notes-folder.ts";
import { seedPost } from "../test/posts.ts";
import { noteExport } from "./note.ts";
import { postShow } from "./post-show.ts";

const SLUG = "2026-12-05-paris";
const NOTES = "/vault/shorts";
const MODE = { dryRun: false, confirmed: true } as const;

/** A context whose notes folder is `dir` (none for `null`), and a fake notes folder holding it. */
const withNotes = (
	dir: string | null = NOTES,
	notes: Readonly<Record<string, string>> = {},
): { ctx: Context; folder: FakeNotesFolder } => {
	const base = testContext();
	const ctx = dir === null ? base : { ...base, config: { notes: { dir } } };
	const folder = fakeNotesFolder();
	folder.addFolder(NOTES, notes);
	return { ctx, folder };
};

const exportNote = (ctx: Context, folder: FakeNotesFolder) =>
	run(noteExport.run({ post: SLUG }, ctx, MODE), fakePorts({ notes: folder }));

const properties = (folder: FakeNotesFolder) =>
	Result.getOrThrow(parseYaml(folder.folders.get(NOTES)?.get(SLUG)?.split("---\n")[1] ?? ""));

/** One image attempt tagged with `experiment`, in the post's history. */
const triedWith = (ctx: Context, id: string, experiment: string) => {
	const line: HistoryLine = {
		type: "attempt",
		id,
		at: "2026-12-05T10:00:00.000Z",
		job: "image",
		beat: 0,
		source: "generated",
		provider: "fal",
		model: "flux-schnell",
		seed: 1,
		prompt: "a street",
		usd: 0.003,
		ledgerId: `${id}-ledger`,
		file: `images/beat-00-${id}.jpg`,
		hash: "h",
		inputHash: "i",
		experiment,
	};
	sharedHistory.lines.set(postDir(ctx, SLUG), [
		...(sharedHistory.lines.get(postDir(ctx, SLUG)) ?? []),
		line,
	]);
};

/** What the ledger says was spent on the post. */
const spentOn = (ctx: Context, usd: number) => {
	mkdirSync(ctx.paths.data, { recursive: true });
	writeFileSync(
		ledgerFile(ctx),
		`${JSON.stringify({ id: "r1", at: "2026-12-05T10:00:00.000Z", type: "reserve", provider: "fal", model: "flux-schnell", post: SLUG, usd })}\n`,
	);
};

describe("note export", () => {
	it("should write the post's facts as properties a notes app reads", async () => {
		// GIVEN a published post with a hook, two attempts in one experiment, and 6 cents spent
		const { ctx, folder } = withNotes();
		await seedPost(ctx, SLUG, {
			brief: { title: "Paris on a budget" },
			script: { file: "script.md", hash: "s", hook: "Paris for 40 euros?" },
			published: [
				{ platform: "tiktok", url: "https://tiktok.com/@a/video/1", at: "2026-12-05T18:00:00Z" },
			],
		});
		triedWith(ctx, "0123456789ab", "question-hook");
		triedWith(ctx, "0123456789ac", "question-hook");
		spentOn(ctx, 0.06);

		// WHEN its note is exported
		const result = await exportNote(ctx, folder);

		// THEN <slug>.md holds the facts, marked as shorts-studio's
		expect(properties(folder)).toMatchObject({
			"shorts-studio": "generated",
			post: SLUG,
			title: "Paris on a budget",
			stage: "posted",
			experiments: ["question-hook"],
			hook: "Paris for 40 euros?",
			attempts: 2,
			"spent-usd": 0.06,
			tiktok: "https://tiktok.com/@a/video/1",
		});
		expect(result).toMatchObject({ file: join(NOTES, `${SLUG}.md`), unchanged: false });
	});

	it("should leave the note alone when only the sync time would change", async () => {
		// GIVEN a post whose note was just exported
		const { ctx, folder } = withNotes();
		await seedPost(ctx, SLUG);
		await exportNote(ctx, folder);

		// WHEN it's exported again, an hour later, with nothing new
		const later = { ...ctx, now: () => new Date("2026-12-05T19:00:00.000Z") };
		const result = await exportNote(later, folder);

		// THEN nothing was written the second time
		expect(result.unchanged).toBe(true);
		// AND the note isn't offered again as a next step
		expect(result.nextSteps.map((step) => step.tool)).not.toContain("note_export");
		expect(folder.writes()).toBe(1);
	});

	it("should write over its own note once a notes app rewrote its properties", async () => {
		// GIVEN its own note, rewritten by a notes app without quotes and with an old stage
		const own = "---\npost: 2026-12-05-paris\nstage: idea\nshorts-studio: generated\n---\n# Old\n";
		const { ctx, folder } = withNotes(NOTES, { [SLUG]: own });
		await seedPost(ctx, SLUG);

		// WHEN the note is exported
		await exportNote(ctx, folder);

		// THEN it's replaced with the current one
		expect(properties(folder)).toMatchObject({ stage: "idea", post: SLUG, attempts: 0 });
		expect(folder.writes()).toBe(1);
	});

	it("should refuse to write over a note that isn't its own", async () => {
		// GIVEN the user's own note at the post's path
		const mine = "---\ntags: [travel]\n---\n# My thoughts on Paris\n";
		const { ctx, folder } = withNotes(NOTES, { [SLUG]: mine });
		await seedPost(ctx, SLUG);

		// WHEN the note is exported
		const error = await runFailure(
			noteExport.run({ post: SLUG }, ctx, MODE),
			fakePorts({ notes: folder }),
		);

		// THEN it's a conflict, and the user's note is as it was
		expect(error.code).toBe("conflict");
		expect(folder.folders.get(NOTES)?.get(SLUG)).toBe(mine);
	});

	it.each([
		["unset", null, "No notes folder is set."],
		["empty", "  ", "No notes folder is set."],
		["relative", "notes/shorts", "isn't an absolute path"],
		["starting with ~", "~/notes", "isn't an absolute path"],
	])(
		"should fail naming notes.dir and SHORTS_NOTES_DIR when the folder is %s",
		async (_, dir, message) => {
			// GIVEN a post, and the notes folder set that way
			const { ctx, folder } = withNotes(dir);
			await seedPost(ctx, SLUG);

			// WHEN its note is exported
			const error = await runFailure(
				noteExport.run({ post: SLUG }, ctx, MODE),
				fakePorts({ notes: folder }),
			);

			// THEN it fails, saying how to set the folder
			expect(error.code).toBe("failed");
			expect(error.message).toContain(message);
			expect(error.fix).toContain("notes.dir");
			expect(error.fix).toContain("SHORTS_NOTES_DIR");
		},
	);

	it("should name the note export as a step once the post is published", async () => {
		// GIVEN a published post, and a notes folder set
		const { ctx, folder } = withNotes();
		await seedPost(ctx, SLUG, {
			published: [
				{ platform: "tiktok", url: "https://tiktok.com/@a/video/1", at: "2026-12-05T18:00:00Z" },
			],
		});

		// WHEN the post is shown
		const shown = await run(postShow.run({ post: SLUG }, ctx, MODE), fakePorts({ notes: folder }));

		// THEN note export comes before archiving
		const tools = shown.nextSteps.map((step) => step.tool);
		expect(tools.indexOf("note_export")).toBeGreaterThan(-1);
		expect(tools.indexOf("note_export")).toBeLessThan(tools.indexOf("post_archive"));
	});

	it.each([
		["no notes folder is set", null],
		["the notes folder isn't an absolute path", "notes"],
	])("should not name the note export when %s", async (_, dir) => {
		// GIVEN a published post, and a notes folder note export would refuse
		const { ctx, folder } = withNotes(dir);
		await seedPost(ctx, SLUG, {
			published: [
				{ platform: "tiktok", url: "https://tiktok.com/@a/video/1", at: "2026-12-05T18:00:00Z" },
			],
		});

		// WHEN the post is shown
		const shown = await run(postShow.run({ post: SLUG }, ctx, MODE), fakePorts({ notes: folder }));

		// THEN there's no note step
		expect(shown.nextSteps.map((step) => step.tool)).not.toContain("note_export");
	});
});
