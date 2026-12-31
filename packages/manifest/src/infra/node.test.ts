import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";
import { DateTime, Redacted } from "effect";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { tempDir } from "../test/context.ts";
import {
	coreLimit,
	elapsedSeconds,
	machineIdOf,
	makeContext,
	memoryLimit,
	processStartedAt,
	resolvePaths,
} from "./node.ts";

describe("makeContext", () => {
	it("should keep the defaults when config.json is invalid, and record why", () => {
		// GIVEN a config.json with a cap that isn't a number
		const data = join(tempDir(), "data");
		mkdirSync(data, { recursive: true });
		writeFileSync(join(data, "config.json"), '{ "caps": { "dailyUsd": "lots" } }');

		// WHEN the settings are loaded
		const ctx = makeContext({ SHORTS_DATA_DIR: data });

		// THEN nothing crashed and the defaults apply
		expect(ctx.config).toEqual({});
		// AND the problem names the file, for doctor to report, with the caps at risk
		expect(ctx.settingsIssues).toHaveLength(1);
		expect(ctx.settingsIssues[0]).toMatchObject({
			source: join(data, "config.json"),
			risk: "caps",
		});
		// AND each cap is its default
		expect(ctx.capsFrom).toEqual({
			dailyUsd: "default",
			monthlyUsd: "default",
			postUsd: "default",
		});
	});

	it("should refuse a negative cap, naming it, and keep the default", () => {
		// GIVEN a config.json with a daily cap of −1
		const data = join(tempDir(), "data");
		mkdirSync(data, { recursive: true });
		writeFileSync(join(data, "config.json"), '{ "caps": { "dailyUsd": -1 } }');

		// WHEN the settings are loaded
		const ctx = makeContext({ SHORTS_DATA_DIR: data });

		// THEN the defaults apply, and the problem names the cap
		expect(ctx.config).toEqual({});
		expect(ctx.settingsIssues[0]?.text).toContain("dailyUsd");
	});

	it("should follow the time zone TZ names", () => {
		// GIVEN TZ set to Tokyo
		// WHEN the context is made
		const ctx = makeContext({ SHORTS_DATA_DIR: "/d", TZ: "Asia/Tokyo" });

		// THEN days and months follow Tokyo, with nothing to report
		expect(DateTime.zoneToString(ctx.timeZone)).toBe("Asia/Tokyo");
		expect(ctx.settingsIssues).toEqual([]);
	});

	it.each([
		["a leading colon", ":Asia/Tokyo"],
		["a path under zoneinfo", ":/usr/share/zoneinfo/Asia/Tokyo"],
	])("should read a TZ written with %s as the zone it names", (_, tz) => {
		// GIVEN TZ in one of its POSIX forms
		// WHEN the context is made
		const ctx = makeContext({ SHORTS_DATA_DIR: "/d", TZ: tz });

		// THEN days and months follow Tokyo, with nothing to warn about
		expect(DateTime.zoneToString(ctx.timeZone)).toBe("Asia/Tokyo");
		expect(ctx.settingsWarnings).toEqual([]);
	});

	it("should read TZ=:/etc/localtime as the machine's own zone", () => {
		// GIVEN TZ pointing at the machine's zone file, as Linux containers often set it
		// WHEN the context is made
		const ctx = makeContext({ SHORTS_DATA_DIR: "/d", TZ: ":/etc/localtime" });

		// THEN days and months follow the machine's zone, with nothing to warn about
		expect(DateTime.zoneToString(ctx.timeZone)).toBe(
			DateTime.zoneToString(DateTime.zoneMakeLocal()),
		);
		expect(ctx.settingsWarnings).toEqual([]);
	});

	it.each([
		["a typo", "Mars/Base"],
		["a POSIX rule", "UTC+3"],
		["nothing", ""],
	])("should fall back to UTC, and warn, when TZ names %s", (_, tz) => {
		// GIVEN TZ set to something that isn't a time zone name
		// WHEN the context is made
		const ctx = makeContext({ SHORTS_DATA_DIR: "/d", TZ: tz });

		// THEN days and months follow UTC
		expect(DateTime.zoneToString(ctx.timeZone)).toBe("UTC");
		// AND doctor will warn, naming TZ and what it was set to, without a blocking problem
		expect(ctx.settingsWarnings).toHaveLength(1);
		expect(ctx.settingsWarnings[0]).toContain(`TZ is "${tz}"`);
		expect(ctx.settingsIssues).toEqual([]);
	});

	it("should read valid settings files", () => {
		// GIVEN a config.json and a brand.json
		const data = join(tempDir(), "data");
		mkdirSync(data, { recursive: true });
		writeFileSync(join(data, "config.json"), '{ "caps": { "dailyUsd": 3 } }');
		writeFileSync(join(data, "brand.json"), '{ "imagePrompt": { "suffix": "film grain" } }');

		// WHEN the settings are loaded
		const ctx = makeContext({ SHORTS_DATA_DIR: data });

		// THEN both are used, with no problem recorded
		expect(ctx.config).toEqual({ caps: { dailyUsd: 3 } });
		expect(ctx.brand).toEqual({ imagePrompt: { suffix: "film grain" } });
		expect(ctx.settingsIssues).toEqual([]);
	});

	it("should let a SHORTS_* variable replace one setting and keep the rest of the file", () => {
		// GIVEN a config.json with a model and both caps
		const data = join(tempDir(), "data");
		mkdirSync(data, { recursive: true });
		writeFileSync(
			join(data, "config.json"),
			'{ "image": { "model": "flux-dev" }, "caps": { "dailyUsd": 3, "postUsd": 1 } }',
		);

		// WHEN the settings are loaded with the model and the daily cap set in the environment
		const ctx = makeContext({
			SHORTS_DATA_DIR: data,
			SHORTS_IMAGE_MODEL: "flux-schnell",
			SHORTS_CAPS_DAILY_USD: "7",
		});

		// THEN those two come from the environment and the per-post cap from the file
		expect(ctx.config).toEqual({
			image: { model: "flux-schnell" },
			caps: { dailyUsd: 7, postUsd: 1 },
		});
		expect(ctx.settingsIssues).toEqual([]);
		// AND each cap says where it was set
		expect(ctx.capsFrom).toEqual({
			dailyUsd: "SHORTS_CAPS_DAILY_USD",
			monthlyUsd: "default",
			postUsd: join(data, "config.json"),
		});
	});

	it("should read the outbox folder from config.json, and let SHORTS_OUTBOX_DIR replace it", () => {
		// GIVEN a config.json naming an outbox folder
		const data = join(tempDir(), "data");
		mkdirSync(data, { recursive: true });
		writeFileSync(join(data, "config.json"), '{ "outbox": { "dir": "/synced/outbox" } }');

		// WHEN the settings are loaded without and with the variable
		const fromFile = makeContext({ SHORTS_DATA_DIR: data });
		const fromEnv = makeContext({ SHORTS_DATA_DIR: data, SHORTS_OUTBOX_DIR: "/elsewhere" });

		// THEN the file's folder is used, and the variable's wins over it
		expect(fromFile.config.outbox).toEqual({ dir: "/synced/outbox" });
		expect(fromEnv.config.outbox).toEqual({ dir: "/elsewhere" });
		expect(fromEnv.settingsIssues).toEqual([]);
	});

	it("should report a SHORTS_* variable that isn't valid, and still use the file and the other variables", () => {
		// GIVEN a config.json with a lowered cap
		const data = join(tempDir(), "data");
		mkdirSync(data, { recursive: true });
		writeFileSync(join(data, "config.json"), '{ "caps": { "dailyUsd": 1 } }');

		// WHEN the per-post cap is set to a word in the environment, and the render slots properly
		const ctx = makeContext({
			SHORTS_DATA_DIR: data,
			SHORTS_CAPS_POST_USD: "lots",
			SHORTS_RENDER_SLOTS: "2",
		});

		// THEN the file's cap and the valid variable apply, and only the bad variable is dropped
		expect(ctx.config).toEqual({ caps: { dailyUsd: 1 }, render: { slots: 2 } });
		// AND the problem names that variable, for doctor to report, with the caps at risk
		expect(ctx.settingsIssues).toHaveLength(1);
		expect(ctx.settingsIssues[0]).toMatchObject({ source: "SHORTS_CAPS_POST_USD", risk: "caps" });
		// AND it names the setting that variable sets
		expect(ctx.settingsIssues[0]?.setting).toBe("caps.postUsd");
	});

	it("should report a variable that isn't valid and isn't a cap as putting one setting at risk", () => {
		// GIVEN no settings file
		// WHEN the render slots are set to a word in the environment
		const ctx = makeContext({
			SHORTS_DATA_DIR: join(tempDir(), "data"),
			SHORTS_RENDER_SLOTS: "big",
		});

		// THEN only that setting is at risk
		expect(ctx.settingsIssues).toEqual([
			expect.objectContaining({
				source: "SHORTS_RENDER_SLOTS",
				risk: "setting",
				setting: "render.slots",
			}),
		]);
	});

	it.each([
		["a list instead of an object", '[{ "caps": { "dailyUsd": 1 } }]', {}],
		[
			"a word where a group of settings goes",
			'{ "captions": "big" }',
			{ SHORTS_RENDER_SLOTS: "2" },
		],
	])("should report a config.json with %s, even when variables are set", (_, file, vars) => {
		// GIVEN a config.json whose shape is wrong
		const data = join(tempDir(), "data");
		mkdirSync(data, { recursive: true });
		writeFileSync(join(data, "config.json"), file);

		// WHEN the settings are loaded
		const ctx = makeContext({ SHORTS_DATA_DIR: data, ...vars });

		// THEN the file is reported rather than passed over, and only the variables apply
		expect(ctx.config).toEqual(Object.keys(vars).length === 0 ? {} : { render: { slots: 2 } });
		expect(ctx.settingsIssues).toHaveLength(1);
		expect(ctx.settingsIssues[0]?.source).toBe(join(data, "config.json"));
	});

	it("should read a number or yes/no written as text in config.json, as earlier versions did", () => {
		// GIVEN a config.json with a cap and the word highlight written as strings
		const data = join(tempDir(), "data");
		mkdirSync(data, { recursive: true });
		writeFileSync(
			join(data, "config.json"),
			'{ "caps": { "dailyUsd": "1" }, "captions": { "highlight": "true" } }',
		);

		// WHEN the settings are loaded
		const ctx = makeContext({ SHORTS_DATA_DIR: data });

		// THEN they're read as the values they name, so the lowered cap holds
		expect(ctx.config).toEqual({
			caps: { dailyUsd: 1 },
			captions: { highlight: true },
		});
		expect(ctx.settingsIssues).toEqual([]);
	});

	it("should choose the text renderer from SHORTS_RENDER_TEXT, and refuse one it doesn't know", () => {
		// GIVEN an empty data folder, with the variable set to takumi and to an unknown renderer
		const data = join(tempDir(), "data");
		mkdirSync(data, { recursive: true });

		// WHEN the settings are loaded
		const takumi = makeContext({ SHORTS_DATA_DIR: data, SHORTS_RENDER_TEXT: "takumi" });
		const unknown = makeContext({ SHORTS_DATA_DIR: data, SHORTS_RENDER_TEXT: "html" });

		// THEN takumi is chosen, and the unknown one is reported and left out, so ass stays
		expect(takumi.config).toEqual({ render: { text: "takumi" } });
		expect(takumi.settingsIssues).toEqual([]);
		expect(unknown.config).toEqual({});
		expect(unknown.settingsIssues[0]?.source).toBe("SHORTS_RENDER_TEXT");
	});

	it("should refuse a misspelt mode, naming the three", () => {
		// GIVEN a config.json whose mode is misspelt
		const data = join(tempDir(), "data");
		mkdirSync(data, { recursive: true });
		writeFileSync(join(data, "config.json"), '{ "mode": "storytelling" }');

		// WHEN the settings are loaded
		const ctx = makeContext({ SHORTS_DATA_DIR: data });

		// THEN config check reports it, naming storyteller, creator and explorer
		expect(ctx.settingsIssues[0]?.text).toContain(
			'mode: Expected "storyteller" | "creator" | "explorer"',
		);
	});

	it("should still apply valid SHORTS_* variables when config.json isn't valid", () => {
		// GIVEN a config.json that isn't JSON
		const data = join(tempDir(), "data");
		mkdirSync(data, { recursive: true });
		writeFileSync(join(data, "config.json"), "{ caps: ");

		// WHEN the per-post cap is set in the environment
		const ctx = makeContext({ SHORTS_DATA_DIR: data, SHORTS_CAPS_POST_USD: "0.5" });

		// THEN the cap from the environment holds, and the file is reported
		expect(ctx.config).toEqual({ caps: { postUsd: 0.5 } });
		expect(ctx.settingsIssues).toHaveLength(1);
		expect(ctx.settingsIssues[0]?.source).toBe(join(data, "config.json"));
	});

	it("should keep the rest of brand.json's look when a variable sets one of its settings", () => {
		// GIVEN a brand.json whose look names a caption font
		const data = join(tempDir(), "data");
		mkdirSync(data, { recursive: true });
		writeFileSync(join(data, "brand.json"), '{ "look": { "fonts": { "captions": "Lora" } } }');

		// WHEN the text size is set in the environment
		const ctx = makeContext({ SHORTS_DATA_DIR: data, SHORTS_BRAND_LOOK_TEXT_SIZE: "64" });

		// THEN the size comes from the environment and the font from the file
		expect(ctx.brand).toEqual({ look: { fonts: { captions: "Lora" }, textSize: 64 } });
		expect(ctx.settingsIssues).toEqual([]);
	});

	it("should say where a caption setting moved when config.json still has it", () => {
		// GIVEN a config.json with the old caption font and size
		const data = join(tempDir(), "data");
		mkdirSync(data, { recursive: true });
		writeFileSync(
			join(data, "config.json"),
			'{ "captions": { "font": "Lora", "fontSize": 90, "highlight": true } }',
		);

		// WHEN the settings are loaded
		const ctx = makeContext({ SHORTS_DATA_DIR: data });

		// THEN highlight still applies, and each old key names its place in brand.json's look
		expect(ctx.config).toEqual({ captions: { highlight: true } });
		expect(ctx.settingsIssues.map((issue) => issue.text)).toEqual([
			"captions.font moved to brand.json's look.fonts.captions.",
			"captions.fontSize moved to brand.json's look.textSize.",
		]);
	});

	it("should set the render slots from the environment when no settings file has them", () => {
		// GIVEN no settings file
		// WHEN only the render slots are set in the environment
		const ctx = makeContext({
			SHORTS_DATA_DIR: join(tempDir(), "data"),
			SHORTS_RENDER_SLOTS: "2",
		});

		// THEN that one setting is used, with nothing to report
		expect(ctx.config).toEqual({ render: { slots: 2 } });
		expect(ctx.settingsIssues).toEqual([]);
	});

	it("should take models from config.json only, exactly as written", () => {
		// GIVEN a config.json with a price override whose option is a string of digits
		const data = join(tempDir(), "data");
		mkdirSync(data, { recursive: true });
		writeFileSync(
			join(data, "config.json"),
			'{ "models": { "flux-dev": { "usdPerUnit": 0.03, "options": { "steps": "28" } } } }',
		);

		// WHEN a variable that looks like a model setting is also set
		const ctx = makeContext({ SHORTS_DATA_DIR: data, SHORTS_MODELS_MINE_PROVIDER: "fal" });

		// THEN the file's model is kept as written, and the variable doesn't add one
		expect(ctx.config.models).toEqual({
			"flux-dev": { usdPerUnit: 0.03, options: { steps: "28" } },
		});
		// AND the variable is reported, saying models are set in config.json only
		expect(ctx.settingsIssues).toHaveLength(1);
		expect(ctx.settingsIssues[0]).toMatchObject({ source: "SHORTS_MODELS_MINE_PROVIDER" });
		expect(ctx.settingsIssues[0]?.text).toContain("models are set in config.json only");
	});

	it("should report a key that names no setting with the closest one, and still apply the rest of the file", () => {
		// GIVEN a config.json setting caps.daily, which names no setting, and caps.postUsd
		const data = join(tempDir(), "data");
		mkdirSync(data, { recursive: true });
		writeFileSync(join(data, "config.json"), '{ "caps": { "daily": 0.5, "postUsd": 1 } }');

		// WHEN the settings are loaded
		const ctx = makeContext({ SHORTS_DATA_DIR: data });

		// THEN the per-post cap still applies
		expect(ctx.config).toEqual({ caps: { postUsd: 1 } });
		// AND the unknown key is reported, naming the cap it most likely meant, with the caps at risk
		expect(ctx.settingsIssues).toEqual([
			{
				source: join(data, "config.json"),
				risk: "caps",
				text: "caps.daily isn't a setting; the closest is caps.dailyUsd.",
				setting: "caps.dailyUsd",
			},
		]);
	});

	it("should list the group's settings for an unknown key that's near none of them", () => {
		// GIVEN a config.json with a top-level key no setting is near
		const data = join(tempDir(), "data");
		mkdirSync(data, { recursive: true });
		writeFileSync(join(data, "config.json"), '{ "limits": { "daily": 1 } }');

		// WHEN the settings are loaded
		const ctx = makeContext({ SHORTS_DATA_DIR: data });

		// THEN it's reported with the file's settings listed, and one setting at risk
		expect(ctx.settingsIssues).toHaveLength(1);
		expect(ctx.settingsIssues[0]?.risk).toBe("setting");
		expect(ctx.settingsIssues[0]?.text).toBe(
			"limits isn't a setting; the file has mode, caps, transcribe, image, voice, music, clip, models, render, tools, providers, download, captions, midjourney, notes, outbox and review.",
		);
	});

	it("should report an unknown key in brand.json as putting the brand's style at risk", () => {
		// GIVEN a brand.json with the style under a key that names no setting
		const data = join(tempDir(), "data");
		mkdirSync(data, { recursive: true });
		writeFileSync(join(data, "brand.json"), '{ "imagePrompt": { "sufix": "film grain" } }');

		// WHEN the settings are loaded
		const ctx = makeContext({ SHORTS_DATA_DIR: data });

		// THEN it names the setting it meant, with the brand at risk
		expect(ctx.settingsIssues).toEqual([
			expect.objectContaining({
				source: join(data, "brand.json"),
				risk: "brand",
				setting: "imagePrompt.suffix",
			}),
		]);
	});

	it("should report a SHORTS_* variable that names no setting, with the closest one", () => {
		// GIVEN the daily cap's variable without its unit
		// WHEN the context is made
		const ctx = makeContext({ SHORTS_DATA_DIR: join(tempDir(), "data"), SHORTS_CAPS_DAILY: "1" });

		// THEN it names the variable it meant, with the caps at risk
		expect(ctx.settingsIssues).toEqual([
			{
				source: "SHORTS_CAPS_DAILY",
				risk: "caps",
				text: "not a setting; the closest is SHORTS_CAPS_DAILY_USD.",
				setting: "caps.dailyUsd",
			},
		]);
		// AND the default daily cap applies
		expect(ctx.capsFrom.dailyUsd).toBe("default");
	});

	it("should not report the variables that aren't settings: folders, addresses, the installer's and the sandbox's", () => {
		// GIVEN the folders, a provider's address, the installer's and the dev sandbox's variables
		// WHEN the context is made
		const ctx = makeContext({
			SHORTS_DATA_DIR: join(tempDir(), "data"),
			SHORTS_POSTS_DIR: join(tempDir(), "posts"),
			SHORTS_FAL_URL: "http://127.0.0.1:9",
			SHORTS_FISH_AUDIO_URL: "http://127.0.0.1:9",
			SHORTS_INSTALL_DIR: "/opt/shorts-studio",
			SHORTS_VERSION: "0.1.0",
			SHORTS_SANDBOX: "1",
			SHORTS_SANDBOX_DIR: "/tmp/verify-run",
			SHORTS_CACHE_DIR: "/tmp/cache",
		});

		// THEN nothing is reported
		expect(ctx.settingsIssues).toEqual([]);
		// AND the folders say which variable chose them
		expect(ctx.pathsFrom).toEqual({
			data: "SHORTS_DATA_DIR",
			posts: "SHORTS_POSTS_DIR",
			cache: "SHORTS_CACHE_DIR",
			downloads: undefined,
		});
	});

	it("should read brand overrides from SHORTS_BRAND_* variables", () => {
		// GIVEN no brand.json
		// WHEN the image style is set in the environment
		const ctx = makeContext({
			SHORTS_DATA_DIR: join(tempDir(), "data"),
			SHORTS_BRAND_IMAGE_PROMPT_SUFFIX: "film grain",
		});

		// THEN the brand uses it
		expect(ctx.brand).toEqual({ imagePrompt: { suffix: "film grain" } });
	});

	it("should read brand.json again when asked, with the variables over it", () => {
		// GIVEN settings loaded before brand.json changed
		const data = tempDir();
		const file = join(data, "brand.json");
		writeFileSync(file, '{ "voices": {} }');
		const ctx = makeContext({ SHORTS_DATA_DIR: data, SHORTS_BRAND_IMAGE_PROMPT_SUFFIX: "grain" });
		const voices = { deep: { provider: "elevenlabs", voiceId: "v1", languages: ["en"] } };
		writeFileSync(file, JSON.stringify({ voices, voicez: {} }));

		// WHEN the brand is read again
		const now = ctx.brandNow?.();

		// THEN it's the file's now, with its own issues, and the settings loaded stay as they were
		expect(now?.brand).toMatchObject({ voices, imagePrompt: { suffix: "grain" } });
		expect(now?.issues).toHaveLength(1);
		expect(ctx.brand.voices).toEqual({});
		expect(ctx.settingsIssues).toEqual([]);
	});

	it("should take the folders from the environment, with posts inside the data folder by default", () => {
		// GIVEN a data folder set in the environment, and then a posts folder too
		// WHEN the context is made
		const dataOnly = makeContext({ SHORTS_DATA_DIR: "/d" });
		const both = makeContext({ SHORTS_DATA_DIR: "/d", SHORTS_POSTS_DIR: "/p" });

		// THEN posts live in the data folder unless their own folder is set
		expect(dataOnly.paths).toMatchObject({ data: "/d", posts: join("/d", "posts") });
		expect(both.paths).toMatchObject({ data: "/d", posts: "/p" });
		// AND the cache stays outside the data folder, which may be synced between machines
		expect(dataOnly.paths.cache.startsWith("/d")).toBe(false);
	});

	it("should take the cache folder from SHORTS_CACHE_DIR, else from the system's cache folder", () => {
		// GIVEN a cache folder set in the environment, and then none
		// WHEN the context is made
		const set = makeContext({ SHORTS_DATA_DIR: "/d", SHORTS_CACHE_DIR: "/c" });
		const unset = makeContext({ SHORTS_DATA_DIR: "/d", XDG_CACHE_HOME: "/xdg" });

		// THEN the variable wins, and the default is shorts-studio's folder in the user's cache
		expect(set.paths.cache).toBe("/c");
		expect(unset.paths.cache).toBe(
			process.platform === "darwin"
				? join(homedir(), "Library", "Caches", "shorts-studio")
				: process.platform === "linux"
					? join("/xdg", "shorts-studio")
					: unset.paths.cache,
		);
	});

	it("should refuse a SHORTS_PROVIDERS_* variable, since providers are set in config.json only", () => {
		// GIVEN no config.json
		// WHEN a variable that looks like a provider limit is set
		const ctx = makeContext({
			SHORTS_DATA_DIR: join(tempDir(), "data"),
			SHORTS_PROVIDERS_FAL_PARALLEL: "2",
		});

		// THEN it's reported and limits nothing
		expect(ctx.config.providers).toBeUndefined();
		expect(ctx.settingsIssues[0]).toMatchObject({ source: "SHORTS_PROVIDERS_FAL_PARALLEL" });
		expect(ctx.settingsIssues[0]?.text).toContain("providers are set in config.json only");
	});

	it("should read the render slots and provider limits from config.json", () => {
		// GIVEN a config.json with both
		const data = join(tempDir(), "data");
		mkdirSync(data, { recursive: true });
		writeFileSync(
			join(data, "config.json"),
			'{ "render": { "slots": 2 }, "providers": { "fal": { "parallel": 5 } } }',
		);

		// WHEN the context is made
		const ctx = makeContext({ SHORTS_DATA_DIR: data });

		// THEN both apply, with nothing reported
		expect(ctx.config.render).toEqual({ slots: 2 });
		expect(ctx.config.providers).toEqual({ fal: { parallel: 5 } });
		expect(ctx.settingsIssues).toEqual([]);
	});

	it("should refuse render slots below one", () => {
		// GIVEN a config.json asking for no render slots
		const data = join(tempDir(), "data");
		mkdirSync(data, { recursive: true });
		writeFileSync(join(data, "config.json"), '{ "render": { "slots": 0 } }');

		// WHEN the context is made
		const ctx = makeContext({ SHORTS_DATA_DIR: data });

		// THEN the file is reported, naming the setting, and the default applies
		expect(ctx.config.render?.slots).toBeUndefined();
		expect(ctx.settingsIssues[0]?.text).toContain("render.slots");
	});

	it("should point a provider at the base URL its SHORTS_<NAME>_URL gives", () => {
		// GIVEN a fake FAL's address in the environment
		// WHEN the context is made
		const ctx = makeContext({ SHORTS_DATA_DIR: "/d", SHORTS_FAL_URL: "http://127.0.0.1:9" });

		// THEN FAL's requests go there
		expect(ctx.endpoints).toEqual({ fal: "http://127.0.0.1:9" });
	});

	it("should map a provider name with several words to its kebab-case name", () => {
		// GIVEN a fake for a provider whose name has two words
		// WHEN the context is made
		const ctx = makeContext({ SHORTS_DATA_DIR: "/d", SHORTS_FISH_AUDIO_URL: "http://127.0.0.1:9" });

		// THEN the address is found under the provider's name
		expect(ctx.endpoints).toEqual({ "fish-audio": "http://127.0.0.1:9" });
	});

	it("should read an API key from the environment, hidden when printed", async () => {
		// GIVEN FAL_KEY in the environment
		const ctx = makeContext({ SHORTS_DATA_DIR: "/d", FAL_KEY: "from-env" });

		// WHEN the key is asked for
		const key = await ctx.secret({ env: "FAL_KEY", keychain: "fal-key" });

		// THEN the environment's value is used
		expect(key && Redacted.value(key)).toBe("from-env");
		// AND printing it, as a log line or an error would, doesn't show it
		expect(String(key)).not.toContain("from-env");
		expect(JSON.stringify({ key })).not.toContain("from-env");
	});

	it.runIf(process.platform === "darwin")(
		"should look a key up in the Keychain under the account USER names",
		async () => {
			// GIVEN a fake `security` that records what it's asked and finds nothing
			const bin = tempDir();
			const asked = join(bin, "asked");
			writeFileSync(
				join(bin, "security"),
				`#!/bin/sh\nprintf '%s\\n' "$@" > "${asked}"\nexit 44\n`,
				{ mode: 0o755 },
			);
			vi.stubEnv("PATH", `${bin}:${process.env["PATH"]}`);
			onTestFinished(() => {
				vi.unstubAllEnvs();
			});
			// AND the dev sandbox's account, with the key unset
			const ctx = makeContext({ SHORTS_DATA_DIR: "/d", USER: "shorts-sandbox" });

			// WHEN the key is asked for
			const key = await ctx.secret({ env: "FAL_KEY", keychain: "fal-key" });

			// THEN the Keychain was asked for that account, so the real user's keys stay out of reach
			expect(readFileSync(asked, "utf8").split("\n")).toEqual(
				expect.arrayContaining(["-a", "shorts-sandbox", "-s", "fal-key"]),
			);
			// AND nothing was found
			expect(key).toBeUndefined();
		},
	);

	it("should name the marker of the agent whose shell it runs in", () => {
		// GIVEN an agent's marker in the environment, and another environment without it
		// WHEN a context is made from each
		const inAgent = makeContext({ SHORTS_DATA_DIR: "/d", CLAUDECODE: "1" });
		const plain = makeContext({ SHORTS_DATA_DIR: "/d", CLAUDECODE: "" });

		// THEN only the first names a marker
		expect(inAgent.agentShell).toBe("CLAUDECODE");
		expect(plain.agentShell).toBeUndefined();
		// AND Codex's sandbox variables and OpenCode's marker mark their shells too
		for (const marker of ["CODEX_SANDBOX", "CODEX_SANDBOX_NETWORK_DISABLED", "OPENCODE"]) {
			expect(makeContext({ SHORTS_DATA_DIR: "/d", [marker]: "1" }).agentShell, marker).toBe(marker);
		}
	});
});

