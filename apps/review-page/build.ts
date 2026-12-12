// Bundles the review page into one script and one stylesheet, and writes them into a module the
// CLI imports (apps/cli/src/review-page/page.generated.ts), so the release binary and the Nix
// package carry the page without a build of their own, and the CLI runs from source as it is.
//   node apps/review-page/build.ts           write the module
//   node apps/review-page/build.ts --check   change nothing; exit 1 if the module isn't current
//
// The script is bundled by rolldown and the stylesheet by lightningcss, both pinned, so the module
// comes out the same, byte for byte, on every machine: build.test.ts checks it on each OS in CI.
// Every package in the script must be under a licence the page may ship, and their notices head
// the script, so every copy carries them. The two files together must stay within a size budget.

import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { gzipSync } from "node:zlib";
import { bundle } from "lightningcss";
import { build } from "rolldown";

const here = import.meta.dirname;
export const GENERATED = resolve(here, "../cli/src/review-page/page.generated.ts");

/** The most the script and stylesheet may weigh together, gzipped. */
export const BUDGET_BYTES = 150 * 1024;

/** Licences the page may ship inside the binary: permissive ones whose notice travels with it. */
const ALLOWED_LICENCES = new Set(["MIT", "ISC", "BSD-2-Clause", "BSD-3-Clause", "Apache-2.0"]);

/** A package whose code is in the script. */
export interface Bundled {
	readonly name: string;
	readonly version: string;
	readonly license: string;
	/** Its licence file's text, which holds the notice the licence asks to keep. */
	readonly notice: string;
}

/** The packages whose licence the page can't ship, each named with it. */
export const licenceProblems = (packages: ReadonlyArray<Bundled>): ReadonlyArray<string> =>
	packages
		.filter((pkg) => !ALLOWED_LICENCES.has(pkg.license))
		.map((pkg) => `${pkg.name}@${pkg.version} is under ${pkg.license || "no stated licence"}`);

/** Why the page is too big, or undefined while it fits. */
export const overBudget = (gzipped: number, budget = BUDGET_BYTES): string | undefined =>
	gzipped > budget
		? `The page is ${Math.ceil(gzipped / 1024)} KB gzipped, over its ${budget / 1024} KB budget.`
		: undefined;

/**
 * The package folder a bundled file comes from, or undefined for the page's own sources. Module
 * ids may use either separator on Windows, so both are read as one.
 */
const packageFolderOf = (file: string): string | undefined => {
	const parts = file.split(/[\\/]/u);
	const at = parts.lastIndexOf("node_modules");
	if (at < 0) return undefined;
	const depth = parts[at + 1]?.startsWith("@") ? 2 : 1;
	return parts.slice(0, at + 1 + depth).join(sep);
};

/** The licence file's text in `folder`, with Windows line endings made plain. */
const noticeIn = (folder: string): string => {
	// Sorted, since folders list their files in an order of their own on each OS.
	const file = readdirSync(folder)
		.sort()
		.find((name) => /^licen[cs]e(\.md|\.txt)?$/iu.test(name));
	return file === undefined
		? ""
		: readFileSync(join(folder, file), "utf8").replaceAll("\r\n", "\n").trim();
};

/** Each package in the bundle, once, in name order. */
const bundledPackages = (files: ReadonlyArray<string>): ReadonlyArray<Bundled> => {
	const folders = new Set(files.flatMap((file) => packageFolderOf(file) ?? []));
	return [...folders]
		.map((folder) => {
			const pkg = JSON.parse(readFileSync(join(folder, "package.json"), "utf8")) as {
				name: string;
				version: string;
				license?: string;
			};
			return {
				name: pkg.name,
				version: pkg.version,
				license: pkg.license ?? "",
				notice: noticeIn(folder),
			};
		})
		.sort((a, b) => a.name.localeCompare(b.name));
};

/** One comment holding every bundled package's notice, by name and version, never by path. */
const noticesOf = (packages: ReadonlyArray<Bundled>): string =>
	`/*! The review page bundles these packages, under these licences:\n\n${packages
		.map(
			(pkg) =>
				`${pkg.name}@${pkg.version} (${pkg.license})\n\n${pkg.notice.replaceAll("*/", "* /")}`,
		)
		.join("\n\n---\n\n")}\n*/\n`;

/** The script: the app and what it imports, for the browser, as React builds for production. */
const bundleScript = async () => {
	const output = await build({
		input: join(here, "src/main.tsx"),
		cwd: here,
		platform: "browser",
		tsconfig: false,
		transform: {
			jsx: "react-jsx",
			define: { "process.env.NODE_ENV": JSON.stringify("production") },
		},
		// React's "use client" lines mean nothing in a page with no server rendering.
		onLog: (level, log, handler) => {
			if (log.code !== "MODULE_LEVEL_DIRECTIVE") handler(level, log);
		},
		write: false,
		output: {
			format: "iife",
			minify: true,
			// The licences are kept whole in the notices above the script instead.
			comments: false,
			codeSplitting: false,
		},
	});
	const chunk = output.output[0];
	return { code: chunk.code, files: chunk.moduleIds };
};

/** The stylesheet: the design tokens and the page's styles, as one minified file. */
const bundleStyles = (): string =>
	new TextDecoder().decode(
		bundle({ filename: join(here, "src/styles/page.css"), minify: true }).code,
	);

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

/** The generated module's text, or the reasons the page can't be built. */
export const buildPage = async (): Promise<{
	readonly module: string;
	readonly problems: ReadonlyArray<string>;
}> => {
	const script = await bundleScript();
	const packages = bundledPackages(script.files);
	const js = noticesOf(packages) + script.code;
	const css = bundleStyles();
	const gzipped = gzipSync(js).length + gzipSync(css).length;
	const tooBig = overBudget(gzipped);
	const module = [
		"// Generated by apps/review-page/build.ts from apps/review-page/src: don't edit it by hand.",
		"// The review page's script and stylesheet, which the CLI serves and the binary carries.",
		"// Rebuild it with `pnpm page`; `node apps/review-page/build.ts --check` says whether it's current.",
		"",
		`export const PAGE_JS = ${JSON.stringify(js)};`,
		"",
		`export const PAGE_CSS = ${JSON.stringify(css)};`,
		"",
		"/** Their SHA-256, which the binary's smoke test compares with what it serves. */",
		`export const PAGE_HASHES = { js: "${sha256(js)}", css: "${sha256(css)}" } as const;`,
		"",
	].join("\n");
	return {
		module,
		problems: [...licenceProblems(packages), ...(tooBig === undefined ? [] : [tooBig])],
	};
};

if (import.meta.main) {
	const { module, problems } = await buildPage();
	if (problems.length > 0) {
		for (const problem of problems) console.error(`✗ ${problem}`);
		process.exit(1);
	}
	const current = existsSync(GENERATED) ? readFileSync(GENERATED, "utf8") : undefined;
	if (process.argv.includes("--check")) {
		if (current !== module) {
			console.error(
				`✗ ${GENERATED} isn't what apps/review-page/src builds: run pnpm page, then commit it.`,
			);
			process.exit(1);
		}
		console.log("✓ The review page's bundle is current.");
	} else {
		writeFileSync(GENERATED, module);
		console.log(`Wrote ${GENERATED} (${Math.round(module.length / 1024)} KB).`);
	}
}
