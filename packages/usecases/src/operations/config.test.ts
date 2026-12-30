import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { keyFix } from "@shorts-studio/kernel";
import { BROKEN_CONFIG, tempDir, testContext } from "@shorts-studio/manifest/test";
import { Effect } from "effect";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { fakeBrands } from "../test/brands.ts";
import { fakeClipTools } from "../test/clip-tools.ts";
import { fakeImageMaker, fakeMediaTools, fakePorts, run, runFailure } from "../test/fakes.ts";
import { handEdit, seedPost } from "../test/posts.ts";
import { mergeUpdateState, updateFile } from "../update-check.ts";
import { configCheck, configShow, syncServiceOf } from "./config.ts";

const MODE = { dryRun: false, confirmed: true } as const;
const IMAGES_KEY = { env: "FAKE_IMAGES_KEY", keychain: "fake-images" };

/** A machine where ffmpeg is missing, and an image provider that needs a key. */
const brokenMachine = () =>
	fakePorts({
		mediaTools: fakeMediaTools({
			checks: [
				{ name: "ffmpeg", status: "fail", detail: "not found", fix: "Install ffmpeg." },
				{ name: "yt-dlp", status: "warn", detail: "old", fix: "Update yt-dlp." },
			],
		}),
		imageMaker: fakeImageMaker({ keys: [IMAGES_KEY] }),
	});

