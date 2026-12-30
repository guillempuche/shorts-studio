// Downloads with the user's own yt-dlp: never bundled, because Instagram and TikTok break old
// versions often. Audio only, as mp3, with pauses between posts so the account isn't
// rate-limited or flagged. Browser cookies (Instagram needs a login) are used only when
// `download.cookiesFromBrowser` is set in config.json.

import type { Check } from "@shorts-studio/kernel";
import { attempt, failWith, tryRun, ytDlpInstall, ytDlpUpdate } from "@shorts-studio/kernel";
import type { ProviderContext } from "@shorts-studio/manifest";
import { ProviderEnv } from "@shorts-studio/manifest";
import { Downloader, type DownloadResult } from "@shorts-studio/usecases/audio/ports";
import { Effect, Layer } from "effect";

/** yt-dlp needs updating once it's this old: the platforms change faster than that. */
const MAX_AGE_DAYS = 60;

const versionCheck = async (ctx: ProviderContext): Promise<Check> => {
	const result = await tryRun(ctx, "yt-dlp", ["--version"]);
	if (result?.code !== 0) {
		return {
			name: "yt-dlp",
			status: "warn",
			detail: "not found (only needed to download reels)",
			fix: `Install it: ${ytDlpInstall(ctx.host)}.`,
		};
	}
	const version = result.stdout.trim();
	const match = /^(\d{4})\.(\d{2})\.(\d{2})/.exec(version);
	const ageDays =
		match === null
			? undefined
			: Math.floor(
					(ctx.now().getTime() - Date.parse(`${match[1]}-${match[2]}-${match[3]}`)) / 86_400_000,
				);
	return ageDays !== undefined && ageDays > MAX_AGE_DAYS
		? {
				name: "yt-dlp",
				status: "warn",
				detail: `${version}, ${ageDays} days old`,
				fix: `Update it, since Instagram and TikTok break old versions: ${ytDlpUpdate(ctx.host)}.`,
			}
		: { name: "yt-dlp", status: "ok", detail: version };
};

/** `text` with `…` for what can be a secret in its links: a connection error can print a whole one. */
const withoutLinkSecrets = (text: string): string =>
	text
		// A login before the host, up to the last @, since a password can hold one.
		.replace(/\/\/[^\s/?#]+@/g, "//…@")
		// All that follows the `?`, where platforms sign their media links. A signature can hold quotes
		// and brackets, but ones that end the match belong to the sentence around the link, so they stay.
		.replace(/\?[^\s"<>]*[^\s"<>'():,.]/g, "?…");

/**
 * What went wrong, from yt-dlp's stderr: its ERROR lines, or its last 5 lines when none says
 * ERROR, so a failure that names no error, such as a bad cookies setting, still says something.
 * Links in them lose what can be a secret, since an agent reads these lines.
 */
export const errorLines = (stderr: string): string => {
	const lines = stderr.split("\n").filter((line) => line.trim() !== "");
	const errors = lines.filter((line) => line.includes("ERROR"));
	return withoutLinkSecrets((errors.length > 0 ? errors : lines.slice(-5)).join("\n"));
};

const downloader = (ctx: ProviderContext): Downloader["Service"] => {
	const common = (): ReadonlyArray<string> => [
		...(ctx.config.download?.cookiesFromBrowser !== undefined
			? ["--cookies-from-browser", ctx.config.download.cookiesFromBrowser]
			: []),
		"--extract-audio",
		"--audio-format",
		"mp3",
		"--sleep-interval",
		"5",
		"--max-sleep-interval",
		"15",
		"--no-progress",
	];

	const run = (cwd: string, args: ReadonlyArray<string>) =>
		attempt(
			async (signal): Promise<DownloadResult> => {
				const result = await ctx.run("yt-dlp", [...common(), ...args], { signal, cwd });
				return { ok: result.code === 0, errors: errorLines(result.stderr) };
			},
			failWith("missing-tool", `Install yt-dlp: ${ytDlpInstall(ctx.host)}.`),
		);

	return {
		provider: "yt-dlp",
		keys: [],
		checks: Effect.promise(async () => [await versionCheck(ctx)]),
		downloadList: (job) =>
			run(job.cwd, [
				"--download-archive",
				job.archiveFile,
				"--output",
				job.output,
				"--batch-file",
				job.urlsFile,
			]),
		// One item, since a link can name a list or a post of several videos, and only one becomes the
		// audio. `--` ends the options, so a URL that starts with "-" can't be read as one.
		downloadOne: (job) =>
			run(job.cwd, ["--playlist-items", "1", "--output", job.output, "--", job.url]),
	};
};

export const ytDlpLayer = Layer.effect(Downloader, ProviderEnv.useSync(downloader));
