// Compiles the shorts-studio binary for one platform with Bun, with Takumi's native file and the
// shipped fonts inside.
//   node scripts/build-binary.ts <bun target, e.g. bun-linux-x64> <outfile>
//
// Takumi's own loader finds its native file by package name, which a compiled binary doesn't
// have, so it fails there. This embeds the target's file with Bun's `with { type: "file" }` and
// points the loader at it (TAKUMI_CORE_TARGET), then starts the CLI. The other platforms' files
// stay out of the binary. The shipped fonts (packages/providers/fonts/) are embedded the same way,
// and a global names where each one is, for packages/providers/src/shipped-fonts.ts. Cross-compiling
// needs the target's package installed:
// `pnpm install --frozen-lockfile --os <os> --cpu <cpu> --libc <glibc or musl>`.

import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

/** Each Bun target's Takumi package. Linux has a glibc and a musl (Alpine) build per CPU. */
const TAKUMI_PACKAGES: Readonly<Record<string, string>> = {
	"bun-darwin-arm64": "darwin-arm64",
	"bun-darwin-x64": "darwin-x64",
	"bun-linux-x64": "linux-x64-gnu",
	"bun-linux-arm64": "linux-arm64-gnu",
	"bun-linux-x64-musl": "linux-x64-musl",
	"bun-linux-arm64-musl": "linux-arm64-musl",
	"bun-windows-x64": "win32-x64-msvc",
};

const [target, outfile] = process.argv.slice(2);
const platform = target === undefined ? undefined : TAKUMI_PACKAGES[target];
if (platform === undefined || outfile === undefined) {
	console.error(
		`Usage: node scripts/build-binary.ts <${Object.keys(TAKUMI_PACKAGES).join(" | ")}> <outfile>`,
	);
	process.exit(2);
}

const root = resolve(import.meta.dirname, "..");
// Takumi's platform packages are its own optional dependencies, so they resolve from its folder.
const takumiEntry = createRequire(join(root, "packages/providers/package.json")).resolve(
	"@takumi-rs/core",
);
const nativeFile = (() => {
	try {
		return createRequire(takumiEntry).resolve(`@takumi-rs/core-${platform}/core.${platform}.node`);
	} catch {
		console.error(
			`@takumi-rs/core-${platform} isn't installed. Install it for this target first: pnpm install --frozen-lockfile with --os, --cpu and --libc (glibc, or musl for a -musl target).`,
		);
		process.exit(1);
	}
})();

/** Every file in the shipped fonts folder: the fonts, their licences and the manifest. */
const fontsFolder = join(root, "packages/providers/fonts");
const fontFiles = readdirSync(fontsFolder).sort();
/** Must match SHIPPED_FONTS_GLOBAL in packages/providers/src/shipped-fonts.ts. */
const SHIPPED_FONTS_GLOBAL = "__shortsStudioShippedFonts";
/** Must match BINARY_GLOBAL in packages/providers/src/node.ts: the binary is never a clone. */
const BINARY_GLOBAL = "__shortsStudioBinary";

const scratch = mkdtempSync(join(tmpdir(), "shorts-binary-"));
// The embedded files and where they are, in a module of their own that the entry imports first:
// imports run in order, so the CLI starts with them set.
const setup = join(scratch, "setup.ts");
writeFileSync(
	setup,
	[
		`import takumiNative from ${JSON.stringify(nativeFile)} with { type: "file" };`,
		...fontFiles.map(
			(file, i) =>
				`import font${i} from ${JSON.stringify(join(fontsFolder, file))} with { type: "file" };`,
		),
		// Read when Takumi first loads, which is only when text is drawn or doctor checks it.
		"process.env.TAKUMI_CORE_TARGET = takumiNative;",
		`(globalThis as Record<string, unknown>)[${JSON.stringify(BINARY_GLOBAL)}] = true;`,
		`(globalThis as Record<string, unknown>)[${JSON.stringify(SHIPPED_FONTS_GLOBAL)}] = {`,
		...fontFiles.map((file, i) => `\t${JSON.stringify(file)}: font${i},`),
		"};",
		"",
	].join("\n"),
);
// Static imports, not `await import(main)`: a dynamic import makes Bun wrap every module to run
// lazily, and in that mode it drops `ws`'s binding behind `export * from "ws"` (NodeWS), so the
// binary would fail on start with "ws is not defined".
const entry = join(scratch, "entry.ts");
writeFileSync(
	entry,
	[
		`import ${JSON.stringify(setup)};`,
		`import ${JSON.stringify(join(root, "apps/cli/src/main.ts"))};`,
		"",
	].join("\n"),
);

const build = spawnSync(
	"bun",
	[
		"build",
		entry,
		"--compile",
		"--minify",
		`--target=${target}`,
		// The loader's requires of every platform's file: only the embedded one is wanted.
		"--external",
		"@takumi-rs/core-*",
		"--outfile",
		resolve(outfile),
	],
	{ stdio: "inherit" },
);
rmSync(scratch, { recursive: true, force: true });
process.exit(build.status ?? 1);
