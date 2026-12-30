import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { FLOWS, flowsFor, NO_FLOW } from "./verify-flows.ts";

const ids = (paths: ReadonlyArray<string>) => flowsFor(paths).map((flow) => flow.id);

describe("FLOWS", () => {
	it("should walk paid calls through the local fakes in the provider and render flows", () => {
		// GIVEN the flows that run paid commands
		const walks = FLOWS.filter((flow) => ["provider", "render"].includes(flow.id)).map(
			(f) => f.walk,
		);

		// THEN both say to start the fakes, and the provider flow still checks the dead port
		expect(walks).toHaveLength(2);
		for (const walk of walks) expect(walk).toContain("fake-services.sh");
		expect(FLOWS.find((flow) => flow.id === "provider")?.walk).toContain("dead port");
	});
});

describe("flowsFor", () => {
	it("should need the cli and mcp flows for a change to an operation", () => {
		// GIVEN a change to an operation, which both the CLI and MCP serve
		const paths = ["packages/usecases/src/operations/script.ts"];

		// WHEN the flows are picked
		const flows = ids(paths);

		// THEN both surfaces are walked
		expect(flows).toEqual(["cli", "mcp"]);
	});

	it("should need the attempts flow for a change to how images are made or kept", () => {
		// GIVEN a change to image generate's --try
		const paths = ["packages/usecases/src/operations/image-try.ts"];

		// WHEN the flows are picked
		const flows = ids(paths);

		// THEN the attempts are walked, on both surfaces
		expect(flows).toEqual(["cli", "mcp", "attempts"]);
	});

	it("should need the clips flow for a change to how clips are imported or converted", () => {
		// GIVEN a change to the clip slot, clip import and the ffmpeg that converts clips
		const paths = [
			"packages/domain/src/clip.ts",
			"packages/usecases/src/operations/clip.ts",
			"packages/providers/src/ffmpeg-clip.ts",
		];

		// WHEN the flows are picked
		const flows = ids(paths);

		// THEN the clips flow is walked, with the surfaces and the renders around it
		expect(flows).toContain("clips");
		expect(flows).toContain("render");
	});

	it("should need the preview flow for previews, checks and caption edits", () => {
		// GIVEN a change to draft preview, draft check and caption fix
		const paths = [
			"packages/usecases/src/operations/draft-preview.ts",
			"packages/usecases/src/operations/draft-check.ts",
			"packages/usecases/src/operations/caption.ts",
		];

		// WHEN the flows are picked
		const flows = ids(paths);

		// THEN the preview flow is walked, on both surfaces
		expect(flows).toEqual(["cli", "mcp", "preview"]);
	});

	it("should need the concurrency flow only for the locks and slots themselves", () => {
		// GIVEN a change to the slots, and another to an operation that only uses them
		// WHEN the flows are picked
		const slots = ids(["packages/manifest/src/application/slots.ts"]);
		const operation = ids(["packages/usecases/src/operations/draft.ts"]);

		// THEN the slots need the concurrency flow, and the operation doesn't
		expect(slots).toContain("concurrency");
		expect(operation).not.toContain("concurrency");
	});

	it("should need the worktree flow for a change to the sandbox or the session hook", () => {
		// GIVEN a change to what keeps a worktree's runs off the user's posts and keys
		const paths = ["scripts/dev-sandbox.sh", "scripts/worktree-hook.sh"];

		// WHEN the flows are picked
		const flows = ids(paths);

		// THEN the sandbox and the hook are tried in a worktree
		expect(flows).toEqual(["worktree"]);
	});

	it("should need the cli and worktree flows for a change to bin/shorts-studio", () => {
		// GIVEN a change to the CLI's entry point, which also decides on the sandbox
		const paths = ["bin/shorts-studio"];

		// WHEN the flows are picked
		const flows = ids(paths);

		// THEN the command is run, and the sandbox is tried in a worktree
		expect(flows).toEqual(["cli", "worktree"]);
	});

	it("should need the provider and render flows for a change to the ffmpeg renderer", () => {
		// GIVEN a change to the renderer, which is a provider that draws the video
		const paths = ["packages/providers/src/ffmpeg-render.ts"];

		// WHEN the flows are picked
		const flows = ids(paths);

		// THEN the provider is tried and the frames are looked at
		expect(flows).toEqual(["provider", "render"]);
	});

	it("should need the binary flow too for a change to Takumi or the binary's build", () => {
		// GIVEN a change to the Takumi text layers, and one to the build script
		const takumi = ids(["packages/providers/src/takumi.ts"]);
		const build = ids(["scripts/build-binary.ts"]);

		// WHEN the flows are picked
		// THEN Takumi is tried in the frames, with the brand's look, and inside the compiled binary
		expect(takumi).toEqual(["provider", "render", "binary", "look"]);
		expect(build).toEqual(["binary"]);
	});

	it("should need the release flow for a change to how releases are cut", () => {
		// GIVEN a change to the release config and to the date version plugin
		const paths = [".release-it.json", "scripts/release-calver.ts"];

		// WHEN the flows are picked
		const flows = ids(paths);

		// THEN a release is rehearsed
		expect(flows).toEqual(["release"]);
	});

	it("should rehearse a release for how entries are gathered, not for a change's own entry", () => {
		// GIVEN a change to the plugin that gathers the entries, and a change's entry file
		// WHEN the flows are picked for each
		const [plugin, entry] = [["scripts/release-changelog.ts"], ["changelog/new-voices.md"]].map(
			ids,
		);

		// THEN only the plugin needs one
		expect([plugin, entry]).toEqual([["release"], []]);
	});

	it("should need no flow for tests, test helpers, docs and generated skills", () => {
		// GIVEN a change no user runs
		const paths = [
			"packages/usecases/src/beats.test.ts",
			"packages/usecases/src/test/fakes.ts",
			"docs/architecture.md",
			".agents/skills/openspec-explore/SKILL.md",
		];

		// WHEN the flows are picked
		const flows = ids(paths);

		// THEN nothing needs walking
		expect(flows).toEqual([]);
	});

	it("should name every file under apps/, packages/ and bin/ in a flow or as needing none", () => {
		// GIVEN every tracked file a user's run could reach
		const tracked = execFileSync("git", ["ls-files", "apps", "packages", "bin"], {
			encoding: "utf8",
		})
			.split("\n")
			.filter(Boolean);

		// WHEN each is matched against the map
		const unmapped = tracked.filter(
			(path) =>
				!NO_FLOW.some((pattern) => pattern.test(path)) &&
				!FLOWS.some((flow) => flow.paths.some((prefix) => path.startsWith(prefix))),
		);

		// THEN none is left out: a new file gets a flow, or a NO_FLOW pattern with a reason
		expect(unmapped).toEqual([]);
	});
});
