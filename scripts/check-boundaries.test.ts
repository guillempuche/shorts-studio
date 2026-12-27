import { describe, expect, it } from "vitest";
import { boundaryProblems, type ContextsFile, contextOf } from "./check-boundaries.ts";
import { trackedRepos } from "./test/git.ts";

const makeTracked = trackedRepos();

/** Two packages: `low` (kernel) and `high` (story), where story may depend on kernel. */
const WORKSPACE = {
	"packages/low/package.json": JSON.stringify({ name: "@shorts-studio/low" }),
	"packages/high/package.json": JSON.stringify({ name: "@shorts-studio/high" }),
	"packages/low/src/errors.ts": "export const fail = 1;\n",
	"packages/high/src/beats.ts":
		'import { fail } from "@shorts-studio/low/errors";\nexport const beats = fail;\n',
};

const CONTEXTS: ContextsFile = {
	dependsOn: { kernel: [], story: ["kernel"] },
	files: { "packages/low/src/": "kernel", "packages/high/src/": "story" },
	known: [],
};

describe("boundaryProblems", () => {
	it("should find nothing when every import keeps to what its context may depend on", () => {
		// GIVEN story importing kernel, which it may
		const root = makeTracked(WORKSPACE);

		// WHEN the boundaries are checked
		// THEN nothing is wrong
		expect(boundaryProblems(root, CONTEXTS)).toEqual([]);
	});

	it("should name both contexts, the file and its import when a context reaches upward", () => {
		// GIVEN kernel importing story through a relative path
		const root = makeTracked({
			...WORKSPACE,
			"packages/low/src/steps.ts":
				'import { beats } from "../../high/src/beats.ts";\nexport const s = beats;\n',
		});

		// WHEN the boundaries are checked
		// THEN the crossing is reported with where it happens
		expect(boundaryProblems(root, CONTEXTS)).toEqual([
			"kernel -> story: packages/low/src/steps.ts imports ../../high/src/beats.ts, but kernel may not depend on story.",
		]);
	});

	it("should allow what a context reaches through the contexts it depends on", () => {
		// GIVEN render depending on story, which depends on kernel, and render importing kernel
		const root = makeTracked({
			...WORKSPACE,
			"packages/top/package.json": JSON.stringify({ name: "@shorts-studio/top" }),
			"packages/top/src/draft.ts":
				'import { fail } from "@shorts-studio/low/errors";\nexport const d = fail;\n',
		});
		const contexts: ContextsFile = {
			...CONTEXTS,
			dependsOn: { ...CONTEXTS.dependsOn, render: ["story"] },
			files: { ...CONTEXTS.files, "packages/top/src/": "render" },
		};

		// WHEN the boundaries are checked
		// THEN nothing is wrong
		expect(boundaryProblems(root, contexts)).toEqual([]);
	});

	it("should pass a crossing listed as known, and fail a known one that no longer happens", () => {
		// GIVEN kernel importing story, listed as known, and a second known crossing that isn't there
		const root = makeTracked({
			...WORKSPACE,
			"packages/low/src/steps.ts": 'export { beats } from "@shorts-studio/high/beats";\n',
		});
		const contexts = { ...CONTEXTS, known: ["kernel -> story", "story -> kernel"] };

		// WHEN the boundaries are checked
		// THEN only the stale entry is reported
		expect(boundaryProblems(root, contexts)).toEqual([
			"story -> kernel no longer happens: remove it from contexts.json's known list.",
		]);
	});

	it("should name a source file that belongs to no context", () => {
		// GIVEN a package whose sources contexts.json doesn't map
		const root = makeTracked({
			...WORKSPACE,
			"packages/new/package.json": JSON.stringify({ name: "@shorts-studio/new" }),
			"packages/new/src/thing.ts": "export const thing = 1;\n",
		});

		// WHEN the boundaries are checked
		// THEN the file is named, with what to do
		expect(boundaryProblems(root, CONTEXTS)).toEqual([
			"packages/new/src/thing.ts belongs to no context: add it, or its folder, to contexts.json.",
		]);
	});

	it("should leave tests and test helpers out", () => {
		// GIVEN a kernel test and a kernel test helper that import story
		const root = makeTracked({
			...WORKSPACE,
			"packages/low/src/errors.test.ts": 'import { beats } from "@shorts-studio/high/beats";\n',
			"packages/low/src/test/fakes.ts": 'import { beats } from "@shorts-studio/high/beats";\n',
		});

		// WHEN the boundaries are checked
		// THEN neither counts as a crossing
		expect(boundaryProblems(root, CONTEXTS)).toEqual([]);
	});

	it("should report a cycle in dependsOn and a context that doesn't exist", () => {
		// GIVEN kernel and story depending on each other, and story on a misspelt context
		const root = makeTracked(WORKSPACE);
		const contexts = { ...CONTEXTS, dependsOn: { kernel: ["story"], story: ["kernel", "kernal"] } };

		// WHEN the boundaries are checked
		const problems = boundaryProblems(root, contexts);

		// THEN both mistakes are named
		expect(problems).toContain('story depends on "kernal", which isn\'t a context.');
		expect(problems).toContain("kernel depends on itself through dependsOn: a cycle.");
	});
});