describe("config check (doctor)", () => {
	it("should fail with each blocking problem and its fix", async () => {
		// GIVEN a machine with no ffmpeg and the image provider's key not set
		const ctx = testContext();

		// WHEN the check runs
		const error = await runFailure(configCheck.run({}, ctx, MODE), brokenMachine());

		// THEN it fails as a missing tool, naming ffmpeg and the key, each with its fix
		expect(error.code).toBe("missing-tool");
		expect(error.message).toContain("2 blocking problems");
		expect(error.message).toMatch(/✗ ffmpeg +not found \[missing-tool\]\n +→ Install ffmpeg\./);
		expect(error.message).toMatch(
			/✗ FAKE_IMAGES_KEY +missing \(fake-images needs it\) \[missing-key\]\n +→ (`export|For this PowerShell session: `\$env:)/,
		);
		// AND a warning alone doesn't block
		expect(error.message).not.toContain("yt-dlp");
		// AND the fix names where every check is listed as data, not rows printed above
		expect(error.fix).toContain("config show --json");
		expect(error.fix).not.toContain("above");
		// AND its step is the agent's config_show
		expect(error.nextSteps[0]).toMatchObject({ by: "agent", tool: "config_show" });
	});

	it("should warn without failing when a newer release is out", async () => {
		// GIVEN the installed binary, whose last background check found a newer release
		const ctx = testContext({ release: { current: "2026.12.11-0" } });
		mergeUpdateState(updateFile(ctx.paths.cache), { checkedAt: 0, latest: "2026.12.20-0" });

		// WHEN the check runs
		const result = await run(configCheck.run({}, ctx, MODE), fakePorts());

		// THEN it passes, with a warning naming the release and the install command as its fix
		const row = result.checks.find((check) => check.name === "update");
		expect(row).toMatchObject({ status: "warn", detail: expect.stringContaining("2026.12.20-0") });
		expect(row?.fix).toMatch(/install\.(sh|ps1)/);
	});

	it("should say the release is current, and say nothing on a source run", async () => {
		// GIVEN the installed binary with nothing newer cached, and a run from source
		const installed = testContext({ release: { current: "2026.12.11-0" } });
		const source = testContext();

		// WHEN the check runs on each
		const onBinary = await run(configCheck.run({}, installed, MODE), fakePorts());
		const onSource = await run(configCheck.run({}, source, MODE), fakePorts());

		// THEN the binary's row is ok, and the source run has none
		expect(onBinary.checks).toContainEqual(
			expect.objectContaining({ name: "update", status: "ok" }),
		);
		expect(onSource.checks.some((check) => check.name === "update")).toBe(false);
	});

	it("should warn without failing when HDR clips can't be converted", async () => {
		// GIVEN an ffmpeg without zscale
		const ctx = testContext();
		const ports = fakePorts({
			clipTools: fakeClipTools({
				checks: [
					{
						name: "zscale",
						status: "warn",
						detail:
							"this ffmpeg has no zscale filter, so HDR clips (most iPhone video) can't be imported",
						fix: "Use the Nix shell's ffmpeg-full (nix develop).",
						code: "missing-tool",
					},
				],
			}),
		});

		// WHEN the check runs
		const result = await run(configCheck.run({}, ctx, MODE), ports);

		// THEN it passes, and still lists the warning with its fix
		expect(result.checks).toContainEqual(
			expect.objectContaining({ name: "zscale", status: "warn", code: "missing-tool" }),
		);
	});

	it("should say how many renders run at once, and which limit set the number", async () => {
		// GIVEN a machine of 16 GB and 10 cores, and the same with render.slots set
		const ports = fakePorts();

		// WHEN the check runs on each
		const byDefault = await run(configCheck.run({}, testContext(), MODE), ports);
		const set = await run(
			configCheck.run({}, testContext({ config: { render: { slots: 4 } } }), MODE),
			ports,
		);

		// THEN the default's row names the cores first, since they held it to 2, then the memory
		expect(byDefault.checks).toContainEqual(
			expect.objectContaining({
				name: "render slots",
				detail:
					"2: 2 by cores (one per 5 of 10); 3 by memory (one per 4 GB of 16 GB, 4 GB kept back). render.slots in config.json changes it",
			}),
		);
		// AND a machine too small for either still gets one, and the row says why
		const small = await run(
			configCheck.run({}, testContext({ memoryBytes: 4 * 1024 ** 3, cores: 2 }), MODE),
			ports,
		);
		expect(small.checks).toContainEqual(
			expect.objectContaining({
				name: "render slots",
				detail: expect.stringMatching(/^1 \(at least one\): /),
			}),
		);
		// AND a set number says so
		expect(set.checks).toContainEqual(
			expect.objectContaining({ name: "render slots", detail: "4 (set by render.slots)" }),
		);
	});

	it("should report a settings file that couldn't be read", async () => {
		// GIVEN a config.json that wasn't valid, so the defaults apply
		const ctx = testContext({ settingsIssues: [BROKEN_CONFIG] });

		// WHEN the check runs
		const error = await runFailure(configCheck.run({}, ctx, MODE));

		// THEN it names the file and says how to fix it
		expect(error.code).toBe("missing-tool");
		expect(error.message).toContain("/data/config.json");
		expect(error.message).toContain("Fix that setting, or remove it to use the default.");
	});

	it("should say to restart a running MCP server after fixing a setting or a key", async () => {
		// GIVEN a config.json that wasn't valid, and the image provider's key not set
		const ctx = testContext({ settingsIssues: [BROKEN_CONFIG] });
		const ports = fakePorts({ imageMaker: fakeImageMaker({ keys: [IMAGES_KEY] }) });

		// WHEN the checks are listed
		const { checks } = await run(configShow.run({}, ctx, MODE), ports);

		// THEN the settings row and the key row each say the server keeps what it started with
		const restart = "A running MCP server keeps the settings and environment it started with";
		expect(checks.find((c) => c.name === "settings")?.fix).toContain(restart);
		const key = checks.find((c) => c.name === "FAKE_IMAGES_KEY");
		expect(key?.fix).toContain(restart);
		// AND on macOS the key row says a Keychain entry needs no restart
		if (process.platform === "darwin") {
			expect(key?.fix).toContain("read on every call, so adding one there needs no restart");
		}
	});

	it("should fail naming SHORTS_POSTS_DIR and the file it names, when that's a file", async () => {
		// GIVEN SHORTS_POSTS_DIR naming a file
		const file = join(tempDir(), "posts.txt");
		writeFileSync(file, "");
		const ctx = testContext({
			paths: {
				data: join(tempDir(), "data"),
				posts: file,
				cache: join(tempDir(), "cache"),
				downloads: join(tempDir(), "downloads"),
			},
			pathsFrom: {
				data: undefined,
				posts: "SHORTS_POSTS_DIR",
				cache: undefined,
				downloads: undefined,
			},
		});

		// WHEN the check runs
		const error = await runFailure(configCheck.run({}, ctx, MODE));

		// THEN it fails, naming the variable and the file
		expect(error.message).toContain("posts folder");
		expect(error.message).toContain(`${file} is a file, not a folder`);
		expect(error.message).toContain("SHORTS_POSTS_DIR");
		expect(error.message).toMatch(/posts folder .* \[failed\]/);
	});

	it("should pass with folders that don't exist yet, under a folder that can be written", async () => {
		// GIVEN data and posts folders that commands haven't made yet
		const ctx = testContext();

		// WHEN the checks are listed
		const { checks } = await run(configShow.run({}, ctx, MODE));

		// THEN both folders and the ledger are ok, the ledger with none yet
		expect(
			checks.filter((c) => ["data folder", "posts folder", "ledger"].includes(c.name)),
		).toEqual([
			{ name: "data folder", status: "ok", detail: ctx.paths.data },
			{ name: "posts folder", status: "ok", detail: ctx.paths.posts },
			{ name: "ledger", status: "ok", detail: "none yet" },
		]);
	});

	it("should warn, without blocking, about posts with keys no field takes", async () => {
		// GIVEN two posts, one with a misspelt key added by hand
		const ctx = testContext();
		await seedPost(ctx, "2026-11-04-a");
		await seedPost(ctx, "2026-11-04-b");
		handEdit(ctx, "2026-11-04-b", (json) => ({ ...json, brief: { titles: "B" } }));
		// AND an archived one with a key, which no write can drop any more
		await seedPost(ctx, "2026-11-04-c", { archivedAt: "2026-11-05T09:00:00.000Z" });
		handEdit(ctx, "2026-11-04-c", (json) => ({ ...json, zzz: 1 }));

		// WHEN the setup is checked
		const { checks } = await run(configCheck.run({}, ctx, MODE));

		// THEN doctor passes, with a row that warns, naming only the open post and its key
		expect(checks.find((c) => c.name === "post keys")).toEqual({
			name: "post keys",
			status: "warn",
			detail: "1 post has keys no field takes:\n2026-11-04-b: brief.titles",
			fix: "Commands that change it refuse until the user renames or removes the keys; post show --post <slug> names the field each one most likely meant.",
			code: "failed",
		});
	});

	it("should pass the post keys row when no post has unknown keys", async () => {
		// GIVEN a post written by commands
		const ctx = testContext();
		await seedPost(ctx, "2026-11-04-a");

		// WHEN the checks are listed
		const { checks } = await run(configShow.run({}, ctx, MODE));

		// THEN the row is ok
		expect(checks.find((c) => c.name === "post keys")?.status).toBe("ok");
	});

	it("should fail naming the ledger and its line when a line isn't valid JSON", async () => {
		// GIVEN a ledger whose first line is damaged
		const ctx = testContext();
		mkdirSync(ctx.paths.data, { recursive: true });
		writeFileSync(join(ctx.paths.data, "ledger.jsonl"), "not json\n");

		// WHEN the check runs
		const error = await runFailure(configCheck.run({}, ctx, MODE));

		// THEN it fails, naming the ledger file and the line
		expect(error.message).toContain(`${join(ctx.paths.data, "ledger.jsonl")} line 1 is corrupt`);
		expect(error.message).toContain("the user's decision");
	});

	it("should warn about a setting that fell back to its default, without failing", async () => {
		// GIVEN a TZ that names no zone, so days follow UTC
		const ctx = testContext({
			settingsWarnings: ['TZ is "Mars/Base", which isn\'t a time zone name'],
		});

		// WHEN the check runs
		const result = await run(configCheck.run({}, ctx, MODE));

		// THEN it passes, with a warning that names TZ and says how to fix it
		expect(result.checks).toContainEqual(
			expect.objectContaining({
				name: "settings",
				status: "warn",
				detail: expect.stringContaining("TZ"),
			}),
		);
	});

	it("should pass when every tool works and every key is set", async () => {
		// GIVEN a working machine with the image provider's key set
		const ctx = testContext({ secrets: { FAKE_IMAGES_KEY: "k" } });
		const ports = fakePorts({ imageMaker: fakeImageMaker({ keys: [IMAGES_KEY] }) });

		// WHEN the check runs
		const result = await run(configCheck.run({}, ctx, MODE), ports);

		// THEN every row is ok, with no code
		expect(result.checks.every((c) => c.status === "ok" && c.code === undefined)).toBe(true);
		// AND the key shows as set, never its value
		expect(result.checks).toContainEqual({
			name: "FAKE_IMAGES_KEY",
			status: "ok",
			detail: "set (fake-images needs it)",
		});
	});

	it("should give a missing key the code missing-key, in the checks and beside it in doctor's message", async () => {
		// GIVEN the image provider's key not set
		const ctx = testContext();
		const ports = fakePorts({ imageMaker: fakeImageMaker({ keys: [IMAGES_KEY] }) });

		// WHEN the checks are listed, and doctor runs
		const { checks } = await run(configShow.run({}, ctx, MODE), ports);
		const error = await runFailure(configCheck.run({}, ctx, MODE), ports);

		// THEN the key's check carries missing-key
		expect(checks.find((c) => c.name === "FAKE_IMAGES_KEY")).toMatchObject({
			status: "fail",
			code: "missing-key",
		});
		// AND doctor names the code beside the key, and still fails with missing-tool
		expect(error.message).toMatch(/FAKE_IMAGES_KEY .* \[missing-key\]/);
		expect(error.code).toBe("missing-tool");
	});

	it("should give a tool's problem the code missing-tool, and a setting's failed", async () => {
		// GIVEN a machine with no ffmpeg and a config.json that couldn't be used
		const ctx = testContext({ settingsIssues: [BROKEN_CONFIG], secrets: { FAKE_IMAGES_KEY: "k" } });

		// WHEN the checks are listed
		const { checks } = await run(configShow.run({}, ctx, MODE), brokenMachine());

		// THEN each row that isn't ok carries the code a command would fail with
		expect(checks.find((c) => c.name === "ffmpeg")?.code).toBe("missing-tool");
		expect(checks.find((c) => c.name === "yt-dlp")?.code).toBe("missing-tool");
		expect(checks.find((c) => c.name === "settings")?.code).toBe("failed");
	});
});

