// `config show` and `config check` (alias `doctor`): where everything lives, which keys are set,
// and whether the tools work. Run one before deciding something is broken.

import { accessSync, constants, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { ErrorCode, fail } from "@shorts-studio/domain/errors";
import type { Job } from "@shorts-studio/domain/manifest/model-settings";
import { problemLines } from "@shorts-studio/domain/problems";
import { installCommand } from "@shorts-studio/domain/release";
import { DateTime, Effect, Option, Result, Schema } from "effect";
import { Downloader, Transcriber } from "../audio/ports.ts";
import { Brands } from "../brand/ports.ts";
import { ClipTools } from "../clip-tools.ts";
import {
	CORES_PER_RENDER_SLOT,
	type Context,
	defaultRenderSlots,
	MEMORY_KEPT_BACK,
	MEMORY_PER_RENDER_SLOT,
	settingsIssueLine,
} from "../context.ts";
import { ImageMaker } from "../images/ports.ts";
import { keyFix } from "../inputs.ts";
import { jobOffers } from "../job-offers.ts";
import { caps, ledgerFile, readLedger } from "../ledger.ts";
import { lookChecks } from "../look-checks.ts";
import { modelChecks, modelNameFor } from "../models.ts";
import { roundUsd, usd } from "../money.ts";
import { defineOperation } from "../operation.ts";
import { outboxDirOf } from "../outbox-dir.ts";
import type { Check, ProviderInfo } from "../ports.ts";
import { MediaTools } from "../ports.ts";
import { withProfile } from "../post-brand.ts";
import { readPosts, unknownKeysOf } from "../post-store.ts";
import { FontDownloader, Renderer, type TextRenderer } from "../render/ports.ts";
import { Notifier } from "../review/ports.ts";
import { passkeyCheck } from "../review-page/self-test.ts";
import { RhythmFinder } from "../rhythm-finder.ts";
import { type KeySpec, MCP_RESTART } from "../run-context.ts";
import { agentStep } from "../steps.ts";
import { newerRelease, readUpdateState, updateFile } from "../update-check.ts";
import { worldNames } from "../worlds.ts";
import { worldProblems } from "./world.ts";

const CheckRow = Schema.Struct({
	name: Schema.String,
	status: Schema.Literals(["ok", "warn", "fail"]),
	detail: Schema.String,
	fix: Schema.optionalKey(Schema.String),
	code: Schema.optionalKey(ErrorCode),
});

/**
 * Jobs only some posts need: until config.json chooses their provider, a missing key of theirs is
 * a warning, so doctor stays green for someone who never makes a voice-over or music.
 */
const OPTIONAL_JOBS: ReadonlySet<Job> = new Set(["voice", "music"]);

const isOptional = (ctx: Context, job: Job): boolean =>
	OPTIONAL_JOBS.has(job) && ctx.config[job]?.provider === undefined;

const keyCheck = async (
	ctx: Context,
	provider: string,
	key: KeySpec,
	required: boolean,
): Promise<Check> =>
	(await ctx.secret(key)) !== undefined
		? { name: key.env, status: "ok", detail: `set (${provider} needs it)` }
		: {
				name: key.env,
				status: required ? "fail" : "warn",
				detail: required
					? `missing (${provider} needs it)`
					: `missing (${provider} needs it for voice-overs and music, which no post makes until you set it)`,
				fix: keyFix(process.platform, process.env["SHELL"], key),
				code: "missing-key",
			};

/**
 * Settings that can't be used, or that name no setting. Their defaults are used instead, which
 * may not be what the user wanted: a bad file or variable is a problem to fix, a fallback like
 * TZ's only a warning.
 */
const settingsChecks = (ctx: Context): ReadonlyArray<Check> => [
	...ctx.settingsIssues.map((issue) => ({
		name: "settings",
		status: "fail" as const,
		detail: settingsIssueLine(issue),
		fix: `${issue.source.startsWith("SHORTS_") ? "Fix that variable, or unset it" : "Fix that setting, or remove it"} to use the default. ${MCP_RESTART}`,
		code: "failed" as const,
	})),
	...ctx.settingsWarnings.map((warning) => ({
		name: "settings",
		status: "warn" as const,
		detail: warning,
		fix: `Fix that setting, or unset it to use the default. ${MCP_RESTART}`,
		code: "failed" as const,
	})),
];

/**
 * Why `dir` can't hold files, or undefined when it can: it's a folder this user can write, or
 * it's missing under one, since commands make the folders they need. `at` walks up from `dir` to
 * the nearest path that exists.
 */
const folderProblem = (dir: string, at = dir): string | undefined => {
	const stat = statOrMissing(at);
	if (stat === undefined) {
		const parent = dirname(at);
		return parent === at
			? `${dir} can't be made: nothing above it exists`
			: folderProblem(dir, parent);
	}
	const soCantMakeDir = at === dir ? "" : `, so ${dir} can't be made`;
	if (!stat.isDirectory()) return `${at} is a file, not a folder${soCantMakeDir}`;
	try {
		accessSync(at, constants.W_OK);
		return undefined;
	} catch {
		return `${at} can't be written by this user${soCantMakeDir}`;
	}
};

/**
 * A path's details, or undefined when it can't be looked at, as when a file stands where a
 * folder above it should be: the folder above then says what's wrong.
 */
const statOrMissing = (path: string) => {
	try {
		return statSync(path, { throwIfNoEntry: false });
	} catch {
		return undefined;
	}
};

/** A folder row: blocking, since nothing can be saved without it. It names the variable that set it. */
const folderCheck = (name: string, dir: string, setBy: string | undefined, envName: string) => {
	const problem = folderProblem(dir);
	if (problem === undefined) return { name, status: "ok" as const, detail: dir };
	return {
		name,
		status: "fail" as const,
		detail: setBy === undefined ? problem : `${problem} (set by ${setBy})`,
		fix:
			setBy === undefined
				? `Make it a folder you can write, or set ${envName} to one.`
				: `Set ${setBy} to a folder you can write, or unset it to use the default. ${MCP_RESTART}`,
		code: "failed" as const,
	};
};

/**
 * Where `image import` looks for Midjourney downloads. Only read, and not everyone has one (a
 * server, CI), so its absence is information, never a failure.
 */
const downloadsCheck = (ctx: Context): Check => {
	const dir = ctx.paths.downloads;
	const from = ctx.pathsFrom.downloads === undefined ? "" : ` (set by ${ctx.pathsFrom.downloads})`;
	return {
		name: "downloads folder",
		status: "ok",
		detail:
			statOrMissing(dir)?.isDirectory() === true
				? `${dir}${from}`
				: `${dir}${from} isn't there; image import --from <folder> reads another, or set SHORTS_DOWNLOADS_DIR`,
	};
};

/**
 * `path` with symlinks resolved, through its nearest folder that exists (`/var` is `/private/var`).
 * The native call also gives macOS's on-disk case, so `/users/me` compares equal to `/Users/me`.
 */
const realOf = (path: string): string => {
	try {
		return realpathSync.native(path);
	} catch {
		const parent = dirname(path);
		return parent === path ? path : join(realOf(parent), basename(path));
	}
};

/** `~/Library/CloudStorage/<folder>`'s service: the folder is `<Service>-<account>`. */
const CLOUD_STORAGE: ReadonlyArray<readonly [prefix: string, service: string]> = [
	["Dropbox", "Dropbox"],
	["OneDrive", "OneDrive"],
	["GoogleDrive", "Google Drive"],
	["Box", "Box"],
];

/**
 * The service that syncs `path`, or undefined. Both paths are already resolved. Folders directly
 * in the home folder only, so a `Dropbox` folder deep in a project, or `~/Dropbox-old`, isn't one.
 * With iCloud's Desktop & Documents on, those two folders are synced too.
 */
export const syncServiceOf = (
	path: string,
	home: string,
	desktopAndDocumentsInICloud: boolean,
): string | undefined => {
	const inside = relative(home, path);
	if (inside === "" || inside.startsWith("..") || isAbsolute(inside)) return undefined;
	const [first = "", second = "", third = ""] = inside.split(/[\\/]/);
	if (first === "Library" && second === "Mobile Documents") return "iCloud Drive";
	if (first === "Library" && second === "CloudStorage") {
		// A service not in the list is still named, by the part before its account.
		return (
			CLOUD_STORAGE.find(([prefix]) => third.startsWith(prefix))?.[1] ??
			(third.split("-")[0] || undefined)
		);
	}
	if (first === "Dropbox" || first.startsWith("Dropbox (")) return "Dropbox";
	if (first === "OneDrive" || first.startsWith("OneDrive - ")) return "OneDrive";
	if (first === "Google Drive") return "Google Drive";
	if (first === "iCloudDrive") return "iCloud Drive";
	if (desktopAndDocumentsInICloud && (first === "Desktop" || first === "Documents")) {
		return "iCloud Drive (Desktop & Documents)";
	}
	return undefined;
};

/**
 * A warning row when a posts or data folder is synced: post locks and the ledger aren't safe to
 * share that way, though everything works until a second machine touches them.
 */
const syncedCheck = (name: string, dir: string, envName: string): ReadonlyArray<Check> => {
	const home = realOf(homedir());
	// iCloud keeps synced Desktop and Documents folders here while that option is on.
	const desktopInICloud =
		statOrMissing(join(home, "Library", "Mobile Documents", "com~apple~CloudDocs", "Desktop")) !==
		undefined;
	const service = syncServiceOf(realOf(dir), home, desktopInICloud);
	if (service === undefined) return [];
	return [
		{
			name,
			status: "warn",
			detail: `${dir} is synced by ${service}: post locks and the spend ledger aren't safe to share between machines that way`,
			fix: `Move it out of ${service} and set ${envName} to where it went, then set ${OUTBOX_SET_BY} to a folder in ${service} instead, which gets copies of drafts and finished posts. ${MCP_RESTART}`,
		},
	];
};

/**
 * On the installed binary, whether a newer release is out, as the last background check found
 * it. Read from the cache only: doctor never waits for the network.
 */
const updateCheck = (ctx: Context): ReadonlyArray<Check> => {
	if (ctx.release === undefined) return [];
	const { current, installDir } = ctx.release;
	const latest = newerRelease(readUpdateState(updateFile(ctx.paths.cache)), current);
	return [
		latest === undefined
			? { name: "update", status: "ok", detail: `${current} is the latest release known` }
			: {
					name: "update",
					status: "warn",
					detail: `shorts-studio ${latest} is out (this is ${current})`,
					fix: `Run \`${installCommand(process.platform, installDir)}\`, then restart any agent running \`shorts-studio mcp serve\`.`,
				},
	];
};

/** Whether `inner` is `outer` or a folder inside it. */
const isWithin = (inner: string, outer: string): boolean => {
	const path = relative(resolve(outer), resolve(inner));
	return path === "" || (path.split(sep)[0] !== ".." && !isAbsolute(path));
};

const OUTBOX_SET_BY = "outbox.dir (or SHORTS_OUTBOX_DIR)";

/**
 * The outbox row, only while one is set. It must already exist: unlike the posts folder, a
 * mistyped outbox shouldn't become a new folder. One inside the posts or data folder, or holding
 * them, works but defeats it: syncing it syncs post.json and its locks too.
 */
const outboxCheck = (ctx: Context): ReadonlyArray<Check> => {
	const dir = outboxDirOf(ctx);
	if (Result.isFailure(dir)) {
		return [
			{
				name: "outbox folder",
				status: "fail",
				detail: dir.failure.message,
				fix: dir.failure.fix,
				code: "failed",
			},
		];
	}
	if (Option.isNone(dir.success)) return [];

	const outbox = dir.success.value;
	const problem =
		statOrMissing(outbox)?.isDirectory() === true
			? folderProblem(outbox)
			: `${outbox} isn't a folder`;
	if (problem !== undefined) {
		return [
			{
				name: "outbox folder",
				status: "fail",
				detail: `${problem} (set by ${OUTBOX_SET_BY})`,
				fix: `Create it, or set ${OUTBOX_SET_BY} to a folder you can write. ${MCP_RESTART}`,
				code: "failed",
			},
		];
	}

	const overlapping = (
		[
			["posts", ctx.paths.posts],
			["data", ctx.paths.data],
		] as const
	).filter(([, folder]) => isWithin(outbox, folder) || isWithin(folder, outbox));
	if (overlapping.length === 0) return [{ name: "outbox folder", status: "ok", detail: outbox }];
	return [
		{
			name: "outbox folder",
			status: "warn",
			detail: `${outbox} overlaps the ${overlapping.map(([name]) => name).join(" and ")} folder, so syncing it syncs posts and their locks too`,
			fix: `Set ${OUTBOX_SET_BY} to a folder outside both. ${MCP_RESTART}`,
		},
	];
};

/** The ledger row: the caps are checked against it, so a ledger that doesn't read blocks spending. */
const ledgerCheck = (ctx: Context): Effect.Effect<Check> =>
	readLedger(ctx).pipe(
		Effect.match({
			onSuccess: (entries): Check => ({
				name: "ledger",
				status: "ok",
				detail: entries.length === 0 ? "none yet" : ledgerFile(ctx),
			}),
			onFailure: (error): Check => ({
				name: "ledger",
				status: "fail",
				detail: error.message,
				fix: error.fix,
				code: "failed",
			}),
		}),
	);

/**
 * Posts whose post.json has keys no field takes: commands that change them refuse them until the
 * user fixes the keys. Not blocking, since every other post works. A posts folder that can't be
 * listed has its own row.
 */
const postKeysCheck = (ctx: Context): Effect.Effect<ReadonlyArray<Check>> =>
	readPosts(ctx).pipe(
		Effect.map(({ posts }) => {
			const withKeys = posts.flatMap(({ slug, post }) => {
				const keys = unknownKeysOf(post);
				// An archived post no longer changes, so no write can drop its keys.
				return keys.length === 0 || post.archivedAt !== undefined
					? []
					: [`${slug}: ${keys.map((key) => key.path).join(", ")}`];
			});
			if (withKeys.length === 0)
				return [{ name: "post keys", status: "ok" as const, detail: "none unknown" }];
			const one = withKeys.length === 1;
			return [
				{
					name: "post keys",
					status: "warn" as const,
					detail: `${withKeys.length} post${one ? " has" : "s have"} keys no field takes:\n${withKeys.join("\n")}`,
					fix: `Commands that change ${one ? "it" : "them"} refuse until the user renames or removes the keys; post show --post <slug> names the field each one most likely meant.`,
					code: "failed" as const,
				},
			];
		}),
		Effect.orElseSucceed((): ReadonlyArray<Check> => []),
	);

/** The worlds: a broken file, a model the provider doesn't offer, a default with no file. */
const worldsCheck = (ctx: Context): Effect.Effect<ReadonlyArray<Check>, never, ImageMaker> =>
	Effect.gen(function* () {
		const names = yield* worldNames(ctx);
		if (names.length === 0 && ctx.brand.defaultWorld === undefined) return [];
		const problems = yield* worldProblems(ctx);
		if (problems.length === 0) {
			return [{ name: "worlds", status: "ok" as const, detail: names.join(", ") }];
		}
		return [
			{
				name: "worlds",
				status: "fail" as const,
				detail: problemLines(problems),
				fix: "Fix each file it names; world check checks them again.",
				code: "failed" as const,
			},
		];
	}).pipe(Effect.orElseSucceed((): ReadonlyArray<Check> => []));

const gib = (bytes: number): string => `${Number((bytes / 1024 ** 3).toFixed(1))} GB`;

/** How many renders run at once here, and which limit set that number. */
const renderSlotsCheck = (ctx: Context): Check => {
	const configured = ctx.config.render?.slots;
	if (configured !== undefined) {
		return { name: "render slots", status: "ok", detail: `${configured} (set by render.slots)` };
	}
	const { slots, byMemory, byCores } = defaultRenderSlots(ctx.memoryBytes, ctx.cores);
	// Below the memory kept back, byMemory goes negative; the row shows that as none.
	const memory = `${Math.max(0, byMemory)} by memory (one per ${gib(MEMORY_PER_RENDER_SLOT)} of ${gib(ctx.memoryBytes)}, ${gib(MEMORY_KEPT_BACK)} kept back)`;
	const cores = `${byCores} by cores (one per ${CORES_PER_RENDER_SLOT} of ${ctx.cores})`;
	return {
		name: "render slots",
		status: "ok",
		// The limit that set the number comes first; when neither allows one, the floor of one does.
		detail: `${slots}${slots > Math.max(byMemory, byCores) ? " (at least one)" : ""}: ${byCores < byMemory ? `${cores}; ${memory}` : `${memory}; ${cores}`}. render.slots in config.json changes it`,
	};
};

/**
 * A `providers` entry for a provider no job uses limits nothing, which is often a misspelt name,
 * so it warns, as a model no provider claims does.
 */
const providerSettingsChecks = (ctx: Context, inUse: ReadonlyArray<string>): ReadonlyArray<Check> =>
	Object.keys(ctx.config.providers ?? {})
		.filter((id) => !inUse.includes(id))
		.map((id) => ({
			name: "providers",
			status: "warn" as const,
			detail: `providers.${id} in config.json names no provider in use, so it limits nothing.`,
			fix: `Use one of: ${[...new Set(inUse)].join(", ")}.`,
		}));

/**
 * Each brand profile's rows: what's wrong in its file, then its look's fonts and layout, named by
 * the profile. Problems the default brand's look check already shows, such as a font file that
 * can't be read, aren't repeated. Folders in brands/ that aren't a profile are warnings.
 */
const profileChecks = (ctx: Context, text: TextRenderer, defaultLookRows: ReadonlyArray<Check>) =>
	Effect.gen(function* () {
		const brands = yield* Brands;
		const { names, strays } = yield* brands.list(ctx.paths.data);
		const strayRows = strays.map(
			(stray): Check => ({
				name: "brands",
				status: "warn",
				detail: `${stray.folder} isn't a brand profile: it ${stray.why}.`,
				fix: "Rename it to a profile's name with a brand.json inside, or move it out of brands/.",
			}),
		);
		const shownDetails = new Set(defaultLookRows.map((row) => row.detail));
		const profileRows = yield* Effect.forEach(names, (name) =>
			Effect.gen(function* () {
				const profile = yield* brands.load(ctx.paths.data, name);
				const issueRows = profile.issues.map(
					(issue): Check => ({
						name: `brand ${name}`,
						status: "fail",
						detail: settingsIssueLine(issue),
						fix: `Fix that setting in ${profile.file}, or remove it. Nothing is spent on posts made with --brand ${name} until then.`,
						code: "failed",
					}),
				);
				const lookRows = (yield* lookChecks(withProfile(ctx, profile), text))
					.filter((row) => row.status === "ok" || !shownDetails.has(row.detail))
					.map((row): Check => ({ ...row, name: `${row.name} (${name})` }));
				return [...issueRows, ...lookRows];
			}),
		);
		return [...strayRows, ...profileRows.flat()];
	}).pipe(
		Effect.catch((error) =>
			Effect.succeed<ReadonlyArray<Check>>([
				{ name: "brands", status: "fail", detail: error.message, fix: error.fix, code: "failed" },
			]),
		),
	);

/** A row that isn't ok carries the code a command fails with because of it. */
const withCode =
	(code: ErrorCode) =>
	(row: Check): Check =>
		row.status === "ok" || row.code !== undefined ? row : { ...row, code };

/**
 * The settings, the folders and the ledger, the models, then the tools of every provider in use,
 * then the keys they need.
 */
const runChecks = Effect.fn("runChecks")(function* (ctx: Context) {
	const offers = yield* jobOffers;
	const tools: ReadonlyArray<ProviderInfo> = [
		yield* MediaTools,
		yield* ClipTools,
		yield* RhythmFinder,
		yield* Renderer,
		yield* Downloader,
		yield* FontDownloader,
		yield* Notifier,
	];
	const providers: ReadonlyArray<ProviderInfo> = [...tools, ...offers.map(({ offer }) => offer)];
	const requiredProviders = [
		...tools,
		...offers.filter(({ job }) => !isOptional(ctx, job)).map(({ offer }) => offer),
	];
	const modelRows = yield* modelChecks(ctx, offers);
	const toolRows = yield* Effect.forEach(providers, (provider) => provider.checks, {
		concurrency: "unbounded",
	});
	// One row per check, even when two of a provider's layers (FAL's images and clips) report it.
	const uniqueToolRows = [
		...new Map(toolRows.flat().map((row) => [`${row.name}\u0000${row.detail}`, row])).values(),
	];
	// One row per key, even when two providers need the same one.
	const keys = new Map(
		providers.flatMap((provider) => provider.keys.map((key) => [key.env, { provider, key }])),
	);
	const requiredKeys = new Set(
		requiredProviders.flatMap((provider) => provider.keys.map((key) => key.env)),
	);
	// keyCheck never rejects: `secret` reads a lookup that fails as unset.
	const keyRows = yield* Effect.forEach(
		[...keys.values()],
		({ provider, key }) =>
			Effect.promise(() => keyCheck(ctx, provider.provider, key, requiredKeys.has(key.env))),
		{ concurrency: "unbounded" },
	);
	const text = (yield* Renderer).text;
	const lookRows = yield* lookChecks(ctx, text);
	return [
		...updateCheck(ctx),
		...settingsChecks(ctx),
		folderCheck("data folder", ctx.paths.data, ctx.pathsFrom.data, "SHORTS_DATA_DIR"),
		...syncedCheck("data folder", ctx.paths.data, "SHORTS_DATA_DIR"),
		folderCheck("posts folder", ctx.paths.posts, ctx.pathsFrom.posts, "SHORTS_POSTS_DIR"),
		...syncedCheck("posts folder", ctx.paths.posts, "SHORTS_POSTS_DIR"),
		...(yield* postKeysCheck(ctx)),
		folderCheck("cache folder", ctx.paths.cache, ctx.pathsFrom.cache, "SHORTS_CACHE_DIR"),
		downloadsCheck(ctx),
		...outboxCheck(ctx),
		renderSlotsCheck(ctx),
		...providerSettingsChecks(
			ctx,
			offers.map(({ offer }) => offer.provider),
		),
		yield* ledgerCheck(ctx),
		...lookRows,
		...(yield* profileChecks(ctx, text, lookRows)),
		...(yield* worldsCheck(ctx)),
		yield* passkeyCheck,
		...modelRows.map(withCode("failed")),
		...uniqueToolRows.map(withCode("missing-tool")),
		...keyRows,
	];
});

const MARK = { ok: "✓", warn: "!", fail: "✗" } as const;

/**
 * Where a row's detail starts, past the indent, the mark and the name padded to 20, so a detail
 * of several lines stays in its column.
 */
const DETAIL_INDENT = " ".repeat(25);

/** Each row, with a blocking one's code in brackets: the code a command would fail with. */
const renderChecks = (checks: ReadonlyArray<Check>): ReadonlyArray<string> =>
	checks.flatMap((check) => {
		const detail = check.detail.replaceAll("\n", `\n${DETAIL_INDENT}`);
		const code = check.status === "fail" && check.code !== undefined ? ` [${check.code}]` : "";
		return [
			`  ${MARK[check.status]} ${check.name.padEnd(20)} ${detail}${code}`,
			...(check.fix !== undefined && check.status !== "ok" ? [`      → ${check.fix}`] : []),
		];
	});

export const configShow = defineOperation({
	name: "config_show",
	description:
		"Show the data and posts folders, spending caps, the providers in use, which of their API keys are set (never their values), whether ffmpeg, ffprobe and yt-dlp work, and every check with its status, fix and code.",
	params: {},
	output: Schema.Struct({
		paths: Schema.Struct({ data: Schema.String, posts: Schema.String, cache: Schema.String }),
		caps: Schema.Struct({
			dailyUsd: Schema.Finite,
			monthlyUsd: Schema.Finite,
			postUsd: Schema.Finite,
		}),
		timeZone: Schema.String,
		imageModel: Schema.String,
		imageProvider: Schema.String,
		transcriber: Schema.String,
		checks: Schema.Array(CheckRow),
	}),
	surface: "cli-and-mcp",
	spends: false,
	hints: { readonly: true, destructive: false, idempotent: true, openWorld: false },
	run: Effect.fn("config_show")(function* (_input, ctx) {
		const transcriber = yield* Transcriber;
		const maker = yield* ImageMaker;
		const { dailyUsd, monthlyUsd, postUsd } = caps(ctx);
		return {
			paths: ctx.paths,
			caps: {
				dailyUsd: roundUsd(dailyUsd),
				monthlyUsd: roundUsd(monthlyUsd),
				postUsd: roundUsd(postUsd),
			},
			timeZone: DateTime.zoneToString(ctx.timeZone),
			imageModel: modelNameFor(ctx, maker, "image"),
			imageProvider: maker.provider,
			transcriber: `${transcriber.provider} ${modelNameFor(ctx, transcriber, "transcribe")}`,
			checks: yield* runChecks(ctx),
		};
	}),
	render: (o) => {
		const blocking = o.checks.filter((c) => c.status === "fail").length;
		return [
			`data:  ${o.paths.data}`,
			`posts: ${o.paths.posts}`,
			`cache: ${o.paths.cache}`,
			`caps:  ${usd(o.caps.dailyUsd)}/day, ${usd(o.caps.monthlyUsd)}/month, ${usd(o.caps.postUsd)}/post (days and months in ${o.timeZone})`,
			`transcription: ${o.transcriber}   images: ${o.imageProvider} ${o.imageModel}`,
			"",
			...renderChecks(o.checks),
			"",
			blocking === 0
				? "Ready."
				: `${blocking} blocking problem${blocking === 1 ? "" : "s"}. Fix the ✗ rows above.`,
		].join("\n");
	},
});

export const configCheck = defineOperation({
	name: "config_check",
	description:
		"Check that this machine can run shorts-studio: the settings, the data and posts folders, keys in posts that no field takes, the spend ledger, ffmpeg (with libass while ASS draws the captions), ffprobe, yt-dlp, and the API keys of the providers in use. Fails and lists the fixes when something it needs is missing.",
	params: {},
	output: Schema.Struct({ checks: Schema.Array(CheckRow) }),
	surface: "cli-and-mcp",
	spends: false,
	hints: { readonly: true, destructive: false, idempotent: true, openWorld: false },
	run: Effect.fn("config_check")(function* (_input, ctx) {
		const checks = yield* runChecks(ctx);
		const blocking = checks.filter((c) => c.status === "fail");
		if (blocking.length > 0) {
			return yield* fail(
				"missing-tool",
				`${blocking.length} blocking problem${blocking.length === 1 ? "" : "s"}:\n${renderChecks(blocking).join("\n")}`,
				"Fix each problem listed, then run it again. `config show --json` lists every check with its status and fix.",
				[agentStep("config_show", {}, { note: "every check with its status and fix" })],
			);
		}
		return { checks };
	}),
	render: (o) => [...renderChecks(o.checks), "", "Ready."].join("\n"),
});
