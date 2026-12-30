// Fails when an import crosses from one bounded context into another that it may not depend on,
// or a context's own package declares a package its context may not depend on.
//   node scripts/check-boundaries.ts
//
// contexts.json says which context each source file belongs to and which contexts each may depend
// on (directly or through those). Crossings that exist today and are still to be undone are
// listed there as `known`, so the check passes on main and the list can only shrink: a new crossing
// fails, and so does a known one that no longer happens. Tests and test helpers are left out.

import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, posix } from "node:path";
import { isStringLiteralLikeNode } from "typescript/ast/is";
import { API } from "typescript/sync";

export interface ContextsFile {
	/** Each context, and the contexts it may import directly; what those may import, it may too. */
	readonly dependsOn: Readonly<Record<string, ReadonlyArray<string>>>;
	/** A file, or a folder ending in `/`, and its context. The longest match wins. */
	readonly files: Readonly<Record<string, string>>;
	/** Crossings still to undo, each `from -> to`. */
	readonly known: ReadonlyArray<string>;
}

/** One import from a file of one context into a file of another. */
export interface Crossing {
	readonly from: string;
	readonly to: string;
	readonly file: string;
	readonly imports: string;
}

const SOURCE = /\.tsx?$/;
const TEST = /\.test\.tsx?$|\/src\/test\//;
const ROOTS = ["packages", "apps"];

/** Source files under each package's and app's `src/`, which git tracks or would track. */
const sourceFiles = (root: string): Array<string> =>
	execFileSync(
		"git",
		["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", ...ROOTS],
		{ cwd: root, encoding: "utf8" },
	)
		.split("\0")
		.filter((path) => SOURCE.test(path) && path.split("/")[2] === "src" && !TEST.test(path))
		// A file deleted from the folder stays in git's list until the deletion is staged.
		.filter((path) => existsSync(join(root, path)));

/** The context `file` belongs to: the longest entry of `files` that is it or a folder holding it. */
export const contextOf = (files: ContextsFile["files"], file: string): string | undefined => {
	const match = Object.keys(files)
		.filter((entry) => (entry.endsWith("/") ? file.startsWith(entry) : file === entry))
		.sort((a, b) => b.length - a.length)[0];
	return match === undefined ? undefined : files[match];
};

/**
 * Every context each context may import, following `dependsOn` through. A context that reaches
 * itself is in a cycle.
 */
export const reachable = (
	dependsOn: ContextsFile["dependsOn"],
): ReadonlyMap<string, ReadonlySet<string>> =>
	new Map(
		Object.keys(dependsOn).map((context) => {
			const reached = new Set<string>();
			const toVisit = [...(dependsOn[context] ?? [])];
			for (let found = toVisit.pop(); found !== undefined; found = toVisit.pop()) {
				if (reached.has(found)) continue;
				reached.add(found);
				toVisit.push(...(dependsOn[found] ?? []));
			}
			return [context, reached] as const;
		}),
	);

/** The workspace's package names, each with its folder relative to `root`. */
const workspacePackages = (root: string): ReadonlyMap<string, string> => {
	const packages = new Map<string, string>();
	for (const parent of ROOTS) {
		if (!existsSync(join(root, parent))) continue;
		for (const name of readdirSync(join(root, parent))) {
			const manifest = join(root, parent, name, "package.json");
			if (!existsSync(manifest)) continue;
			const pkg = JSON.parse(readFileSync(manifest, "utf8")) as { name?: string };
			if (pkg.name !== undefined) packages.set(pkg.name, `${parent}/${name}`);
		}
	}
	return packages;
};

/**
 * The file an import names, relative to `root`, or undefined when it's outside the workspace's
 * sources (a library, Node itself). A context's package exports its `src/index.ts` by name and
 * its test helpers as `<name>/test`; the old layer packages export `./*` as `./src/*.ts`.
 */
const resolveImport = (
	file: string,
	specifier: string,
	packages: ReadonlyMap<string, string>,
): string | undefined => {
	// posix: paths here are the repository's, with `/` as git gives them, on Windows too.
	if (specifier.startsWith(".")) return posix.normalize(posix.join(posix.dirname(file), specifier));
	const [scope, name, ...rest] = specifier.split("/");
	const folder = packages.get(`${scope}/${name}`);
	if (folder === undefined) return undefined;
	if (rest.length === 0) return `${folder}/src/index.ts`;
	if (rest.join("/") === "test") return `${folder}/src/test/index.ts`;
	const path = `${folder}/src/${rest.join("/")}`;
	return SOURCE.test(path) ? path : `${path}.ts`;
};

/** Every import in `file`, static, dynamic or type-only, re-exports included. */
const importsIn = (typescript: API, root: string, file: string): Array<string> => {
	using parsed = typescript.createSourceFile(file, readFileSync(join(root, file), "utf8"));
	return parsed.sourceFile.imports
		.filter(isStringLiteralLikeNode)
		.map((specifier) => specifier.text);
};

/** Each import from one context into another, across the workspace's sources. */
export const crossingsIn = (
	root: string,
	contexts: ContextsFile,
): { readonly crossings: Array<Crossing>; readonly unmapped: Array<string> } => {
	const files = sourceFiles(root);
	const checkedFiles = new Set(files);
	const packages = workspacePackages(root);
	// TypeScript 7 parses in a process of its own, stopped when this returns.
	using typescript = new API();

	const unmapped: Array<string> = [];
	const crossings: Array<Crossing> = [];
	for (const file of files) {
		const from = contextOf(contexts.files, file);
		if (from === undefined) {
			unmapped.push(file);
			continue;
		}
		for (const specifier of importsIn(typescript, root, file)) {
			const target = resolveImport(file, specifier, packages);
			// Test helpers and files outside the sources aren't part of any context.
			if (target === undefined || !checkedFiles.has(target)) continue;
			const to = contextOf(contexts.files, target);
			if (to !== undefined && to !== from) {
				crossings.push({
					from,
					to,
					file,
					imports: posix.relative(posix.dirname(file), target) || target,
				});
			}
		}
	}
	return { crossings, unmapped };
};