describe("config check (doctor), about models", () => {
	/** config.json changing only the day fake-fast's price was checked. */
	const checkedOn = (day: string) =>
		testContext({ config: { models: { "fake-fast": { priceChecked: day } } } });

	it("should warn, and still pass, when the price in use was checked more than 90 days ago", async () => {
		// GIVEN the image model in use, priced 120 days before today (2026-11-04)
		const ctx = checkedOn("2026-07-07");

		// WHEN the check runs
		const result = await run(configCheck.run({}, ctx, MODE));

		// THEN it warns, saying where to update the price
		const row = result.checks.find((c) => c.name === "image model");
		expect(row).toMatchObject({ status: "warn" });
		expect(row?.detail).toContain("checked 120 days ago");
		expect(row?.fix).toContain("models.fake-fast.usdPerUnit and priceChecked");
		// AND it still ends with Ready.
		expect(configCheck.render?.(result).endsWith("Ready.")).toBe(true);
	});

	it("should not warn about a price checked exactly 90 days ago", async () => {
		// GIVEN the image model in use, priced 90 days before today
		const ctx = checkedOn("2026-08-06");

		// WHEN the check runs
		const result = await run(configCheck.run({}, ctx, MODE));

		// THEN there is nothing to say about it
		expect(result.checks.find((c) => c.name === "image model")).toBeUndefined();
	});

	it("should warn about a price checked on a day after today", async () => {
		// GIVEN the image model in use, said to be priced on 2026-12-01, after today (2026-11-04)
		const ctx = checkedOn("2026-12-01");

		// WHEN the check runs
		const result = await run(configCheck.run({}, ctx, MODE));

		// THEN it warns that the date is after today, and says which setting to fix
		const row = result.checks.find((c) => c.name === "image model");
		expect(row).toMatchObject({ status: "warn" });
		expect(row?.detail).toContain("after today");
		expect(row?.fix).toContain("models.fake-fast.priceChecked");
	});

	it("should warn about a model for a provider in use, but for a job it doesn't do", async () => {
		// GIVEN config.json adding a transcription model to the image provider
		const ctx = testContext({
			config: {
				models: {
					"fake-ears": {
						provider: "fake-images",
						job: "transcribe",
						endpoint: "fake/ears",
						billedBy: "minute",
						usdPerUnit: 0.01,
						priceChecked: "2026-11-04",
					},
				},
			},
		});

		// WHEN the check runs
		const result = await run(configCheck.run({}, ctx, MODE));

		// THEN it warns that nothing uses it
		expect(result.checks).toContainEqual(
			expect.objectContaining({
				name: "models",
				detail: expect.stringContaining("models.fake-ears"),
			}),
		);
	});

	it("should warn about a model in config.json that no provider in use claims", async () => {
		// GIVEN config.json repricing "fake-fsat", a misspelt fake-fast
		const ctx = testContext({ config: { models: { "fake-fsat": { usdPerUnit: 0.02 } } } });

		// WHEN the check runs
		const result = await run(configCheck.run({}, ctx, MODE));

		// THEN it warns, naming the entry and how to check it
		expect(result.checks).toContainEqual(
			expect.objectContaining({
				name: "models",
				status: "warn",
				detail: expect.stringContaining("models.fake-fsat"),
			}),
		);
	});

	it("should fail when the image model config.json chooses doesn't exist", async () => {
		// GIVEN config.json choosing an image model the provider doesn't have
		const ctx = testContext({ config: { image: { model: "nope" } } });

		// WHEN the check runs
		const error = await runFailure(configCheck.run({}, ctx, MODE));

		// THEN it fails, since every image would fail, naming the model and the ones to use
		expect(error.message).toContain('no model "nope"');
		expect(error.message).toContain("fake-fast, fake-fine");
	});
});

