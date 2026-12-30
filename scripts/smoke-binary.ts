// Runs a built shorts-studio through the commands that lean on its runtime: the CLI, the MCP
// server over stdio, Ctrl-C, time zones and, when ffmpeg is installed, child processes and a real
// draft render. The tests run on Node, but the release binaries are compiled by Bun, so this is
// where a gap between the two shows up, before a release instead of in someone's install. It needs
// no keys and spends nothing: paid services point at a closed port, nothing is approved, and the
// draft is drawn from an imported card over a tone, as scripts/offline-render.sh does.
// Every folder it uses has a space and an é in its path, as a Windows user's often does.
//   node scripts/smoke-binary.ts <the binary, or bin/shorts-studio>

import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	rmSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { PAGE_HASHES } from "../apps/cli/src/review-page/page.generated.ts";

const binaryArg = process.argv[2];
if (binaryArg === undefined) {
	console.error("Usage: node scripts/smoke-binary.ts <the binary, or bin/shorts-studio>");
	process.exit(2);
}
const binary = resolve(binaryArg);

const ZONE = "Europe/Madrid";
const scratch = mkdtempSync(join(tmpdir(), "shorts-smoke-"));
const root = join(scratch, "shorts smoke é");
const data = join(root, "data");
const cache = join(root, "cache");
// Temporary files go under the root too, so the checks after Ctrl-C see any left behind.
const temp = join(root, "tmp");
mkdirSync(temp, { recursive: true });

// The caller's environment without its keys or shorts-studio settings. Paid services point at a
// port where nothing answers, so a key still found in the macOS Keychain can't spend anything.
const env: NodeJS.ProcessEnv = {
	...Object.fromEntries(
		Object.entries(process.env).filter(([name]) => !/KEY$|^SHORTS_/.test(name)),
	),
	TZ: ZONE,
	TMPDIR: temp,
	TMP: temp,
	TEMP: temp,
	SHORTS_DATA_DIR: data,
	SHORTS_POSTS_DIR: join(root, "posts"),
	SHORTS_CACHE_DIR: cache,
	// Off for every check but the update check's own, which turns it on.
	SHORTS_NO_UPDATE_CHECK: "1",
	// No check may make this Mac ask its owner; the one of that program itself turns it back on.
	SHORTS_NO_OWNER_PROMPT: "1",
	SHORTS_FAL_URL: "http://127.0.0.1:1",
	SHORTS_TOGETHER_URL: "http://127.0.0.1:1",
};

interface Run {
	readonly status: number | null;
	readonly stdout: string;
	readonly stderr: string;
}

