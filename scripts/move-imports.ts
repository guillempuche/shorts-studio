// Moves source files into a context's package and rewrites every import of them, keeping history.
//   node scripts/move-imports.ts <moves.json>
//
// moves.json maps each file's path today to its path in the new package, both from the repository
// root. Files outside the new package then import it by its name, which its index.ts re-exports,
// or by `<name>/test` for a file under its src/test/; files inside it import each other by
// relative path. Kept until the old layer packages are gone (openspec/changes/bounded-contexts).

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, posix } from "node:path";

const SOURCE = /\.tsx?$/;
const ROOTS = ["packages", "apps", "scripts"];

/** A package's folder, from any path inside it: `packages/<name>`. */
const packageOf = (path: string): string => path.split("/").slice(0, 2).join("/");

/** The name a package's package.json gives it. */
const packageName = (root: string, folder: string): string =>
	(JSON.parse(readFileSync(join(root, folder, "package.json"), "utf8")) as { name: string }).name;

/** The repository path an import names, from the importing file's path before the move. */
const targetOf = (
	file: string,
	specifier: string,
	folders: ReadonlyMap<string, string>,
): string | undefined => {
	if (specifier.startsWith(".")) {
		const path = posix.normalize(posix.join(posix.dirname(file), specifier));
		return SOURCE.test(path) ? path : `${path}.ts`;
	}
	const [scope, name, ...rest] = specifier.split("/");
	const folder = folders.get(`${scope}/${name}`);
	if (folder === undefined || rest.length === 0) return undefined;
	const path = `${folder}/src/${rest.join("/")}`;
	return SOURCE.test(path) ? path : `${path}.ts`;
};

/** How `from`, a file at its new path, imports `to`, a moved file at its new path. */
const specifierFor = (from: string, to: string, root: string): string => {
	const target = packageOf(to);
	if (packageOf(from) === target) {
		const relative = posix.relative(posix.dirname(from), to);
		return relative.startsWith(".") ? relative : `./${relative}`;
	}
	const name = packageName(root, target);
	return to.startsWith(`${target}/src/test/`) ? `${name}/test` : name;
};

// Static imports and re-exports, dynamic imports and vi.mock paths.
const IMPORT = /(\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|\bvi\.mock\(\s*)(["'])([^"']+)\2/g;

if (import.meta.main) {
	const root = join(import.meta.dirname, "..");
	const movesFile = process.argv[2];
	if (movesFile === undefined) throw new Error("Usage: node scripts/move-imports.ts <moves.json>");
	const moves = new Map(
		Object.entries(JSON.parse(readFileSync(movesFile, "utf8")) as Record<string, string>),
	);

	const folders = new Map<string, string>();
	for (const path of execFileSync("git", ["ls-files", "--", "*/package.json"], {
		cwd: root,
		encoding: "utf8",
	}).split("\n")) {
		if (path.split("/").length === 3)
			folders.set(packageName(root, posix.dirname(path)), posix.dirname(path));
	}

	const files = execFileSync(
		"git",
		["ls-files", "--cached", "--others", "--exclude-standard", "--", ...ROOTS],
		{ cwd: root, encoding: "utf8" },
	)
		.split("\n")
		.filter((path) => SOURCE.test(path) && existsSync(join(root, path)));

	// Rewrite first, at the old paths, so relative imports still resolve; then move.
	let rewritten = 0;
	for (const file of files) {
		const text = readFileSync(join(root, file), "utf8");
		const newFile = moves.get(file) ?? file;
		const next = text.replace(IMPORT, (whole, lead: string, quote: string, specifier: string) => {
			const target = targetOf(file, specifier, folders);
			if (target === undefined) return whole;
			const moved = moves.get(target);
			if (moved !== undefined)
				return `${lead}${quote}${specifierFor(newFile, moved, root)}${quote}`;
			// A moved file's relative import of a file that stays: point it back at the old place.
			if (moves.has(file) && specifier.startsWith(".") && existsSync(join(root, target))) {
				const relative = posix.relative(posix.dirname(newFile), target);
				return `${lead}${quote}${relative.startsWith(".") ? relative : `./${relative}`}${quote}`;
			}
			return whole;
		});
		if (next !== text) {
			writeFileSync(join(root, file), next);
			rewritten++;
		}
	}
	for (const [from, to] of moves) {
		execFileSync("mkdir", ["-p", posix.dirname(to)], { cwd: root });
		execFileSync("git", ["mv", from, to], { cwd: root });
	}
	console.log(`Moved ${moves.size} files and rewrote imports in ${rewritten}.`);
}