describe("config show", () => {
	it("should show the folders, the caps and the providers in use", async () => {
		// GIVEN a $3 daily cap, and the default monthly and per-post caps
		const ctx = testContext({ config: { caps: { dailyUsd: 3 } } });

		// WHEN the settings are shown
		const result = await run(configShow.run({}, ctx, MODE));

		// THEN they show where things live, the caps and each provider with its model
		expect(result.paths).toEqual(ctx.paths);
		expect(result.caps).toEqual({ dailyUsd: 3, monthlyUsd: 100, postUsd: 2 });
		// AND the time zone the caps' days and months follow
		expect(result.timeZone).toBe("UTC");
		expect(result.transcriber).toBe("fake-transcriber fake-whisper");
		expect(result.imageProvider).toBe("fake-images");
		// AND the image model stays where scripts already read it
		expect(result.imageModel).toBe("fake-fast");
	});
});

describe("a provider's address overridden", () => {
	it("should list the warning, and still pass the check", async () => {
		// GIVEN a provider whose checks warn that SHORTS_FAL_URL sends its requests elsewhere
		const ctx = testContext();
		const warning = {
			name: "SHORTS_FAL_URL",
			status: "warn" as const,
			detail: "fal requests go to http://127.0.0.1:9, not fal's own service",
			fix: "Unset SHORTS_FAL_URL to reach fal itself; keep it only while testing.",
		};
		const ports = fakePorts({
			imageMaker: { ...fakeImageMaker(), checks: Effect.succeed([warning]) },
		});

		// WHEN the settings are shown and checked
		const shown = await run(configShow.run({}, ctx, MODE), ports);
		const checked = await run(configCheck.run({}, ctx, MODE), ports);

		// THEN both list the warning, and the check still passes
		expect(shown.checks).toContainEqual(expect.objectContaining(warning));
		expect(checked.checks).toContainEqual(expect.objectContaining(warning));
	});
});