describe("resolvePaths", () => {
	const home = "/home/ana";

	it.each(["darwin", "linux", "win32"] as const)(
		"should keep the data folder in shorts-studio in the home folder on %s",
		(platform) => {
			// GIVEN no folder variable on that platform
			// WHEN the folders are worked out
			const paths = resolvePaths({}, home, platform);

			// THEN the data folder is <home>/shorts-studio, with posts inside it
			expect(paths.data).toBe(join(home, "shorts-studio"));
			expect(paths.posts).toBe(join(home, "shorts-studio", "posts"));
		},
	);

	it("should keep the cache in each OS's cache folder", () => {
		// GIVEN each platform's own cache variables
		const env = { LOCALAPPDATA: "C:\\Users\\ana\\AppData\\Local", XDG_CACHE_HOME: "/x/cache" };

		// WHEN the folders are worked out
		const [mac, linux, windows] = (["darwin", "linux", "win32"] as const).map(
			(platform) => resolvePaths(env, home, platform).cache,
		);

		// THEN each is that OS's per-user cache folder
		expect(mac).toBe(join(home, "Library", "Caches", "shorts-studio"));
		expect(linux).toBe(join("/x/cache", "shorts-studio"));
		expect(windows).toBe(join(env.LOCALAPPDATA, "shorts-studio", "cache"));
	});

	it("should use the folders the variables name", () => {
		// GIVEN every folder variable set
		const env = {
			SHORTS_DATA_DIR: "/d",
			SHORTS_POSTS_DIR: "/p",
			SHORTS_CACHE_DIR: "/c",
			SHORTS_DOWNLOADS_DIR: "/dl",
		};

		// WHEN the folders are worked out
		const paths = resolvePaths(env, home, "linux");

		// THEN they win over the defaults
		expect(paths).toEqual({ data: "/d", posts: "/p", cache: "/c", downloads: "/dl" });
	});

	it("should put only the posts elsewhere when SHORTS_POSTS_DIR alone is set", () => {
		// GIVEN only the posts folder named
		// WHEN the folders are worked out
		const paths = resolvePaths({ SHORTS_POSTS_DIR: "/p" }, home, "darwin");

		// THEN posts go there and the rest stays in the default folder
		expect(paths.posts).toBe("/p");
		expect(paths.data).toBe(join(home, "shorts-studio"));
	});

	it("should read an empty variable as unset, so no folder is ever relative", () => {
		// GIVEN every variable that names a folder set to an empty value
		const env = {
			SHORTS_DATA_DIR: "",
			SHORTS_POSTS_DIR: "",
			SHORTS_CACHE_DIR: "",
			SHORTS_DOWNLOADS_DIR: "",
			XDG_CACHE_HOME: "",
			LOCALAPPDATA: "",
		};

		// WHEN the folders are worked out on Linux and Windows
		const linux = resolvePaths(env, home, "linux");
		const windows = resolvePaths(env, home, "win32");

		// THEN each falls back to its default under the home folder
		expect(linux).toEqual({
			data: join(home, "shorts-studio"),
			posts: join(home, "shorts-studio", "posts"),
			cache: join(home, ".cache", "shorts-studio"),
			downloads: join(home, "Downloads"),
		});
		expect(windows.cache).toBe(join(home, "AppData", "Local", "shorts-studio", "cache"));
	});
});

