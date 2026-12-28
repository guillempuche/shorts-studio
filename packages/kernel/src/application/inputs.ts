// Reading API keys, and beat lists and language codes typed as text. Shared, so each failure
// reads the same in every command.

import { statSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { Effect, Predicate, type Redacted } from "effect";
import { fail, type ShortsError } from "../domain/errors.ts";
import { type KeySpec, MCP_RESTART, type RunContext } from "./run-context.ts";
import { userStep } from "./steps.ts";

/**
 * How to set a missing key, in the user's shell. A set SHELL wins, since Git Bash on Windows has
 * one; Windows without it is PowerShell. Commands are in backticks, so no full stop after one
 * reads as part of it. Both OS key stores are read on every call, so they need no restart.
 */
export const keyFix = (
	platform: NodeJS.Platform,
	shell: string | undefined,
	key: KeySpec,
): string => {
	if (platform === "win32" && !shell) {
		return `For this PowerShell session: \`$env:${key.env} = "…"\`; to keep it: \`[Environment]::SetEnvironmentVariable("${key.env}", "…", "User")\`, then open a new terminal. ${MCP_RESTART} Or save it in Windows Credential Manager, which is read on every call and needs no restart: \`cmdkey /generic:${key.keychain} /user:shorts-studio /pass\` (it asks for the key).`;
	}
	const set = /(^|[/\\])fish(\.exe)?$/.test(shell ?? "")
		? `\`set -gx ${key.env} …\``
		: `\`export ${key.env}=…\``;
	if (platform === "win32") {
		return `${set}. ${MCP_RESTART} Or save it in Windows Credential Manager, which is read on every call and needs no restart: \`cmdkey /generic:${key.keychain} /user:shorts-studio /pass\`.`;
	}
	if (platform === "darwin") {
		return `${set}, or: \`security add-generic-password -U -a "$USER" -s ${key.keychain} -w\`. ${MCP_RESTART} A key in the macOS Keychain is read on every call, so adding one there needs no restart.`;
	}
	return `${set}. ${MCP_RESTART}`;
};

/** An API key, or a `missing-key` failure that says where to set it, in the user's own shell. */
export const requireKey = (
	ctx: RunContext,
	key: KeySpec,
): Effect.Effect<Redacted.Redacted<string>, ShortsError> =>
	Effect.promise(() => ctx.secret(key)).pipe(
		Effect.filterOrFail(Predicate.isNotUndefined, () =>
			fail(
				"missing-key",
				`${key.env} isn't set.`,
				`Ask the user to set ${key.env}. ${keyFix(process.platform, process.env["SHELL"], key)}`,
				[userStep(undefined, `the user sets ${key.env}; only the user handles API keys`)],
			),
		),
	);

/** Whether `path` is a web address, as when an agent passes on a link the user pasted. */
export const isLink = (path: string): boolean => /^https?:\/\//i.test(path);

/**
 * `path` in full, with `~` as the home folder: a shell expands that before the CLI runs, and over
 * MCP nothing does.
 */
export const fullPath = (path: string): string =>
	path === "~" || /^~[/\\]/.test(path) ? join(homedir(), path.slice(1)) : resolve(path);

/**
 * The full path of a file to read, or a failure that names that full path: `not-found` when
 * nothing is there, `usage` when it's a folder, a link or something else. A relative path is read
 * from the folder shorts-studio runs in, which for MCP is where the server started.
 */
export const inputFile = (path: string, fix: string): Effect.Effect<string, ShortsError> =>
	Effect.suspend(() => {
		if (isLink(path)) {
			return Effect.fail(
				fail(
					"usage",
					`${path} is a link, and this takes a file.`,
					"Save it to this machine first, then give the file's path.",
				),
			);
		}
		const full = fullPath(path);
		const stat = statSync(full, { throwIfNoEntry: false });
		if (stat === undefined) return Effect.fail(fail("not-found", `No file at ${full}.`, fix));
		if (!stat.isFile()) {
			return Effect.fail(
				fail("usage", `${full} is ${stat.isDirectory() ? "a folder" : "not a file"}.`, fix),
			);
		}
		return Effect.succeed(full);
	});

/** One `<number>:<note>` part: a whole number, then a note that isn't empty. */
const NUMBERED_NOTE = /^(\d+)\s*:\s*(\S.*)$/s;

/**
 * `"3:too dark;5:wrong face"` → a note per beat or slide, in the order given. Only the shape is
 * checked here; whether each number names one is the command's to say.
 */
export const parseNumberedNotes = (
	value: string | undefined,
	noun: string,
	example: string,
): Effect.Effect<
	ReadonlyArray<{ readonly number: number; readonly note: string }>,
	ShortsError
> => {
	if (value === undefined) return Effect.succeed([]);
	const matches = value
		.split(";")
		.map((part) => part.trim())
		.filter(Boolean)
		.map((part) => NUMBERED_NOTE.exec(part));
	return matches.every((match) => match !== null)
		? Effect.succeed(
				matches.map(([, number, note]) => ({ number: Number(number), note: String(note) })),
			)
		: Effect.fail(fail("usage", `"${value}" isn't a list of ${noun} notes.`, `Use ${example}.`));
};

/** What a path parameter's description adds, so the caller knows where a relative one points. */
export const RELATIVE_PATH = "a relative path is read from the folder shorts-studio runs in";

/**
 * A language code to force on transcription, or undefined to detect it. Checked before the
 * audio goes to a paid provider, which would bill a request it can't use.
 */
export const checkLanguage = (
	language: string | undefined,
): Effect.Effect<string | undefined, ShortsError> =>
	language === undefined || /^[a-z]{2}$/.test(language)
		? Effect.succeed(language)
		: Effect.fail(
				fail(
					"usage",
					`"${language}" isn't a two-letter language code.`,
					"Use es, en, ca, fr…, or leave it out to detect the language.",
				),
			);

/** The parts of a beat list, `"0, 3"` → `["0", "3"]`, and those that aren't whole numbers from 0. */
const beatParts = (value: string) => {
	const parts = value.split(",").map((part) => part.trim());
	return { parts, bad: parts.filter((part) => !/^\d+$/.test(part)) };
};

const quoted = (parts: ReadonlyArray<string>) => parts.map((part) => `"${part}"`).join(", ");

/** `"0, 3,4"` → `[0, 3, 4]`; undefined → empty. Only whole numbers from 0: not `0x`, `1.5` or `-1`. */
export const parseBeatList = (
	value: string | undefined,
): Effect.Effect<ReadonlyArray<number>, ShortsError> => {
	if (value === undefined) return Effect.succeed([]);
	const { parts, bad } = beatParts(value);
	return bad.length === 0
		? Effect.succeed(parts.map(Number))
		: Effect.fail(
				fail(
					"usage",
					`${quoted(bad)} ${bad.length === 1 ? "isn't a beat number" : "aren't beat numbers"}.`,
					"Use beat indexes separated by commas, e.g. 0,3.",
				),
			);
};

/**
 * The beats of `slug` a list names, or a `usage` failure naming each value that isn't one of
 * `indexes` and the beats the post has. Checked before anything is reserved or sent: a beat
 * the plan doesn't have would otherwise be skipped, and the run would do nothing.
 */
export const beatsOfPost = (
	value: string,
	slug: string,
	indexes: ReadonlyArray<number>,
): Effect.Effect<ReadonlyArray<number>, ShortsError> => {
	// A post with no beats yet fails later, with the step that plans them.
	if (indexes.length === 0) return parseBeatList(value);
	const { parts } = beatParts(value);
	const bad = parts.filter((part) => !/^\d+$/.test(part) || !indexes.includes(Number(part)));
	if (bad.length === 0) return Effect.succeed(parts.map(Number));
	return Effect.fail(
		fail(
			"usage",
			`${quoted(bad)} ${bad.length === 1 ? "isn't a beat" : "aren't beats"} of ${slug}, which has beats ${Math.min(...indexes)}–${Math.max(...indexes)}.`,
			"Pass beat numbers the post has, separated by commas, e.g. 0,3.",
		),
	);
};
