import { describe, expect, it } from "vitest";
import { blockHeaders, hasBlockHeader } from "./check-headers.ts";
import { trackedRepos } from "./test/git.ts";

const makeTracked = trackedRepos();

const LINE_HEADER = "// What this file is for.\n\nimport { a } from './a.ts';\n";
const BLOCK_HEADER = "/**\n * What this file is for.\n */\n\nimport { a } from './a.ts';\n";

describe("hasBlockHeader", () => {
	it("should accept a header written as // lines", () => {
		// GIVEN a file whose header is // lines
		// WHEN its header is checked
		// THEN it passes
		expect(hasBlockHeader(LINE_HEADER)).toBe(false);
	});

	it("should flag a /** */ header before the imports", () => {
		// GIVEN a file whose header is a doc block followed by its imports
		// WHEN its header is checked
		// THEN it is flagged
		expect(hasBlockHeader(BLOCK_HEADER)).toBe(true);
	});

	it("should flag a one-line /** */ header after a shebang", () => {
		// GIVEN an executable file whose one-line doc block sits right on its imports
		const text = "#!/usr/bin/env node\n/** The entry point. */\nimport { a } from './a.ts';\n";

		// WHEN its header is checked
		// THEN it is flagged
		expect(hasBlockHeader(text)).toBe(true);
	});

	it("should accept a /** */ block that documents the first declaration", () => {
		// GIVEN a file with no imports whose first doc block sits right on an export
		const text = "/**\n * The settings.\n */\nexport default {};\n";

		// WHEN its header is checked
		// THEN it passes: that block is the export's JSDoc
		expect(hasBlockHeader(text)).toBe(false);
	});
});

describe("blockHeaders", () => {
	it("should name the source files with a /** */ header and skip vendored code", () => {
		// GIVEN a repository with one good header, one block header, and a vendored block header
		const root = makeTracked({
			"src/good.ts": LINE_HEADER,
			"src/bad.ts": BLOCK_HEADER,
			"docs/vendors/lib/index.ts": BLOCK_HEADER,
			"README.md": BLOCK_HEADER,
		});

		// WHEN the headers are checked
		// THEN only the source file outside vendors is reported
		expect(blockHeaders(root)).toEqual(["src/bad.ts"]);
	});
});