describe("the downloads folder", () => {
	const home = "/home/someone";
	const userDirs = (text: string) => () => text;

	it("should take the folder a Linux desktop names, localised", () => {
		// GIVEN a Catalan desktop whose user-dirs.dirs names Baixades
		const read = userDirs(
			'XDG_DESKTOP_DIR="$HOME/Escriptori"\nXDG_DOWNLOAD_DIR="$HOME/Baixades"\n',
		);

		// WHEN the folders are worked out on Linux
		const paths = resolvePaths({}, home, "linux", read);

		// THEN downloads are read from Baixades, written as Linux writes it on any machine
		expect(paths.downloads).toBe("/home/someone/Baixades");
	});

	it("should fall back to Downloads when the desktop names none, or only the home folder", () => {
		// GIVEN no user-dirs.dirs, and one that sets the download folder to $HOME
		// WHEN the folders are worked out on Linux
		const none = resolvePaths({}, home, "linux", () => undefined);
		const homeOnly = resolvePaths({}, home, "linux", userDirs('XDG_DOWNLOAD_DIR="$HOME"'));

		// THEN both read the Downloads folder in the home folder
		expect(none.downloads).toBe(join(home, "Downloads"));
		expect(homeOnly.downloads).toBe(join(home, "Downloads"));
	});

	it("should let SHORTS_DOWNLOADS_DIR win, and not count it as an unknown setting", () => {
		// GIVEN the variable set, as the worktree sandbox does
		const ctx = makeContext({
			SHORTS_DATA_DIR: join(tempDir(), "data"),
			SHORTS_DOWNLOADS_DIR: "/tmp/sandbox/downloads",
		});

		// WHEN the context is made
		// THEN the folder is the variable's, and nothing is reported about it
		expect(ctx.paths.downloads).toBe("/tmp/sandbox/downloads");
		expect(ctx.pathsFrom.downloads).toBe("SHORTS_DOWNLOADS_DIR");
		expect(ctx.settingsIssues).toEqual([]);
	});
});

