import { Downloader } from "@shorts-studio/usecases/audio/ports";
import { tempDir } from "@shorts-studio/usecases/test/context";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { providerContext, providerOf } from "./test/context.ts";
import { errorLines, ytDlpLayer } from "./yt-dlp.ts";

/** yt-dlp's downloader with a stand-in for the program that records the arguments it gets. */
const recordingDownloader = async () => {
	const calls: Array<ReadonlyArray<string>> = [];
	const ctx = providerContext({
		run: async (_file, args) => {
			calls.push(args);
			return { code: 0, stdout: "", stderr: "" };
		},
	});
	const downloader = await providerOf(Downloader, ytDlpLayer, ctx);
	return { calls, downloader };
};

describe("yt-dlp downloadOne", () => {
	it("should pass the URL after `--`, so one starting with '-' can't be read as an option", async () => {
		// GIVEN yt-dlp, recorded instead of run
		const { calls, downloader } = await recordingDownloader();

		// WHEN one post is downloaded from a "URL" that looks like an option
		await Effect.runPromise(
			downloader.downloadOne({ cwd: tempDir(), url: "--exec=touch x", output: "%(id)s.%(ext)s" }),
		);

		// THEN yt-dlp gets it after `--`, the end of its options (the call is what reaches yt-dlp)
		expect(calls[0]?.slice(-2)).toEqual(["--", "--exec=touch x"]);
	});

	it("should ask for one item, while a collection asks for all of them", async () => {
		// GIVEN yt-dlp, recorded instead of run
		const { calls, downloader } = await recordingDownloader();
		const output = "%(id)s.%(ext)s";

		// WHEN one link is downloaded, then a collection
		const cwd = tempDir();
		await Effect.runPromise(downloader.downloadOne({ cwd, url: "https://a.example/list", output }));
		await Effect.runPromise(
			downloader.downloadList({ cwd, urlsFile: "urls.txt", archiveFile: "done.txt", output }),
		);

		// THEN only the first is limited to the link's first item
		expect(calls[0]?.join(" ")).toContain("--playlist-items 1 ");
		expect(calls[1]).not.toContain("--playlist-items");
	});
});

describe("yt-dlp errors", () => {
	it("should keep the lines that say ERROR", () => {
		// GIVEN stderr with an ERROR line among others
		// THEN only that line is kept
		expect(errorLines("[info] one\nERROR: private video\n[info] two\n")).toBe(
			"ERROR: private video",
		);
	});

	it.each([
		[
			"a signed media link",
			"ERROR: HTTPSConnectionPool(host='cdn.example', port=443): Max retries exceeded with url: /v.mp4?sig=MADEUP&exp=1 (Caused by timeout)",
			"ERROR: HTTPSConnectionPool(host='cdn.example', port=443): Max retries exceeded with url: /v.mp4?… (Caused by timeout)",
		],
		[
			"a quoted link",
			"ERROR: Invalid URL 'https://cdn.example/v.mp4?sig=MADEUP': no host",
			"ERROR: Invalid URL 'https://cdn.example/v.mp4?…': no host",
		],
		[
			"a signature with quotes and brackets in it",
			"ERROR: Max retries exceeded with url: /v.mp4?sig=a(b)MADEUP&t='MADEUP' (Caused by timeout)",
			"ERROR: Max retries exceeded with url: /v.mp4?…' (Caused by timeout)",
		],
		[
			"a password with an @",
			"ERROR: Cannot connect to proxy http://ana:MADE@UP@proxy.example:8080",
			"ERROR: Cannot connect to proxy http://…@proxy.example:8080",
		],
		[
			"a proxy's login",
			"ERROR: Cannot connect to proxy http://ana:MADEUP@proxy.example:8080",
			"ERROR: Cannot connect to proxy http://…@proxy.example:8080",
		],
		[
			"a login in the last lines, when none says ERROR",
			"yt-dlp: error: invalid proxy socks5://ana:MADEUP@proxy.example",
			"yt-dlp: error: invalid proxy socks5://…@proxy.example",
		],
	])("should hide %s and keep the reason", (_, stderr, shown) => {
		// GIVEN an error line that holds a made-up secret in a link
		// THEN the link's secret part is gone, and the rest stays
		expect(errorLines(stderr)).toBe(shown);
	});

	it("should keep a cookie folder, a profile's link and a question whole", () => {
		// GIVEN errors with nothing to hide: the user's own folder, a profile, and a plain question
		const stderr =
			"ERROR: could not find firefox cookies database in '/Users/ana/Firefox'\nERROR: Unsupported URL: https://video.example/@ana\nERROR: Is the post private? Log in first";

		// THEN they stay whole, since the user needs them to fix it
		expect(errorLines(stderr)).toBe(stderr);
	});

	it("should fall back to the last five lines when none says ERROR", async () => {
		// GIVEN a yt-dlp that fails with seven lines on stderr, none saying ERROR
		const stderr = ["1", "2", "3", "4", "5", "6", "no such browser: firefx"].join("\n");
		const ctx = providerContext({ run: async () => ({ code: 1, stdout: "", stderr }) });
		const downloader = await providerOf(Downloader, ytDlpLayer, ctx);

		// WHEN a collection is downloaded
		const result = await Effect.runPromise(
			downloader.downloadList({
				cwd: tempDir(),
				urlsFile: "urls.txt",
				archiveFile: "downloaded.txt",
				output: "audio/%(id)s.%(ext)s",
			}),
		);

		// THEN it failed, and its errors are the last five lines
		expect(result.ok).toBe(false);
		expect(result.errors).toBe(["3", "4", "5", "6", "no such browser: firefx"].join("\n"));
	});
});