const run = (
	args: ReadonlyArray<string>,
	extraEnv: NodeJS.ProcessEnv = {},
	timeout = 60_000,
): Run => {
	const result = spawnSync(binary, args, {
		env: { ...env, ...extraEnv },
		encoding: "utf8",
		timeout,
	});
	return { status: result.status, stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
};

/** A `--json` run's one object, or undefined when stdout isn't JSON. */
const jsonOf = (result: Run): Record<string, unknown> | undefined => {
	try {
		return JSON.parse(result.stdout) as Record<string, unknown>;
	} catch {
		return undefined;
	}
};

const field = (value: unknown, path: ReadonlyArray<string>): unknown =>
	path.reduce<unknown>(
		(at, key) =>
			typeof at === "object" && at !== null ? (at as Record<string, unknown>)[key] : undefined,
		value,
	);

const failures: Array<string> = [];

/** One check: prints ✓ or ✗, and for ✗ what the binary printed. */
const check = (name: string, ok: boolean, result?: Run): void => {
	console.log(`${ok ? "✓" : "✗"} ${name}`);
	if (ok) return;
	failures.push(name);
	if (result !== undefined) {
		console.log(`    exit ${result.status}`);
		for (const [label, text] of [
			["stdout", result.stdout],
			["stderr", result.stderr],
		] as const) {
			if (text.trim() !== "") console.log(`    ${label}: ${text.trim().slice(0, 600)}`);
		}
	}
};

// The day the binary should see, worked out here with Node's own Intl.
const localDay = new Intl.DateTimeFormat("en-CA", {
	timeZone: ZONE,
	year: "numeric",
	month: "2-digit",
	day: "2-digit",
});

/** Runs a command, with the local day just before and just after, since a run can cross midnight. */
const runAroundDay = (args: ReadonlyArray<string>) => {
	const before = localDay.format(new Date());
	const result = run(args);
	return { result, days: [before, localDay.format(new Date())] };
};

// --- The CLI ------------------------------------------------------------------------------------

const version = run(["--version"]);
check(
	"--version prints a version",
	version.status === 0 && /\d+\.\d+\.\d+/.test(version.stdout),
	version,
);

const help = run(["--help"]);
check("--help lists the commands", help.status === 0 && help.stdout.includes("image"), help);

// review serve carries Node's HTTP server, which only this compiled binary proves bundles.
const serveHelp = run(["review", "serve", "--help"]);
check(
	"review serve --help describes the review page",
	serveHelp.status === 0 && serveHelp.stdout.includes("review page"),
	serveHelp,
);
const enrol = run(["review", "passkey", "add"]);
check(
	"review passkey add refuses without a person at the terminal (exit 3)",
	enrol.status === 3,
	enrol,
);

const schema = run(["schema", "show", "--name", "config", "--json"]);
check(
	"schema show prints config.json's schema",
	schema.status === 0 && JSON.stringify(jsonOf(schema)).includes("monthlyUsd"),
	schema,
);

const models = run(["models", "list", "--json"]);
check(
	"models list names each job's models with their prices",
	models.status === 0 &&
		JSON.stringify(field(jsonOf(models), ["result", "models"])).includes("usdPerUnit"),
	models,
);

const config = run(["config", "show", "--json"]);
check(
	`config show follows TZ (${ZONE})`,
	config.status === 0 && field(jsonOf(config), ["result", "timeZone"]) === ZONE,
	config,
);

// On a machine with every key and tool doctor passes; anywhere else it fails the documented way.
const doctor = run(["config", "check", "--json"]);
const doctorCode = field(jsonOf(doctor), ["error", "code"]);
check(
	"doctor passes, or fails with missing-key or missing-tool",
	(doctor.status === 0 && field(jsonOf(doctor), ["ok"]) === true) ||
		(doctor.status === 1 && (doctorCode === "missing-key" || doctorCode === "missing-tool")),
	doctor,
);

// On Windows a key missing from the environment is read from Credential Manager, through a
// PowerShell that calls CredReadW. A fake key is saved, read, then removed, whatever happens.
if (process.platform === "win32") {
	const cmdkey = join(process.env["SystemRoot"] ?? "C:\\Windows", "System32", "cmdkey.exe");
	const saved = spawnSync(cmdkey, ["/generic:fal-key", "/user:shorts-studio", "/pass:fake-key"], {
		encoding: "utf8",
	});
	try {
		// config show lists every row, even while another key is missing.
		const keyed = run(["config", "show", "--json"]);
		const falRow = (
			(field(jsonOf(keyed), ["result", "checks"]) ?? []) as Array<{ name?: string }>
		).find((row) => row.name === "FAL_KEY");
		check(
			`doctor reads FAL_KEY from Credential Manager (${JSON.stringify(falRow)})`,
			saved.status === 0 && field(falRow, ["status"]) === "ok",
			keyed,
		);
	} finally {
		spawnSync(cmdkey, ["/delete:fal-key"]);
	}
}

// The review page checks passkey signatures with WebCrypto: doctor verifies a known one here.
// config show lists every row, even while a key is missing, as on CI.
const shown = run(["config", "show", "--json"]);
const passkeyRow = (
	(field(jsonOf(shown), ["result", "checks"]) ?? []) as Array<{ name?: string }>
).find((row) => row.name === "passkeys");
check(
	`doctor verifies a passkey signature inside the binary (${JSON.stringify(passkeyRow)})`,
	field(passkeyRow, ["status"]) === "ok",
	shown,
);

// The macOS binary carries its own program that asks for Touch ID. doctor starts it in its check
// mode, which shows nothing: a runner with no login password still proves that it runs.
if (process.platform === "darwin") {
	const asked = run(["config", "show", "--json"], { SHORTS_NO_OWNER_PROMPT: "" });
	const row = ((field(jsonOf(asked), ["result", "checks"]) ?? []) as Array<{ name?: string }>).find(
		(each) => each.name === "Touch ID",
	);
	const text = JSON.stringify(row) ?? "";
	const fromSource = binary === resolve(import.meta.dirname, "../bin/shorts-studio");
	check(
		`doctor starts the program that asks for Touch ID (${text})`,
		text.includes(`asks as ${fromSource ? "osascript" : "shorts-studio"}`) &&
			!text.includes("doesn't run"),
		asked,
	);
}

// Bun can't load Takumi's native file the way Node does, so the binary embeds it
// (scripts/build-binary.ts). Drawing text through it, with no ffmpeg needed, proves it loads.
const takumiShow = run(["config", "show", "--json"], { SHORTS_RENDER_TEXT: "takumi" });
check(
	"Takumi loads and draws text inside the binary",
	takumiShow.stdout.includes('"name":"takumi","status":"ok"'),
	takumiShow,
);

// The shipped fonts are embedded too: listed from the binary, and drawn with by Takumi.
const fonts = run(["font", "list", "--json"]);
check(
	"font list shows the fonts the binary ships",
	fonts.status === 0 &&
		fonts.stdout.includes('"family":"Inter"') &&
		fonts.stdout.includes('"family":"Noto Color Emoji"'),
	fonts,
);
const layout = run(["layout", "check", "--name", "cover-hook", "--json"]);
check("layout check draws a cover with the shipped fonts", layout.status === 0, layout);

const created = runAroundDay(["post", "create", "--post", "smoke", "--json"]);
const slug = field(jsonOf(created.result), ["result", "slug"]);
check(
	`post create dates the post by TZ (${created.days[0]})`,
	created.days.some((day) => slug === `${day}-smoke`),
	created.result,
);

const budget = runAroundDay(["budget", "show", "--json"]);
const budgetDay = String(field(jsonOf(budget.result), ["result", "day"]));
check(
	"budget show reports today and this month in TZ, with nothing spent",
	budget.result.status === 0 &&
		budget.days.includes(budgetDay) &&
		field(jsonOf(budget.result), ["result", "month"]) === budgetDay.slice(0, 7) &&
		field(jsonOf(budget.result), ["result", "todayUsd"]) === 0,
	budget.result,
);

const images = run(["image", "generate", "--post", String(slug), "--json"]);
check(
	"image generate spends nothing before approval and exits 3",
	images.status === 3 && !existsSync(join(data, "ledger.jsonl")),
	images,
);

const usage = run(["post", "list", "--no-such-flag"]);
check("an unknown flag is a usage error, exit 2", usage.status === 2, usage);

// --- The MCP server over stdio, and Ctrl-C --------------------------------------------------------

/** Waits for `child` to print a JSON-RPC reply with this id, or gives up after `ms`. */
const reply = (child: ChildProcess, id: number, ms: number) =>
	new Promise<Record<string, unknown> | undefined>((done) => {
		let buffered = "";
		const finish = (message: Record<string, unknown> | undefined) => {
			clearTimeout(timer);
			child.stdout?.off("data", onData);
			done(message);
		};
		const onData = (chunk: Buffer) => {
			buffered += chunk.toString("utf8");
			const lines = buffered.split("\n");
			// The last piece may be a line still arriving; keep it for the next chunk.
			buffered = lines.pop() ?? "";
			for (const line of lines) {
				try {
					const message = JSON.parse(line) as Record<string, unknown>;
					if (message["id"] === id) return finish(message);
				} catch {
					// Something else on stdout, not a JSON-RPC message.
				}
			}
		};
		const timer = setTimeout(() => finish(undefined), ms);
		child.stdout?.on("data", onData);
	});

const exitOf = (child: ChildProcess, ms: number) =>
	new Promise<number | string | undefined>((done) => {
		const timer = setTimeout(() => done(undefined), ms);
		child.on("exit", (code, signal) => {
			clearTimeout(timer);
			done(code ?? signal ?? undefined);
		});
	});

// --- The review page -----------------------------------------------------------------------------

/**
 * Serves the review page from the binary and fetches it: the HTML that loads it, and the script and
 * stylesheet the binary carries, which must be the bundle committed beside the CLI. Answers what
 * went wrong, or undefined when all of it was served.
 */
const servedPage = async (): Promise<string | undefined> => {
	const page = spawn(binary, ["review", "serve", "--day", "today", "--json"], {
		env,
		stdio: ["ignore", "pipe", "pipe"],
	});
	try {
		let stdout = "";
		page.stdout?.setEncoding("utf8").on("data", (chunk: string) => {
			stdout += chunk;
		});
		// `review serve --json` prints one line with the page's address once it listens, then stays up.
		const started = Date.now();
		while (!stdout.includes("\n") && Date.now() - started < 30_000) {
			await new Promise((done) => setTimeout(done, 100));
		}
		const address = field(JSON.parse(stdout.split("\n")[0] || "{}"), ["result", "address"]);
		if (typeof address !== "string") return `no address in ${JSON.stringify(stdout.slice(0, 200))}`;

		const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");
		const html = await (await fetch(address, { signal: AbortSignal.timeout(10_000) })).text();
		const js = await (
			await fetch(`${address}page.js`, { signal: AbortSignal.timeout(10_000) })
		).text();
		const css = await (
			await fetch(`${address}page.css`, { signal: AbortSignal.timeout(10_000) })
		).text();

		if (!html.includes('src="page.js"')) return "the HTML doesn't load page.js";
		if (sha256(js) !== PAGE_HASHES.js) return "page.js isn't the committed bundle";
		if (sha256(css) !== PAGE_HASHES.css) return "page.css isn't the committed bundle";
		return undefined;
	} catch (error) {
		return String(error);
	} finally {
		page.kill();
		if ((await exitOf(page, 10_000)) === undefined) page.kill("SIGKILL");
	}
};
const pageProblem = await servedPage();
check(
	`review serve serves the page's committed script and stylesheet${pageProblem === undefined ? "" : ` (${pageProblem})`}`,
	pageProblem === undefined,
);

const server = spawn(binary, ["mcp", "serve"], { env, stdio: ["pipe", "pipe", "pipe"] });
const send = (message: object) => server.stdin.write(`${JSON.stringify(message)}\n`);
const initialized = reply(server, 1, 20_000);
send({
	jsonrpc: "2.0",
	id: 1,
	method: "initialize",
	params: {
		protocolVersion: "2025-06-18",
		// The Skills extension, so the server's skills can be listed below.
		capabilities: { extensions: { "io.modelcontextprotocol/skills": {} } },
		clientInfo: { name: "smoke-test", version: "1" },
	},
});
const hello = await initialized;
check(
	"mcp serve answers initialize over stdio",
	field(hello, ["result", "serverInfo"]) !== undefined,
);

const listed = reply(server, 2, 20_000);
send({ jsonrpc: "2.0", method: "notifications/initialized" });
send({ jsonrpc: "2.0", id: 2, method: "tools/list" });
const tools = (field(await listed, ["result", "tools"]) ?? []) as Array<{ name: string }>;
const names = tools.map((tool) => tool.name);
check(
	"mcp serve lists the tools, without the user's own decisions",
	names.includes("image_generate") && !names.includes("script_approve"),
);

// The skills are text compiled into the binary (apps/mcp/src/skills.generated.ts): a binary
// that lost them would list none.
const skillsListed = reply(server, 3, 20_000);
send({ jsonrpc: "2.0", id: 3, method: "skills/list" });
const skills = (field(await skillsListed, ["result", "skills"]) ?? []) as Array<{ uri: string }>;
check(
	"mcp serve lists the make-shorts and story-direction skills",
	["make-shorts", "story-direction"].every((name) =>
		skills.some((skill) => skill.uri === `skill://shorts-studio/${name}/SKILL.md`),
	),
);
const skillRead = reply(server, 4, 20_000);
send({
	jsonrpc: "2.0",
	id: 4,
	method: "resources/read",
	params: { uri: "skill://shorts-studio/make-shorts/SKILL.md" },
});
const skillContents = (field(await skillRead, ["result", "contents"]) ?? []) as Array<{
	text?: string;
}>;
check(
	"mcp serve reads make-shorts' SKILL.md as a resource",
	skillContents[0]?.text?.includes("# Make shorts") === true,
);

// Windows has no SIGINT to send; there the server is only stopped.
if (process.platform === "win32") {
	server.kill();
	await exitOf(server, 10_000);
} else {
	const exited = exitOf(server, 10_000);
	server.kill("SIGINT");
	const code = await exited;
	check(`Ctrl-C stops mcp serve with exit 130 (got ${code})`, code === 130);
}

// --- A real draft render: captions through libass and Takumi, a render over the draft, Ctrl-C ---

/** The darkest and brightest luma of the frame at 0.5 s, where the hook shows over a flat card. */
const lumaRange = (video: string): number => {
	const probe = spawnSync(
		"ffmpeg",
		["-hide_banner", "-ss", "0.5", "-i", video, "-frames:v", "1"].concat([
			"-vf",
			"signalstats,metadata=print",
			"-f",
			"null",
			"-",
		]),
		{ env, encoding: "utf8" },
	);
	const of = (name: string) =>
		Number(new RegExp(`lavfi\\.signalstats\\.${name}=(\\d+)`).exec(probe.stderr)?.[1]);
	return of("YMAX") - of("YMIN");
};

/** The files under `dir`, relative to it, folders included. */
const filesUnder = (dir: string): Array<string> =>
	existsSync(dir) ? readdirSync(dir, { recursive: true, encoding: "utf8" }) : [];

/** What a stopped render must not leave: temporary files, its output in progress, and locks. */
const LEFTOVER = /\.tmp\b|\.rendering\.|\.lock$/;

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** Waits until `file` exists and has bytes in it, so ffmpeg is in the middle of writing it. */
const waitForBytes = async (file: string, ms: number): Promise<boolean> => {
	const until = Date.now() + ms;
	while (Date.now() < until) {
		if (existsSync(file) && statSync(file).size > 0) return true;
		await sleep(100);
	}
	return false;
};

/** Windows PowerShell by its full path, as shorts-studio starts it: a runner's PATH may lack it. */
const powershell = join(
	process.env["SystemRoot"] ?? "C:\\Windows",
	"System32",
	"WindowsPowerShell",
	"v1.0",
	"powershell.exe",
);
const POWERSHELL = ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File"];
const helper = (name: string) => fileURLToPath(new URL(name, import.meta.url));

/**
 * Starts `args` and presses Ctrl-C once `waitFor` has bytes, the way a person at the terminal
 * does: every process the command started gets it, ffmpeg included. Returns the exit code.
 */
const ctrlC = async (args: ReadonlyArray<string>, waitFor: string): Promise<string> => {
	if (process.platform === "win32") {
		// Windows has no signals: smoke-ctrl-c.ps1 starts it on a console of its own and sends that
		// console the CTRL_C_EVENT a key press would.
		const pressed = spawnSync(
			powershell,
			[...POWERSHELL, helper("smoke-ctrl-c.ps1"), "-Exe", binary, "-WaitFor", waitFor],
			{ env: { ...env, SMOKE_ARGS: JSON.stringify(args) }, encoding: "utf8", timeout: 300_000 },
		);
		return `${pressed.stdout.trim()}${pressed.status === 0 ? "" : ` (helper exit ${pressed.status}: ${pressed.stderr.trim().slice(0, 400)})`}`;
	}
	// Its own process group, so the signal reaches it and its ffmpeg, as a terminal's does, and
	// not this script.
	const child = spawn(binary, [...args], {
		env,
		detached: true,
		stdio: ["ignore", "ignore", "pipe"],
	});
	let stderr = "";
	child.stderr?.setEncoding("utf8").on("data", (chunk: string) => {
		stderr += chunk;
	});
	const exited = exitOf(child, 180_000);
	if (!(await waitForBytes(waitFor, 120_000))) {
		process.kill(-(child.pid ?? 0), "SIGKILL");
		return `never started writing ${waitFor}`;
	}
	process.kill(-(child.pid ?? 0), "SIGINT");
	const code = String(await exited);
	return code === "130" ? code : `${code}: ${stderr.trim().slice(-600)}`;
};

/**
 * Holds `file` open the way a video player does on Windows: others may read it, but not replace
 * or delete it. Returns a function that lets go of it.
 */
const holdOpen = async (file: string): Promise<() => Promise<void>> => {
	const holder = spawn(powershell, [...POWERSHELL, helper("smoke-hold-file.ps1"), "-Path", file], {
		env,
		stdio: ["pipe", "pipe", "inherit"],
	});
	// It prints a line once the file is open.
	await new Promise((done) => {
		holder.stdout?.once("data", done);
		setTimeout(done, 20_000);
	});
	return async () => {
		holder.stdin?.end("\n");
		await exitOf(holder, 10_000);
	};
};

async function renderChecks(): Promise<void> {
	const media = join(root, "media");
	mkdirSync(media, { recursive: true });
	const make = (args: ReadonlyArray<string>) =>
		spawnSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...args], { env });
	/** A 9:16 card drawn by an ffmpeg source, such as `testsrc2=`, whose options follow its name. */
	const cardOf = (source: string, name: string): string => {
		const file = join(media, `${name}.png`);
		make(["-f", "lavfi", "-i", `${source}size=1080x1920`, "-frames:v", "1", file]);
		return file;
	};
	// Flat, so the frames' only bright and dark pixels are the text the checks look for.
	const plainCard = cardOf("color=c=gray:", "plain");
	// Detailed, so ffmpeg writes bytes as soon as it starts and Ctrl-C comes early in the render.
	const busyCard = cardOf("testsrc2=", "busy");

	/** Cuts a tone of `seconds` into the post's beats, each with `card` as its image. */
	const fill = (slug: string, seconds: number, card: string) => {
		const music = join(media, `tone-${seconds}.wav`);
		make(["-f", "lavfi", "-i", `sine=frequency=440:duration=${seconds}`, music]);
		const source = ["--file", music, "--origin", "mine", "--kind", "music"];
		run(["source", "import", "--post", slug, ...source]);
		const planned = run(["beat", "plan", "--post", slug, "--force", "--json"]);
		const beats = (field(jsonOf(planned), ["result", "beats"]) ?? []) as Array<{ index: number }>;
		const imported = beats.map((beat) =>
			run(["image", "import", "--post", slug, "--beat", String(beat.index), "--file", card]),
		);
		check(
			`a post is made ready to render: ${beats.length} beats of ${seconds} s with imported cards`,
			beats.length > 0 && imported.every((result) => result.status === 0),
			planned,
		);
	};

	const post = String(
		field(jsonOf(run(["post", "create", "--post", "render", "--json"])), ["result", "slug"]),
	);
	const dir = join(root, "posts", "mine", post);
	const draft = join(dir, "draft.mp4");
	const drafted = (path: ReadonlyArray<string>) => {
		try {
			return field(JSON.parse(readFileSync(join(dir, "post.json"), "utf8")), ["draft", ...path]);
		} catch {
			return undefined;
		}
	};
	const draftHash = () => drafted(["hash"]);
	// A few seconds are enough to see the text: encoding is what takes this script's time.
	fill(post, 4, plainCard);
	run([
		"script",
		"set",
		"--post",
		post,
		"--text",
		"A tone over a grey card.",
		"--hook",
		"Drawn from a folder with é",
	]);

	const RENDER_MS = 240_000;
	const first = run(["draft", "render", "--post", post, "--json"], {}, RENDER_MS);
	const firstHash = draftHash();
	check(
		"draft render draws the hook with libass from a folder with a space and é",
		first.status === 0 && existsSync(draft) && lumaRange(draft) >= 100,
		first,
	);

	// The same inputs give the same bytes, so the hook changes to prove the draft was replaced.
	run([
		"script",
		"set",
		"--post",
		post,
		"--text",
		"A tone over a grey card.",
		"--hook",
		"Drawn again over the first",
	]);
	const again = run(["draft", "render", "--post", post, "--force", "--json"], {}, RENDER_MS);
	check(
		"draft render replaces an existing draft.mp4",
		again.status === 0 && firstHash !== undefined && draftHash() !== firstHash,
		again,
	);

	// A Hebrew phrase, so the binary also puts mixed-direction text in order.
	const mixedHook = ["--hook", "Say שלום עולם again"];
	run(["script", "set", "--post", post, "--text", "A tone over a grey card.", ...mixedHook]);
	const takumi = run(
		["draft", "render", "--post", post, "--force", "--json"],
		{ SHORTS_RENDER_TEXT: "takumi" },
		RENDER_MS,
	);
	check(
		"draft render draws a hook that mixes directions with Takumi",
		takumi.status === 0 && lumaRange(draft) >= 100 && drafted(["look", "text"]) === "takumi",
		takumi,
	);

	if (process.platform === "win32") {
		const letGo = await holdOpen(draft);
		const held = run(["draft", "render", "--post", post, "--force", "--json"], {}, RENDER_MS);
		await letGo();
		check(
			"draft render over a draft.mp4 a player holds open asks to close that program",
			held.status === 1 && held.stdout.includes("Close the program that has"),
			held,
		);
	}

	// Long enough that the render is still running when Ctrl-C comes, even on a fast machine.
	fill(post, 15, busyCard);
	for (const attempt of [1, 2, 3]) {
		const code = await ctrlC(
			["draft", "render", "--post", post, "--force", "--json"],
			join(dir, "draft.rendering.mp4"),
		);
		// An ffmpeg that outlived the command would write its file again after the cleanup.
		await sleep(2_000);
		const left = [
			...filesUnder(dir).filter((name) => LEFTOVER.test(name)),
			...filesUnder(join(cache, "slots")).map((name) => `slots/${name}`),
			// Bun unpacks the binary's native files (Takumi's) here once and reuses them: not a leftover.
			...filesUnder(temp)
				.filter((name) => !name.startsWith(".bun-"))
				.map((name) => `tmp/${name}`),
		];
		check(`Ctrl-C mid-render exits 130 (try ${attempt}: ${code})`, code === "130");
		check(
			`Ctrl-C mid-render leaves no temporary file or lock (try ${attempt}: ${left.join(", ") || "none"})`,
			left.length === 0,
		);
	}
	// The same post, short again: this one runs to its end.
	fill(post, 4, plainCard);
	const after = run(["draft", "render", "--post", post, "--force", "--json"], {}, RENDER_MS);
	check(
		"draft render runs at once after Ctrl-C, with nothing left busy",
		after.status === 0,
		after,
	);
}