describe("processStartedAt", () => {
	it.skipIf(process.platform === "win32")(
		"should tell when a process started during the test began",
		async () => {
			// GIVEN a process started now, still running
			const before = Date.now();
			const child = spawn(process.execPath, ["-e", "setTimeout(() => {}, 10_000)"]);
			onTestFinished(() => {
				child.kill();
			});
			await once(child, "spawn");

			// WHEN the context is asked when it started
			const started = await makeContext({ SHORTS_DATA_DIR: tempDir() }).processStartedAt(
				child.pid ?? 0,
			);

			// THEN it is that moment, to the whole second ps counts in
			expect(started).toBeInstanceOf(Date);
			expect(started?.getTime()).toBeGreaterThanOrEqual(before - 2_000);
			expect(started?.getTime()).toBeLessThanOrEqual(Date.now());
		},
	);

	it.skipIf(process.platform === "win32")(
		"should say nothing for a process number no process has",
		async () => {
			// GIVEN the number of a process that has ended
			const child = spawn(process.execPath, ["-e", ""]);
			await once(child, "exit");

			// WHEN it is asked when that process started
			const started = await processStartedAt(child.pid ?? 0);

			// THEN there's no answer, so a lock naming it is judged as before
			expect(started).toBeUndefined();
		},
	);

	it("should not run ps on Windows", async () => {
		// GIVEN a program runner that records what it's asked to run
		const ran: Array<string> = [];
		const run = async (file: string) => {
			ran.push(file);
			return { code: 0, stdout: "00:05", stderr: "" };
		};

		// WHEN it is asked on Windows when this process started
		const started = await processStartedAt(process.pid, run, "win32");

		// THEN there's no answer, and nothing was run
		expect(started).toBeUndefined();
		expect(ran).toEqual([]);
	});

	it("should say nothing when ps can't run or fails", async () => {
		// GIVEN a ps that isn't installed, and one that exits with an error
		const missing = async (): Promise<never> => {
			throw new Error("spawn ps ENOENT");
		};
		const failing = async () => ({ code: 1, stdout: "", stderr: "ps: bad option" });

		// WHEN each is asked when this process started
		// THEN neither answers
		expect(await processStartedAt(process.pid, missing, "linux")).toBeUndefined();
		expect(await processStartedAt(process.pid, failing, "linux")).toBeUndefined();
	});
});