describe("config check (doctor), with brand profiles", () => {
	it("should fail on a profile's broken setting and missing font, naming the profile", async () => {
		// GIVEN north names a font fonts/ doesn't have, and has a broken setting
		const ctx = testContext();
		const brands = fakeBrands({
			north: {
				brand: { look: { fonts: { titles: "Lora" } } },
				issues: [
					{
						source: "/data/brands/north/brand.json",
						risk: "brand",
						text: "look.textSize: Expected a number",
					},
				],
			},
		});

		// WHEN the check runs
		const error = await runFailure(configCheck.run({}, ctx, MODE), fakePorts({ brands }));

		// THEN north's rows say what's wrong in its file and that Lora has no file
		expect(error.message).toMatch(
			/✗ brand north +\/data\/brands\/north\/brand\.json: look\.textSize/,
		);
		expect(error.message).toMatch(
			/✗ fonts \(north\) +.*brands[\\/]north[\\/]brand\.json's look names "Lora"/,
		);
	});

	it("should list a healthy profile's look as ok, without repeating the default's rows", async () => {
		// GIVEN a north with nothing wrong
		const ctx = testContext();
		const brands = fakeBrands({ north: { brand: {} } });

		// WHEN the check runs
		const result = await run(configCheck.run({}, ctx, MODE), fakePorts({ brands }));

		// THEN north's fonts and layout are ok rows of their own
		const north = result.checks.filter((row) => row.name.includes("north"));
		expect(north.map((row) => [row.name, row.status])).toEqual([
			["fonts (north)", "ok"],
			["layout (north)", "ok"],
		]);
	});
});