// --- Child processes: ffmpeg ----------------------------------------------------------------------

const ffmpeg = spawnSync("ffmpeg", ["-version"], { env });
if (ffmpeg.status !== 0) {
	console.log("- ffmpeg isn't installed: skipped source import and transcription");
} else {
	const tone = join(root, "tone.wav");
	spawnSync(
		"ffmpeg",
		["-loglevel", "error", "-f", "lavfi", "-i", "sine=frequency=440:duration=2", tone],
		{
			env,
		},
	);
	const imported = run([
		"source",
		"import",
		"--post",
		String(slug),
		"--file",
		tone,
		"--origin",
		"mine",
		"--kind",
		"speech",
		"--json",
	]);
	const seconds = Number(field(jsonOf(imported), ["result", "durationSec"]));
	check(
		`source import converts the audio with ffmpeg (${seconds.toFixed(1)} s)`,
		imported.status === 0 && Math.abs(seconds - 2) < 0.2,
		imported,
	);

	// ffmpeg can't read a font inside the binary: libass must find the copies in the cache.
	const assShow = run(["config", "show", "--json"]);
	const assRow = (
		(field(jsonOf(assShow), ["result", "checks"]) ?? []) as Array<{ name?: string }>
	).find((row) => row.name === "ass fonts");
	check(
		`libass draws captions from the shipped Inter, not a system font (${JSON.stringify(assRow)})`,
		field(assRow, ["status"]) === "ok",
	);

	const estimate = run(["audio", "transcribe", "--post", String(slug), "--dry-run", "--json"]);
	check(
		"audio transcribe --dry-run estimates a price and sends nothing",
		estimate.status === 0 &&
			Number(field(jsonOf(estimate), ["result", "estimateUsd"])) > 0 &&
			!existsSync(join(data, "ledger.jsonl")),
		estimate,
	);

	await renderChecks();
}