describe("elapsedSeconds", () => {
	it.each([
		["minutes and seconds", "05:07", 5 * 60 + 7],
		["hours, minutes and seconds", "02:05:07", (2 * 60 + 5) * 60 + 7],
		["days, hours, minutes and seconds", "3-02:05:07", ((3 * 24 + 2) * 60 + 5) * 60 + 7],
		["a process started this second, padded as ps pads it", "      00:00\n", 0],
	])("should read %s", (_, etime, seconds) => {
		// GIVEN ps's elapsed time in one of its forms
		// WHEN it is read
		// THEN it is the seconds since the process started
		expect(elapsedSeconds(etime)).toBe(seconds);
	});

	it.each([
		["nothing", ""],
		["a header", "ELAPSED"],
		["days without hours", "1-05:07"],
		["seconds alone", "7"],
	])("should read %s as no answer", (_, etime) => {
		// GIVEN output that isn't an elapsed time
		// WHEN it is read
		// THEN there's no answer, rather than a wrong start
		expect(elapsedSeconds(etime)).toBeUndefined();
	});
});

describe("machineIdOf", () => {
	it("should make an id once and give the same one every time after", () => {
		// GIVEN an empty cache folder
		const cache = join(tempDir(), "cache");

		// WHEN the machine's id is asked for twice
		const first = machineIdOf(cache);
		const second = machineIdOf(cache);

		// THEN it's saved in the cache folder, and doesn't change
		expect(first).not.toBe("");
		expect(second).toBe(first);
		expect(readFileSync(join(cache, "machine-id"), "utf8").trim()).toBe(first);
	});
});

