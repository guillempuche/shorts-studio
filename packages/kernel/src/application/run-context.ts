// What every run has, whatever it does: its folders, its clock, its log, its keys, the terminal it
// runs in and the locks it holds. The kernel's plumbing takes this; the full Context
// (packages/manifest/src/application/context.ts) adds the settings files every context reads.

import { type DateTime, type Effect, type Redacted, Schema } from "effect";

export interface Paths {
	/** brand.json, config.json and the spend ledger. */
	readonly data: string;
	/** Post folders (`mine/`) and saved collections (`saved/`). */
	readonly posts: string;
	/**
	 * This machine's own files, such as the render and request slots. Never in the data folder,
	 * which may be synced between machines.
	 */
	readonly cache: string;
	/**
	 * Where the user's browser saves downloads: `image import` looks there for Midjourney's. Only
	 * read, never written.
	 */
	readonly downloads: string;
}

/** An optional setting with the description editors show (it's in the published JSON Schema). */
export const setting = <S extends Schema.Top>(schema: S, description: string) =>
	Schema.optionalKey(schema.annotate({ description }));

/** Where the programs shorts-studio runs are, for an ffmpeg that isn't on PATH. */
export const ToolPaths = Schema.Struct({
	ffmpeg: setting(
		Schema.String,
		"Absolute path of the ffmpeg to run, e.g. /opt/homebrew/opt/ffmpeg-full/bin/ffmpeg. The ffprobe and ffplay beside it are used too. Unset: the one on PATH.",
	),
	ffprobe: setting(
		Schema.String,
		"Absolute path of the ffprobe to run. Unset: the one beside tools.ffmpeg, else the one on PATH.",
	),
});

export type ToolPaths = typeof ToolPaths.Type;

/** An MCP server reads the settings and its environment once, when it starts. */
export const MCP_RESTART =
	"A running MCP server keeps the settings and environment it started with: restart it after the fix.";

/**
 * Where an API key is looked up: an environment variable, then the OS's key store under the
 * `keychain` name (a macOS Keychain service, a Windows Credential Manager generic target).
 */
export interface KeySpec {
	readonly env: string;
	readonly keychain: string;
}

/** The person's answer when asked to confirm a decision. */
export type Decision = "yes" | "no";

/** Why this computer can't ask its owner. */
export type NoOwnerPrompt =
	| "not-a-mac"
	| "over-ssh"
	| "switched-off"
	/** The account has no login password. */
	| "no-password"
	/** macOS says it can't ask here: no screen, or a sandbox around this program. */
	| "cannot-ask"
	/** The program that asks doesn't run, or prints something else than its own lines. */
	| "broken";

export type OwnerCheck =
	| { readonly available: true }
	| { readonly available: false; readonly reason: NoOwnerPrompt };

/** What came of asking the computer's owner. Only `yes` is one. */
export type OwnerAnswer =
	/** Touch ID, an Apple Watch or the password, in time. */
	| { readonly answer: "yes" }
	/** Cancelled, a wrong password, no answer in time, or anything unexpected. */
	| { readonly answer: "no" }
	/** Another request came while a prompt was open: both are refused. */
	| { readonly answer: "clash" }
	/** Too many prompts in a row without a yes. */
	| { readonly answer: "wait"; readonly seconds: number }
	| { readonly answer: "unavailable"; readonly reason: NoOwnerPrompt };

/**
 * The computer's own check that its owner is there, in a window no program can answer. Unlike
 * `confirmDecision` it never falls back to another question.
 */
export interface OwnerPrompt {
	/** The name macOS gives for who asks: the program's own. */
	readonly asksAs: "shorts-studio" | "osascript";
	readonly available: Effect.Effect<OwnerCheck>;
	/** This program runs in an SSH session: whoever reads its answers sits at another computer. */
	readonly overSsh: boolean;
	/** Asks, saying `words` (macOS: `"shorts-studio" is trying to <words>`). Interrupted, it closes. */
	readonly ask: (words: string) => Effect.Effect<OwnerAnswer>;
	/** The prompt open now for this person, whichever server asked. */
	readonly open: Effect.Effect<{ readonly id: string; readonly words: string } | undefined>;
	/** Closes that prompt as a clash; whether there was one. */
	readonly closeOpen: Effect.Effect<boolean>;
}

/** What every run carries for the kernel's plumbing: folders, clock, log, keys, terminal and locks. */
export interface RunContext {
	readonly paths: Paths;
	/** The variable that chose each folder (`SHORTS_DATA_DIR`), or undefined for its default. */
	readonly pathsFrom: { readonly [Folder in keyof Paths]: string | undefined };
	/**
	 * An API key, or undefined when it isn't set. Redacted, so printing it shows `<redacted>`.
	 * Never rejects: a lookup that fails (no keychain, a locked one) reads as unset.
	 */
	readonly secret: (key: KeySpec) => Promise<Redacted.Redacted<string> | undefined>;
	readonly now: () => Date;
	/**
	 * When process `pid` started, or undefined when that can't be told (Windows, no `ps`, no such
	 * process). A lock uses it to tell its holder from a later program given the same number.
	 * Never rejects.
	 */
	readonly processStartedAt: (pid: number) => Promise<Date | undefined>;
	/** The machine's time zone, which sets where a day and a month start for the caps. */
	readonly timeZone: DateTime.TimeZone;
	/** Memory this process may use: the container's limit when there is one, else the machine's. */
	readonly memoryBytes: number;
	/** CPU cores this process may use: the container's share when there is one, else the machine's. */
	readonly cores: number;
	/**
	 * This machine's id, kept in its cache folder: lock files record it, so a lock that came over
	 * with a synced folder is told apart from this machine's own. Unlike the host name, it doesn't
	 * change with the network. Made the first time a lock asks for it.
	 */
	readonly machineId: () => string;
	/**
	 * A person is at the terminal: stdin is one. An agent's shell and an MCP server have none,
	 * so the user's own decisions check it.
	 */
	readonly interactive: boolean;
	/**
	 * The variable that marks this shell as a coding agent's (`CLAUDECODE`, Codex's sandbox), or
	 * undefined. An agent with a pseudo-terminal passes `interactive`, so the user's decisions check
	 * this too.
	 */
	readonly agentShell: string | undefined;
	/**
	 * Asks the person to confirm one of their decisions, outside the shell that ran it where it can
	 * (a system dialog on a Mac at its screen), else in the terminal. `alone`: the question shows
	 * something of its own post, such as the notes it records, so a batch's one question can't
	 * stand in for it.
	 */
	readonly confirmDecision: (
		question: string,
		options?: { readonly alone?: boolean },
	) => Effect.Effect<Decision>;
	/** Asks the computer's owner, for a decision on the review page with no passkey enrolled. */
	readonly ownerPrompt: OwnerPrompt;
	/**
	 * Lock files this run already holds, so taking one again passes through: the page's apply
	 * holds a batch's posts while it runs their decisions, which lock them again.
	 */
	readonly heldLocks?: ReadonlySet<string>;
	/** Progress and diagnostics: always stderr, since stdout carries results and MCP messages. */
	readonly log: (line: string) => void;
}