describe("config check's outbox folder row", () => {
	const outboxRow = async (dir: string | undefined, ctx = testContext()) => {
		const withOutbox = { ...ctx, config: dir === undefined ? {} : { outbox: { dir } } };
		const result = await run(configShow.run({}, withOutbox, MODE));
		return result.checks.find((check) => check.name === "outbox folder");
	};

	it("should have no row while no outbox is set", async () => {
		// GIVEN no outbox.dir
		// WHEN the checks run
		// THEN there's no outbox row: the outbox is optional
		expect(await outboxRow(undefined)).toBeUndefined();
	});

	it("should pass a folder that exists and can be written", async () => {
		// GIVEN an outbox folder that exists
		const dir = tempDir();

		// THEN its row is ok, naming it
		expect(await outboxRow(dir)).toMatchObject({ status: "ok", detail: dir });
	});

	it("should fail a folder that isn't there, naming the setting, instead of making one", async () => {
		// GIVEN an outbox folder that doesn't exist, under one that does
		const dir = join(tempDir(), "Dropbx", "outbox");

		// THEN its row fails, naming the folder and both ways to set it
		const row = await outboxRow(dir);
		expect(row).toMatchObject({ status: "fail", code: "failed" });
		expect(row?.detail).toContain(dir);
		expect(row?.detail).toContain("outbox.dir (or SHORTS_OUTBOX_DIR)");
	});

	// chmod takes no write permission away from root, nor on Windows, which ignores it.
	it.skipIf(process.getuid?.() === 0 || process.platform === "win32")(
		"should fail a folder that can't be written",
		async () => {
			// GIVEN an outbox folder without write permission
			const dir = tempDir();
			chmodSync(dir, 0o555);

			// THEN its row fails, saying so
			const row = await outboxRow(dir);
			chmodSync(dir, 0o755);
			expect(row).toMatchObject({ status: "fail" });
			expect(row?.detail).toContain("can't be written");
		},
	);

	it("should fail a path that isn't absolute", async () => {
		// GIVEN outbox.dir written with a ~
		// THEN its row fails, saying to write it out in full
		const row = await outboxRow("~/Dropbox/outbox");
		expect(row).toMatchObject({ status: "fail" });
		expect(row?.fix).toContain("Write ~ out in full");
	});

	it("should warn when the outbox is inside the posts folder, or holds it", async () => {
		// GIVEN posts in <root>/posts, and an outbox inside them, and one holding them
		const ctx = testContext();
		const inside = join(ctx.paths.posts, "outbox");
		mkdirSync(inside, { recursive: true });
		const holding = dirname(ctx.paths.posts);

		// THEN both rows warn, naming the folder they overlap
		for (const dir of [inside, holding]) {
			const row = await outboxRow(dir, ctx);
			expect(row, dir).toMatchObject({ status: "warn" });
			expect(row?.detail, dir).toContain("posts");
		}
	});
});