describe("memoryLimit", () => {
	const GB = 1024 ** 3;

	it("should take a container's limit when it's below the machine's memory", () => {
		// GIVEN a 64 GB machine running a container limited to 6 GB
		// WHEN the limit is read
		// THEN the container's limit counts
		expect(memoryLimit(64 * GB, 6 * GB)).toBe(6 * GB);
	});

	it("should take the machine's memory when there's no limit, or one above it", () => {
		// GIVEN no container limit (0), none known (undefined), or a limit larger than the machine
		// WHEN the limit is read
		// THEN the machine's memory counts
		expect(memoryLimit(16 * GB, 0)).toBe(16 * GB);
		expect(memoryLimit(16 * GB, undefined)).toBe(16 * GB);
		expect(memoryLimit(16 * GB, 2 ** 62)).toBe(16 * GB);
	});
});

describe("coreLimit", () => {
	it("should take the cores the runtime says this process may use", () => {
		// GIVEN a container given 2 of the machine's 10 cores
		// WHEN the cores are counted
		// THEN they're the container's 2
		expect(coreLimit(2, 10)).toBe(2);
	});

	it("should count the machine's cores where the runtime can't say, and never fewer than one", () => {
		// GIVEN a runtime without availableParallelism, and one that answers 0
		// WHEN the cores are counted
		// THEN they're the machine's, or one
		expect(coreLimit(undefined, 8)).toBe(8);
		expect(coreLimit(0, 0)).toBe(1);
	});
});

