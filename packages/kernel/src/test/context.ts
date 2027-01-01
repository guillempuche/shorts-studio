// A run's plumbing for tests: a temporary folder, and a RunContext in it with a fixed clock and
// keys only when a test names them. Only tests import this folder.

import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DateTime, Effect, Redacted } from "effect";
import { onTestFinished } from "vitest";
import type { OwnerPrompt, Paths, RunContext } from "../application/run-context.ts";

/** The time every test context reads: 2026-11-04, 09:00 UTC. */
export const NOW = new Date("2026-11-04T09:00:00Z");

/** A new empty folder, removed when the test finishes. */
export const tempDir = (): string => {
	// realpath: macOS hands out /var/… paths that are really /private/var/….
	const dir = realpathSync(mkdtempSync(join(tmpdir(), "shorts-studio-test-")));
	onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
	return dir;
};

/** A run's data, posts, cache and downloads folders inside `root`. */
export const foldersIn = (root: string): Paths => ({
	data: join(root, "data"),
	posts: join(root, "posts"),
	cache: join(root, "cache"),
	downloads: join(root, "downloads"),
});

/** A computer that can't ask its owner, as a test's always is unless it brings its own answer. */
export const noOwnerPrompt: OwnerPrompt = {
	asksAs: "osascript",
	available: Effect.succeed({ available: false, reason: "not-a-mac" }),
	overSsh: false,
	ask: () => Effect.succeed({ answer: "unavailable", reason: "not-a-mac" }),
	open: Effect.succeed(undefined),
	closeOpen: Effect.succeed(false),
};

/**
 * A RunContext in a temporary folder, or in `paths` when given. No API key is set unless
 * `secrets` names its variable.
 */
export const testRunContext = (
	overrides: Partial<RunContext> & { readonly secrets?: Readonly<Record<string, string>> } = {},
): RunContext => {
	const { secrets = {}, ...rest } = overrides;
	return {
		paths: rest.paths ?? foldersIn(tempDir()),
		pathsFrom: { data: undefined, posts: undefined, cache: undefined, downloads: undefined },
		secret: async (key) => {
			const value = secrets[key.env];
			return value === undefined ? undefined : Redacted.make(value);
		},
		now: () => NOW,
		// As on Windows: no process's start is known, so a lock is judged as before the probe.
		processStartedAt: async () => undefined,
		timeZone: DateTime.zoneMakeNamedUnsafe("UTC"),
		// 16 GB and 10 cores: two render slots by default, held by the cores.
		memoryBytes: 16 * 1024 ** 3,
		cores: 10,
		machineId: () => "test-machine",
		interactive: true,
		agentShell: undefined,
		confirmDecision: () => Effect.succeed("yes"),
		ownerPrompt: noOwnerPrompt,
		log: () => {},
		...rest,
	};
};