/** The workspace packages each package declares, as dependencies or devDependencies. */
const declaredPackages = (root: string, folder: string): Array<string> => {
	const pkg = JSON.parse(readFileSync(join(root, folder, "package.json"), "utf8")) as {
		dependencies?: Record<string, string>;
		devDependencies?: Record<string, string>;
	};
	return Object.keys({ ...pkg.dependencies, ...pkg.devDependencies }).filter((name) =>
		name.startsWith("@shorts-studio/"),
	);
};

/**
 * A context's package (`@shorts-studio/<context>`) may declare only the packages of contexts it
 * may depend on, besides the shared tsconfig: pnpm then refuses any other import from it.
 */
const packageProblems = (
	root: string,
	contexts: ContextsFile,
	allowed: ReadonlyMap<string, ReadonlySet<string>>,
): Array<string> => {
	const contextOfPackage = (name: string) => {
		const context = name.replace("@shorts-studio/", "");
		return context in contexts.dependsOn ? context : undefined;
	};
	const problems: Array<string> = [];
	for (const [name, folder] of workspacePackages(root)) {
		const context = contextOfPackage(name);
		if (context === undefined) continue;
		for (const dependency of declaredPackages(root, folder)) {
			if (dependency === "@shorts-studio/tsconfig") continue;
			const target = contextOfPackage(dependency);
			if (target === undefined) {
				problems.push(
					`${name} depends on ${dependency}, which is no context's package: ${context} may depend only on its contexts' packages.`,
				);
			} else if (!(allowed.get(context)?.has(target) ?? false)) {
				problems.push(
					`${name} depends on ${dependency}, but ${context} may not depend on ${target}.`,
				);
			}
		}
	}
	return problems;
};

/** What's wrong with the workspace against `contexts`, one line each; none when it keeps to it. */
export const boundaryProblems = (root: string, contexts: ContextsFile): Array<string> => {
	const names = new Set(Object.keys(contexts.dependsOn));
	const problems: Array<string> = [];
	for (const [context, dependencies] of Object.entries(contexts.dependsOn)) {
		for (const target of dependencies) {
			if (!names.has(target))
				problems.push(`${context} depends on "${target}", which isn't a context.`);
		}
	}
	for (const [entry, context] of Object.entries(contexts.files)) {
		if (!names.has(context))
			problems.push(`${entry} is mapped to "${context}", which isn't a context.`);
	}
	const allowed = reachable(contexts.dependsOn);
	for (const [context, reached] of allowed) {
		if (reached.has(context))
			problems.push(`${context} depends on itself through dependsOn: a cycle.`);
	}

	problems.push(...packageProblems(root, contexts, allowed));

	const { crossings, unmapped } = crossingsIn(root, contexts);
	for (const file of unmapped) {
		problems.push(`${file} belongs to no context: add it, or its folder, to contexts.json.`);
	}

	const forbidden = crossings.filter((c) => !(allowed.get(c.from)?.has(c.to) ?? false));
	const knownEdges = new Set(contexts.known);
	const edgesFound = new Set<string>();
	for (const crossing of forbidden) {
		const edge = `${crossing.from} -> ${crossing.to}`;
		edgesFound.add(edge);
		// One line per new edge, naming only the first file that crosses it.
		if (!knownEdges.has(edge) && !problems.some((p) => p.startsWith(`${edge}:`))) {
			problems.push(
				`${edge}: ${crossing.file} imports ${crossing.imports}, but ${crossing.from} may not depend on ${crossing.to}.`,
			);
		}
	}
	for (const edge of contexts.known) {
		if (!edgesFound.has(edge)) {
			problems.push(`${edge} no longer happens: remove it from contexts.json's known list.`);
		}
	}
	return problems;
};

/** The crossings that `contexts.dependsOn` forbids, as `from -> to`, each once, sorted. */
export const forbiddenEdges = (root: string, contexts: ContextsFile): Array<string> => {
	const allowed = reachable(contexts.dependsOn);
	return [
		...new Set(
			crossingsIn(root, contexts)
				.crossings.filter((c) => !(allowed.get(c.from)?.has(c.to) ?? false))
				.map((c) => `${c.from} -> ${c.to}`),
		),
	].sort();
};

// import.meta.main, not a comparison with process.argv[1]: started through a symbolic link, the
// two paths differ and the check would pass without checking anything.
if (import.meta.main) {
	const root = join(import.meta.dirname, "..");
	const contexts = JSON.parse(readFileSync(join(root, "contexts.json"), "utf8")) as ContextsFile;
	if (process.argv.includes("--list")) {
		// Prints today's forbidden crossings, to fill or check `known`.
		console.log(JSON.stringify(forbiddenEdges(root, contexts), null, "\t"));
	} else {
		const problems = boundaryProblems(root, contexts);
		if (problems.length > 0) {
			console.error(`Context boundaries:\n  ${problems.join("\n  ")}`);
			process.exitCode = 1;
		} else {
			console.log(
				`Every import keeps to its context (${contexts.known.length} known crossings left).`,
			);
		}
	}
}