describe("makeContext's tools", () => {
	it("should run the ffmpeg SHORTS_TOOLS_FFMPEG names, and the ffprobe beside it", () => {
		// GIVEN an ffmpeg and ffprobe in a folder off PATH, named by the variable
		const bin = tempDir();
		// Windows looks for the ffprobe beside it as ffprobe.exe.
		const exe = process.platform === "win32" ? ".exe" : "";
		writeFileSync(join(bin, "ffmpeg"), "");
		writeFileSync(join(bin, `ffprobe${exe}`), "");

		// WHEN the context is made
		const ctx = makeContext({
			SHORTS_DATA_DIR: tempDir(),
			SHORTS_TOOLS_FFMPEG: join(bin, "ffmpeg"),
		});

		// THEN both come from that folder, with no settings issue
		expect(ctx.tool("ffmpeg")).toEqual({ path: join(bin, "ffmpeg"), from: "tools.ffmpeg" });
		expect(ctx.tool("ffprobe")).toEqual({
			path: join(bin, `ffprobe${exe}`),
			from: "beside tools.ffmpeg",
		});
		expect(ctx.settingsIssues).toEqual([]);
	});

	it("should know it runs from a clone, and the PATH it was given", () => {
		// GIVEN this test, which runs from the repository's source
		// WHEN the context is made with a short PATH
		const ctx = makeContext({
			SHORTS_DATA_DIR: tempDir(),
			PATH: ["/usr/bin", "/bin"].join(delimiter),
		});

		// THEN it's in a clone, and searches that PATH
		expect(ctx.host.inClone).toBe(true);
		expect(ctx.host.searchPath).toEqual(["/usr/bin", "/bin"]);
	});
});