describe("a missing key's fix", () => {
	const FAL = { env: "FAL_KEY", keychain: "fal-key" };

	it("should give PowerShell's commands and Credential Manager on Windows without a POSIX shell", () => {
		// GIVEN Windows, with SHELL unset as in PowerShell
		// WHEN the fix is worded
		const fix = keyFix("win32", undefined, FAL);

		// THEN it names $env:, the user variable, cmdkey and the restart, and not export
		expect(fix).toContain('`$env:FAL_KEY = "…"`');
		expect(fix).toContain('`[Environment]::SetEnvironmentVariable("FAL_KEY", "…", "User")`');
		expect(fix).toContain("`cmdkey /generic:fal-key /user:shorts-studio /pass`");
		expect(fix).toContain("restart it after the fix");
		expect(fix).not.toContain("export");
	});

	it("should give export in Git Bash on Windows, which sets SHELL", () => {
		// GIVEN Windows, with SHELL set by Git Bash
		// WHEN the fix is worded
		// THEN it's the POSIX one
		const fix = keyFix("win32", "/usr/bin/bash", FAL);
		expect(fix).toMatch(/^`export FAL_KEY=…`\./);
		expect(fix).toContain("cmdkey /generic:fal-key");
	});

	it("should give set -gx in fish, with the Keychain on macOS", () => {
		// GIVEN fish on macOS
		// WHEN the fix is worded
		const fix = keyFix("darwin", "/opt/homebrew/bin/fish", FAL);

		// THEN it uses fish's syntax and names the Keychain
		expect(fix).toMatch(/^`set -gx FAL_KEY …`, or: `security add-generic-password/);
	});

	it("should give export on Linux", () => {
		// GIVEN zsh on Linux
		// WHEN the fix is worded
		// THEN it's export, and the restart
		expect(keyFix("linux", "/usr/bin/zsh", FAL)).toMatch(/^`export FAL_KEY=…`\. A running MCP/);
	});
});

describe("synced posts and data folders", () => {
	const HOME = "/Users/a";

	it("should name iCloud Drive, and each service under CloudStorage", () => {
		// GIVEN folders inside iCloud Drive, Dropbox, OneDrive and Google Drive on macOS
		// WHEN each is looked at
		// THEN its service is named
		expect(
			syncServiceOf(`${HOME}/Library/Mobile Documents/com~apple~CloudDocs/shorts`, HOME, false),
		).toBe("iCloud Drive");
		expect(syncServiceOf(`${HOME}/Library/CloudStorage/Dropbox/shorts`, HOME, false)).toBe(
			"Dropbox",
		);
		expect(
			syncServiceOf(`${HOME}/Library/CloudStorage/OneDrive-Personal/shorts`, HOME, false),
		).toBe("OneDrive");
		expect(
			syncServiceOf(`${HOME}/Library/CloudStorage/GoogleDrive-a@b.c/My Drive`, HOME, false),
		).toBe("Google Drive");
	});

	it("should name Dropbox and OneDrive folders directly in the home folder", () => {
		// GIVEN ~/Dropbox, a business Dropbox and a work OneDrive
		// WHEN each is looked at
		// THEN its service is named
		expect(syncServiceOf(`${HOME}/Dropbox/shorts`, HOME, false)).toBe("Dropbox");
		expect(syncServiceOf(`${HOME}/Dropbox (Team)/shorts`, HOME, false)).toBe("Dropbox");
		expect(syncServiceOf(`${HOME}/OneDrive - Acme/shorts`, HOME, false)).toBe("OneDrive");
	});

	it("should name no service for the CloudStorage folder itself", () => {
		// GIVEN ~/Library/CloudStorage, with no service folder under it
		// WHEN it's looked at
		// THEN no service is named
		expect(syncServiceOf(`${HOME}/Library/CloudStorage`, HOME, false)).toBeUndefined();
	});

	it("should leave alone a Dropbox folder that isn't the synced one", () => {
		// GIVEN ~/Dropbox-old, a Dropbox folder inside a project, and a folder outside home
		// WHEN each is looked at
		// THEN none is synced
		expect(syncServiceOf(`${HOME}/Dropbox-old/shorts`, HOME, false)).toBeUndefined();
		expect(syncServiceOf(`${HOME}/code/Dropbox/shorts`, HOME, false)).toBeUndefined();
		expect(syncServiceOf("/Volumes/Dropbox/shorts", HOME, false)).toBeUndefined();
	});

	it("should name Documents and Desktop only while iCloud syncs them", () => {
		// GIVEN posts in ~/Documents, with iCloud's Desktop & Documents on, then off
		// WHEN it's looked at
		// THEN only the first is synced
		expect(syncServiceOf(`${HOME}/Documents/shorts`, HOME, true)).toBe(
			"iCloud Drive (Desktop & Documents)",
		);
		expect(syncServiceOf(`${HOME}/Documents/shorts`, HOME, false)).toBeUndefined();
	});

	/** A home folder of the test's own, so the machine's real Dropbox or iCloud can't change it. */
	const scratchHome = (): string => {
		const home = tempDir();
		vi.stubEnv("HOME", home);
		// Windows finds the home folder from USERPROFILE, not HOME.
		vi.stubEnv("USERPROFILE", home);
		onTestFinished(() => {
			vi.unstubAllEnvs();
		});
		return home;
	};

	it("should warn in doctor, without blocking, when the posts folder is synced", async () => {
		// GIVEN a posts folder in the Dropbox folder of a home folder
		const posts = join(scratchHome(), "Dropbox", "shorts");
		const ctx = testContext({ paths: { ...testContext().paths, posts } });

		// WHEN doctor runs
		const out = await run(configShow.run({}, ctx, MODE));

		// THEN the posts folder warns about Dropbox and points at the outbox
		const row = out.checks.find(
			(check) => check.name === "posts folder" && check.status === "warn",
		);
		expect(row?.detail).toContain("is synced by Dropbox");
		expect(row?.fix).toContain("outbox.dir");
	});

	it.runIf(process.platform === "darwin")(
		"should warn about a synced folder typed in other case, as macOS opens it",
		async () => {
			// GIVEN a Dropbox folder in the home folder, and the posts folder typed in lower case
			const home = scratchHome();
			mkdirSync(join(home, "Dropbox"));
			const posts = join(home, "Dropbox", "shorts").toLowerCase();
			const ctx = testContext({ paths: { ...testContext().paths, posts } });

			// WHEN doctor runs
			const out = await run(configShow.run({}, ctx, MODE));

			// THEN the posts folder still warns about Dropbox
			expect(
				out.checks.some(
					(check) => check.name === "posts folder" && check.detail.includes("is synced by Dropbox"),
				),
			).toBe(true);
		},
	);
});
