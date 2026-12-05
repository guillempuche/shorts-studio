// Fails when a source file's header comment, the one before its imports, is a `/** … */` block.
//   node scripts/check-headers.ts
//
// Headers are `//` lines; `/** */` is JSDoc, kept for exports, fields and functions, where an
// editor shows it on hover. A `/**` at the top that sits right on a declaration is that
// declaration's JSDoc, so it passes. Vendored libraries and generated skills are skipped.

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const SOURCES = ["*.ts", "*.tsx", "*.mts", "*.cts", "*.js", "*.mjs", "*.cjs"];
const SKIPPED = /(^|\/)(vendors|openspec-[^/]*)\//;

/** Source files under `root` that git tracks or would track, as paths relative to it. */
const sourceFiles = (root: string): Array<string> =>
	execFileSync(
		"git",
		// -z, because otherwise git quotes a name with letters outside ASCII.
		["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", ...SOURCES],
		{ cwd: root, encoding: "utf8" },
	)
		.split("\0")
		.filter((path) => path !== "" && !SKIPPED.test(path))
		// A file deleted from the folder stays in git's list until the deletion is staged.
		.filter((path) => existsSync(join(root, path)));

/** Whether `text` opens, after any shebang, with a doc block that isn't a declaration's JSDoc. */
export const hasBlockHeader = (text: string): boolean => {
	const lines = text.split("\n");
	const start = lines[0]?.startsWith("#!") ? 1 : 0;
	if (!lines[start]?.startsWith("/**")) return false;
	const end = lines.findIndex((line, i) => i >= start && line.includes("*/"));
	if (end === -1) return false;
	const next = lines[end + 1] ?? "";
	// A blank line or an import after the block makes it the file's header.
	return next.trim() === "" || next.startsWith("import ");
};

/** Each source file whose header is a doc block, as a path relative to `root`. */
export const blockHeaders = (root: string): Array<string> =>
	sourceFiles(root).filter((file) => hasBlockHeader(readFileSync(join(root, file), "utf8")));

// import.meta.main, not a comparison with process.argv[1]: started through a symbolic link, the
// two paths differ and the check would pass without checking anything.
if (import.meta.main) {
	const found = blockHeaders(join(import.meta.dirname, ".."));
	if (found.length > 0) {
		console.error(
			`File headers are // lines, not /** */ (JSDoc stays for exports):\n  ${found.join("\n  ")}`,
		);
		process.exitCode = 1;
	} else {
		console.log("Every file header is // lines.");
	}
}