// --- The update check ----------------------------------------------------------------------------

// The installed binary starts a detached copy of itself to ask GitHub, and never waits for it.
// Only the compiled binary checks, so a script such as bin/shorts-studio (`#!`) skips this.
if (readFileSync(binary).subarray(0, 2).toString() === "#!") {
	console.log("- not the compiled binary: skipped the update check");
} else {
	const updateFile = join(cache, "update-check.json");
	const cached = (): { checkedAt?: number; latest?: string } => {
		try {
			return JSON.parse(readFileSync(updateFile, "utf8"));
		} catch {
			return {};
		}
	};
	// A check at the epoch makes the cached answer stale, so the run starts the detached check.
	mkdirSync(cache, { recursive: true });
	writeFileSync(updateFile, JSON.stringify({ checkedAt: 0 }));
	// CI turns the check off, and this script may run in CI.
	const { CI: _ci, ...withoutCi } = env;
	const started = Date.now();
	const staleRun = spawnSync(binary, ["--version"], {
		env: { ...withoutCi, SHORTS_NO_UPDATE_CHECK: "" },
		encoding: "utf8",
		timeout: 60_000,
	});
	const tookMs = Date.now() - started;
	// The run, or the detached copy if it finished first, has dated the check since it started.
	check(
		`a stale update check doesn't hold up the run (${tookMs} ms)`,
		staleRun.status === 0 && (cached().checkedAt ?? 0) >= started,
		{ status: staleRun.status, stdout: staleRun.stdout, stderr: staleRun.stderr },
	);
	// Only the detached copy writes `latest`, and only from GitHub's answer: this proves the
	// compiled runtime follows the redirect as the tests on Node do. It needs the network.
	const deadline = Date.now() + 20_000;
	while (cached().latest === undefined && Date.now() < deadline) {
		await new Promise((done) => setTimeout(done, 200));
	}
	const latest = cached().latest;
	check(
		`the detached update check reads the latest release from GitHub (${latest ?? "none"}; needs the network)`,
		latest !== undefined && /^\d+\.\d+\.\d+-\d+$/.test(latest),
	);

	// With checks on, mcp serve runs its hourly re-check; it must still stop when its client
	// closes stdin, as it does with them off.
	const checkingServer = spawn(binary, ["mcp", "serve"], {
		env: { ...withoutCi, SHORTS_NO_UPDATE_CHECK: "" },
		stdio: ["pipe", "ignore", "ignore"],
	});
	const stopped = exitOf(checkingServer, 15_000);
	checkingServer.stdin.end();
	const code = await stopped;
	if (code === undefined) checkingServer.kill();
	check(
		`mcp serve with update checks on stops when stdin closes (got ${code})`,
		code !== undefined,
	);
}

rmSync(scratch, { recursive: true, force: true });
if (failures.length > 0) {
	console.log(`\n${failures.length} check${failures.length === 1 ? "" : "s"} failed.`);
	process.exit(1);
}
console.log("\nThe binary works.");