describe("boundaryProblems on context packages", () => {
	/** `kernel` and `story` as packages of their own, story importing kernel by its name. */
	const PACKAGES = {
		"packages/kernel/package.json": JSON.stringify({ name: "@shorts-studio/kernel" }),
		"packages/kernel/src/index.ts": 'export * from "./errors.ts";\n',
		"packages/kernel/src/errors.ts": "export const fail = 1;\n",
		"packages/story/package.json": JSON.stringify({
			name: "@shorts-studio/story",
			dependencies: { "@shorts-studio/kernel": "workspace:*" },
			devDependencies: { "@shorts-studio/tsconfig": "workspace:*" },
		}),
		"packages/story/src/beats.ts":
			'import { fail } from "@shorts-studio/kernel";\nexport const beats = fail;\n',
	};
	const PACKAGE_CONTEXTS: ContextsFile = {
		dependsOn: { kernel: [], story: ["kernel"] },
		files: { "packages/kernel/src/": "kernel", "packages/story/src/": "story" },
		known: [],
	};

	it("should find nothing when a package declares and imports only what its context may", () => {
		// GIVEN story's package declaring kernel's, and importing it by name
		const root = makeTracked(PACKAGES);

		// WHEN the boundaries are checked
		// THEN nothing is wrong
		expect(boundaryProblems(root, PACKAGE_CONTEXTS)).toEqual([]);
	});

	it("should name a package that declares a context's package above it", () => {
		// GIVEN kernel's package declaring story's
		const root = makeTracked({
			...PACKAGES,
			"packages/kernel/package.json": JSON.stringify({
				name: "@shorts-studio/kernel",
				dependencies: { "@shorts-studio/story": "workspace:*" },
			}),
		});

		// WHEN the boundaries are checked
		// THEN the declaration is named, though no file imports it yet
		expect(boundaryProblems(root, PACKAGE_CONTEXTS)).toEqual([
			"@shorts-studio/kernel depends on @shorts-studio/story, but kernel may not depend on story.",
		]);
	});

	it("should name a context's package that declares a package of no context", () => {
		// GIVEN kernel's package declaring a layer package, which holds every context
		const root = makeTracked({
			...PACKAGES,
			"packages/usecases/package.json": JSON.stringify({ name: "@shorts-studio/usecases" }),
			"packages/kernel/package.json": JSON.stringify({
				name: "@shorts-studio/kernel",
				devDependencies: { "@shorts-studio/usecases": "workspace:*" },
			}),
		});

		// WHEN the boundaries are checked
		// THEN it is named, so a test can't reach upward through it either
		expect(boundaryProblems(root, PACKAGE_CONTEXTS)).toEqual([
			"@shorts-studio/kernel depends on @shorts-studio/usecases, which is no context's package: kernel may depend only on its contexts' packages.",
		]);
	});

	it("should follow an import by a package's name to its index", () => {
		// GIVEN kernel's index re-exporting a story file
		const root = makeTracked({
			...PACKAGES,
			"packages/kernel/src/index.ts": 'export * from "../../story/src/beats.ts";\n',
			"packages/story/src/upward.ts":
				'import { fail } from "@shorts-studio/kernel";\nexport const u = fail;\n',
		});

		// WHEN the boundaries are checked
		// THEN the index's crossing is named
		expect(boundaryProblems(root, PACKAGE_CONTEXTS)).toEqual([
			"kernel -> story: packages/kernel/src/index.ts imports ../../story/src/beats.ts, but kernel may not depend on story.",
		]);
	});
});

describe("contextOf", () => {
	it("should take the longest entry, a file over its folder", () => {
		// GIVEN a folder mapped to one context and a file inside it mapped to another
		const files = { "packages/a/src/": "story", "packages/a/src/post.ts": "manifest" };

		// WHEN files are looked up
		// THEN the file's own entry wins, and the rest of the folder keeps the folder's
		expect(contextOf(files, "packages/a/src/post.ts")).toBe("manifest");
		expect(contextOf(files, "packages/a/src/beats.ts")).toBe("story");
		expect(contextOf(files, "packages/b/src/x.ts")).toBeUndefined();
	});
});
