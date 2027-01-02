// Which flows the verify skill walks for a change, and what each one checks.
//
//   node scripts/verify-flows.ts [base]   the flows this branch touches (default base: origin/main)
//
// The verify skill reads this map to pick the flows, and scripts/check-verification.ts reads it to
// check that a pull request walked them. A change that adds a command or a kind of output adds its
// flow here; the test fails while a file under apps/ or packages/ belongs to no flow.

import { execFileSync } from "node:child_process";

export interface Flow {
	readonly id: string;
	/** Path prefixes that need this flow, from the repository root. */
	readonly paths: ReadonlyArray<string>;
	/** What to do and what to look for, in one or two sentences. */
	readonly walk: string;
}

export const FLOWS: ReadonlyArray<Flow> = [
	{
		id: "cli",
		paths: [
			"apps/cli/",
			"packages/kernel/src/",
			"packages/manifest/src/",
			"packages/usecases/src/",
			"packages/domain/src/",
			"bin/",
		],
		walk: "The changed command's --help, then the command on a sandbox post, with and without --json. Check the output, the exit code and nextSteps.",
	},
	{
		id: "mcp",
		paths: [
			"apps/mcp/",
			"packages/kernel/src/",
			"packages/manifest/src/application/",
			"packages/usecases/src/",
		],
		walk: "tools/list shows the tool and its schema; tools/call on a sandbox post gives what the CLI's --json gives.",
	},
	{
		id: "provider",
		paths: [
			"packages/providers/src/",
			"packages/kernel/src/infra/",
			"packages/manifest/src/infra/",
		],
		walk: "The command that uses it with --dry-run, then for real against the dead port: it fails with the error and fix it should, and spends nothing. Then with fake-services.sh started: the real run reaches the fake, and only the sandbox's ledger records it. For a failure, steer the fakes: an image prompt with [ended], [rejected], [cancelled], [expired] or [queued] for FAL; a voice id, a music-prompt word or a voice search of fails-<code> for ElevenLabs (codes in ELEVENLABS_FAILURES, plus json-200 and empty-200). Check each fix, nextSteps, whether the request stays in post.json, and the ledger (release, settle, or still reserved).",
	},
	{
		id: "render",
		paths: [
			"packages/manifest/src/domain/",
			"packages/domain/src/",
			"packages/providers/src/ffmpeg",
			"packages/providers/src/takumi",
			"packages/kernel/src/infra/piped",
			"packages/providers/src/ass-fonts",
		],
		walk: "On a sandbox post with fake-services.sh started: audio transcribe, beat plan, image generate once the user approved the script in their terminal, then draft render; extract a frame per beat and look at each one. Then draft render --force with SHORTS_RENDER_TEXT=takumi: the same frame from each renderer, side by side, shows the same text in the same place. After the user approves it, capcut export writes capcut/text-overlay.mov, whose pix_fmt has alpha (yuva…). When the change touches how the draft is rendered, measure it before and after: node scripts/measure-render.ts -- bin/shorts-studio draft render --post <slug> --force, on the branch and in a worktree of origin/main pointed at the same SHORTS_SANDBOX_DIR, and compare the two drafts' frames with ffmpeg -f framemd5.",
	},
	{
		id: "binary",
		paths: [
			"scripts/build-binary.ts",
			"scripts/smoke-binary.ts",
			".github/workflows/binaries.yml",
			"packages/providers/src/takumi",
			"packages/providers/fonts/",
		],
		walk: "node scripts/build-binary.ts bun-<this machine's platform> $SANDBOX/shorts-studio, then node scripts/smoke-binary.ts on it: every check passes, the Takumi and font ones among them. A -musl target is smoke-tested inside node:26-alpine with apk add ffmpeg libstdc++ libgcc.",
	},
	{
		id: "install",
		paths: [
			"install.sh",
			"install.ps1",
			"uninstall.sh",
			"uninstall.ps1",
			"scripts/installer-check.sh",
			"scripts/installer-check.ps1",
		],
		walk: "Never into the user's own folders. A release folder of real binaries (built with build-binary.ts or downloaded) with its checksums.txt, then scripts/installer-check.sh in docker ubuntu:24.04, debian:12, alpine:3.22 and busybox:musl on amd64 and arm64 (SHORTS_DOWNLOAD_URL and SHORTS_VERSION set). On this Mac: cat install.sh | sh with HOME and SHORTS_INSTALL_DIR in the scratchpad and SHORTS_MODIFY_PATH=yes, codesign -v on what it installed, then uninstall.sh there, answering its data question through expect. install.ps1 and uninstall.ps1 parse under nix run nixpkgs#powershell; their runs are CI's installer-windows.",
	},
	{
		id: "look",
		paths: [
			"packages/providers/fonts/",
			"packages/domain/src/look.ts",
			"packages/domain/src/layouts.ts",
			"packages/domain/src/font-file.ts",
			"packages/usecases/src/fonts.ts",
			"packages/usecases/src/layouts.ts",
			"packages/usecases/src/look-checks.ts",
			"packages/usecases/src/operations/font.ts",
			"packages/usecases/src/operations/layout.ts",
			"packages/providers/src/shipped-fonts.ts",
			"packages/providers/src/ass-fonts.ts",
			"packages/providers/src/google-fonts.ts",
			"packages/providers/src/takumi",
		],
		walk: "Walk .agents/skills/verify/references/look.md: doctor's fonts, layout and ass fonts rows; font list; a draft in the shipped Inter under ass and takumi, then in a brand font added with font add --file, frames looked at each time; a look naming a family with no file fails missing-tool; layout list, layout check on every shipped layout and on a broken fork layout; font add --google against the dead port writes nothing.",
	},
	{
		id: "brands",
		paths: [
			"packages/manifest/src/domain/brand-name.ts",
			"packages/usecases/src/brand-files.ts",
			"packages/usecases/src/post-brand.ts",
			"packages/usecases/src/operations/brand.ts",
			"packages/providers/src/brands.ts",
		],
		walk: "Walk .agents/skills/verify/references/brands.md: two profiles in one sandbox data folder, each in its own font and colours; post create --brand for each (and a misspelt one refused with the closest); brand list; draft render --day today, a frame of each post's draft and a cover of each looked at side by side; SHORTS_BRAND_* set in the shell changes neither; doctor names a broken profile; budget show --by brand; a removed profile stops its post but post show; post_create and brand_list over mcp serve.",
	},
	{
		id: "worlds",
		paths: [
			"packages/domain/src/world.ts",
			"packages/manifest/src/application/world",
			"packages/usecases/src/world",
			"packages/usecases/src/image-look.ts",
			"packages/usecases/src/operations/world",
		],
		walk: "Walk .agents/skills/verify/references/worlds.md: world add from flags and from an example, world list, show and check, a hand-broken world in doctor; world sample --dry-run of two worlds, then against the fake, cut short and run again; post create --world and beat set --world; image generate --dry-run naming each beat's model and avoid route; a world edit that re-buys nothing; image generate --try --world; attempt report --by world; the world_* tools over mcp serve.",
	},
	{
		id: "clips",
		paths: [
			"packages/domain/src/clip.ts",
			"packages/usecases/src/operations/clip",
			"packages/providers/src/ffmpeg-clip.ts",
			"packages/providers/src/fal-video.ts",
			"packages/providers/src/fal-queue.ts",
		],
		walk: "Walk .agents/skills/verify/references/clips.md: sample-media.sh clips, then on a sandbox post with beats: clip import each sample (check its notes, and the errors for silent.mp4 with --sound under, short.mp4 without --hold, and image.png), then draft render and capcut export; extract a frame of each clip beat to look at its crop and colours, and count each CapCut clip's frames. With clips/no-zscale first on PATH: doctor warns and clip import of hlg.mp4 fails with missing-tool. For clip animate, build in memory a post with an approved draft whose beat 0 the user marked (the review is theirs): clip animate --beat 1 refuses with needs-approval; --beat 0 --dry-run estimates the shortest model length that covers the beat; the real run fails against the dead port and spends nothing; with fake-services.sh started it puts the test-pattern clip on beat 0 (origin ai, muted): draft render, then look at a frame of beat 0; post history lists the clip attempt; a new image on beat 0 makes post show call the clip out of date and draft render refuse.",
	},
	{
		id: "sound",
		paths: [
			"packages/domain/src/spoken.ts",
			"packages/domain/src/rhythm.ts",
			"packages/usecases/src/operations/audio-voice.ts",
			"packages/usecases/src/operations/audio-music.ts",
			"packages/usecases/src/operations/audio-pick.ts",
			"packages/usecases/src/operations/paid-audio.ts",
			"packages/usecases/src/operations/voice.ts",
			"packages/providers/src/elevenlabs.ts",
			"packages/providers/src/fish.ts",
			"packages/providers/src/aubio.ts",
		],
		walk: "With fake-services.sh started: voice search --language ca, then voice add for a voice it lists; a post whose script has voice:, language:, music: and a [voice: …] line, approved by the user in their terminal (or built in memory): audio voice --dry-run (characters per voice, nothing reserved), then for real; ffprobe the voice-over (AAC, about its text's length) and run silencedetect on it to find each [pause …]; audio transcribe; audio music --under; draft render, then ffprobe the draft's audio and listen for the bed under the voice; capcut export writes music.m4a. A music-only post: audio music --seconds 8 from the fake's 120 BPM clicks, then beat plan cuts beats every 2 s; with aubio hidden from PATH it falls back to equal beats and says so.",
	},
	{
		id: "preview",
		paths: [
			"packages/domain/src/caption-edits.ts",
			"packages/domain/src/draft-checks.ts",
			"packages/domain/src/preview.ts",
			"packages/manifest/src/domain/frames.ts",
			"packages/kernel/src/domain/problems.ts",
			"packages/usecases/src/post-captions.ts",
			"packages/usecases/src/draft-problems.ts",
			"packages/usecases/src/operations/draft-preview.ts",
			"packages/usecases/src/still-picture.ts",
			"packages/usecases/src/operations/draft-check.ts",
			"packages/usecases/src/operations/caption.ts",
			"apps/mcp/src/mcp.ts",
		],
		walk: "Walk .agents/skills/verify/references/preview.md: on a sandbox post with beats, images and a transcript, draft preview --at on an image beat, a clip beat, a caption's first frame and past the end (exit 2), each timed and looked at, with both text renderers; --sheet on a post of 30 beats; tools/call draft_preview over mcp serve returns the picture itself; draft check, then caption fix, caption break and --join, then draft check again (exit 1, then 0); draft render lists what a fix left over the limits; a fix refused once the user approved the draft.",
	},
	{
		id: "schema",
		paths: ["schemas/"],
		walk: "pnpm schemas leaves nothing uncommitted; schema show prints the new field.",
	},
	{
		id: "worktree",
		paths: ["scripts/dev-sandbox.sh", "scripts/worktree-hook.sh", "bin/"],
		walk: "In a linked worktree: bin/shorts-studio doctor shows the .sandbox folders and a dead port per provider, and SHORTS_SANDBOX=0 from the agent's shell stops with exit 2; worktree-hook.sh session-start and mcp-guard, fed sample hook JSON, print the worktree's line and deny the call.",
	},
	{
		id: "concurrency",
		paths: [
			"packages/manifest/src/application/slots.ts",
			"packages/kernel/src/application/lock.ts",
		],
		walk: "Two draft render on one sandbox post at once: the second waits, then skips. render.slots 1 in config.json with two posts: the second says who holds the slot. mcp serve: a second draft_render while one runs returns conflict naming the first after the wait. Ctrl-C while waiting exits 130 and leaves no file in the cache folder's slots/.",
	},
	{
		id: "attempts",
		paths: [
			"packages/manifest/src/domain/attempts.ts",
			"packages/manifest/src/application/history.ts",
			"packages/usecases/src/operations/image",
			"packages/usecases/src/operations/attempt.ts",
			"packages/usecases/src/operations/post-history.ts",
			"packages/usecases/src/operations/lifecycle.ts",
			"packages/manifest/src/infra/history.ts",
		],
		walk: "Walk .agents/skills/verify/references/attempts.md: image generate, two rerolls and post history; image generate --try as a dry run, against the dead port, then with fake-services.sh started; attempt pick and attempt reject as the user's steps; attempt report; post archive; and two clones of a scratch data repository merging history.jsonl with merge=union.",
	},
	{
		id: "photos",
		paths: [
			"packages/domain/src/images/crop.ts",
			"packages/domain/src/images/image-bytes.ts",
			"packages/providers/src/ffmpeg-clip.ts",
			"packages/providers/src/ffmpeg-stills.ts",
			"packages/usecases/src/images/photo-crop.ts",
			"packages/usecases/src/operations/image-crop.ts",
			"packages/usecases/src/operations/image-import.ts",
		],
		walk: "Walk .agents/skills/verify/references/photos.md: sample-media.sh photos, then over mcp serve image_import of a wide, tall, square, tiny, turned and HEIC photo, each with what it leaves out; image_crop to each edge and its refusals; draft render, then a frame of each beat beside its preview: circles round, the crop where the focus says; a HEIC with an ffmpeg that reads one tile; a HEIC as a slide and a character's picture.",
	},
	{
		id: "copy",
		paths: [
			"packages/domain/src/copy.ts",
			"packages/usecases/src/operations/copy.ts",
			"packages/usecases/src/operations/capcut.ts",
		],
		walk: "On a sandbox post: copy set by flags for one platform, then --copy for two, then --from a file; six Instagram hashtags give a warning and are saved; '#a #b' is a usage error whose fix splits them with commas; a title on tiktok is refused. post show lists each platform's hook, caption length and warnings; the post's copy.md reads as pasted.",
	},
	{
		id: "length",
		paths: [
			"packages/manifest/src/domain/platform-length.ts",
			"packages/usecases/src/length-warnings.ts",
		],
		walk: "On sandbox posts: source import of over-180.wav (200 s) warns for YouTube and Instagram, over-600.wav (620 s) for TikTok too, tone.wav for nothing, all exit 0; copy set for tiktok only quiets the 200 s post; post show, draft check (exit 0) and draft render keep the warning; script set of a 600-word voice-over warns as an estimate with script_set as the agent's fix; audio music --dry-run --seconds 200 warns before spending; the same lengthWarnings over mcp serve.",
	},
	{
		id: "capcut-project",
		paths: [
			"packages/domain/src/capcut-draft.ts",
			"packages/domain/src/capcut-template.generated.ts",
			"packages/usecases/src/capcut-project.ts",
			"packages/providers/src/capcut-app.ts",
		],
		walk: "On an approved sandbox post (the approval is the user's, or built in memory): capcut export without --project writes no capcut/project/; with --project it writes capcut/project/<slug>-<time>/ with draft_info.json equal to draft_content.json and draft_meta_info.json, every media path in them exists, and the segments end at the draft's frames in microseconds; the same over MCP. SHORTS_CAPCUT_APP at a folder whose Contents/Info.plist says another CFBundleVersion gives projectWarning. A project that can't be written leaves projectLeftOut and the plain export whole (in memory, test helpers). Opening the project in CapCut desktop is the user's check: not walked.",
	},
	{
		id: "notes",
		paths: [
			"packages/domain/src/note.ts",
			"packages/domain/src/report.ts",
			"packages/usecases/src/operations/note.ts",
			"packages/usecases/src/operations/post-report.ts",
			"packages/providers/src/notes-folder.ts",
		],
		walk: "Walk .agents/skills/verify/references/notes.md: note export into the sandbox's notes/ folder, again (unchanged), over a hand-made note (conflict), with notes.dir unset (failed); post report as md, csv to a file and json, with each filter.",
	},
	{
		id: "outbox",
		paths: [
			"packages/domain/src/outbox.ts",
			"packages/usecases/src/outbox",
			"packages/usecases/src/operations/outbox.ts",
			"packages/providers/src/outbox-folder.ts",
		],
		walk: "Walk .agents/skills/verify/references/outbox.md: doctor's outbox row (ok, missing, read-only, inside the posts folder), draft render puts review/<slug>/draft.mp4 in the sandbox's outbox/, the review is the user's (built in memory) and moves it to ready/, copy set, cover render, post finalize and post archive keep ready/ in step, a foreign file stays, a failing copy is outboxWarning, outbox sync over the CLI and MCP; no temporary file left anywhere.",
	},
	{
		id: "slides",
		paths: [
			"packages/domain/src/carousel.ts",
			"packages/usecases/src/carousel",
			"packages/usecases/src/slide-photos.ts",
			"packages/usecases/src/operations/carousel",
			"packages/providers/src/ffmpeg-clip.ts",
		],
		walk: "Walk .agents/skills/verify/references/slides.md: carousel set (its refusals, a phone photo turned on its side, a clip frame), carousel check with an overflow fixed by slide set, carousel render for TikTok and Instagram 4:5 and 3:4, every slide and clean crop looked at, 10 slides cut to 6, carousel review refused from the agent's shell, and the same over MCP.",
	},
	{
		id: "cover",
		paths: [
			"packages/domain/src/cover.ts",
			"packages/usecases/src/covers.ts",
			"packages/usecases/src/still-picture.ts",
			"packages/usecases/src/operations/cover.ts",
		],
		walk: "Walk .agents/skills/verify/references/cover.md: cover render for Instagram (copy hook, --at on a zoomed image), TikTok (script hook, --at on a clip) and YouTube (--text, --beat), each picture and Instagram's and TikTok's 1080×1440 grid crop looked at; the refusals (no hook, --at with --beat, a 12-word hook, a layout above Instagram's grid, a hand-made covers/instagram.png until --force); post show saying a cover is out of date after copy set; a second run with no --at or --beat keeping the picture; the same over MCP.",
	},
	{
		id: "page",
		paths: [
			"packages/kernel/native/",
			"packages/kernel/src/infra/owner-prompt.ts",
			"apps/cli/src/review-serve.ts",
			"apps/cli/src/review-passkey.ts",
			"apps/cli/src/review-page/",
			"apps/review-page/",
			"packages/manifest/src/domain/review-notes.ts",
			"packages/manifest/src/application/page-decider.ts",
			"packages/review-contract/src/",
			"packages/usecases/src/review-page/",
		],
		walk: "Walk .agents/skills/verify/references/page.md: start review serve in the sandbox and open its localhost address in the built-in browser; one card per post, those waiting first, a post with nothing waiting folded; play from a beat, pause, press N and save a note on the beat on screen, which its tile and the draft's review list; choose, edit a prompt, then draft render after a change and see that draft's choice taken back, the others and typed text kept, and the new draft at the same moment; Review and confirm opens a dialog listing each choice with the terminal commands, since the sandbox switches the Mac's prompt off and no passkey is enrolled, and Escape returns the focus; no CSP violation, axe finds nothing serious, the keyboard reaches everything, 375 px doesn't scroll sideways; curl with another Host, no token, another post, a cross-site POST, an OPTIONS, an unsigned or replayed submission, a batch for the Mac to confirm and an enrolment without a code gets nothing; review passkey add refuses the agent's shell; review wait ends pending; confirming with Touch ID or the password, and enrolling and signing with a real passkey, are the user's, not walked.",
	},
	{
		id: "release",
		paths: [
			".release-it.json",
			"scripts/release-calver.ts",
			"scripts/release-changelog.ts",
			"scripts/check-changelog.ts",
			".github/workflows/release.yml",
			".github/workflows/binaries.yml",
			".github/release-notes-preamble.md",
			"scripts/check-release-assets.sh",
			".agents/skills/release/",
		],
		walk: "Walk .agents/skills/verify/references/release.md: two releases the same day in a scratch clone pushing to a local bare origin (gates run, commit, tag, CHANGELOG section with the [Unreleased] entries and changelog/'s files, those files gone, version, then -1), a refused push that restores them, release.yml's tag check and notes on that tree, and pnpm release --dry-run in the worktree showing the next version and its notes. Nothing reaches GitHub.",
	},
	{
		id: "skill",
		paths: [".agents/skills/"],
		walk: "Every command and flag the skill names exists in --help today.",
	},
];

/** Paths no flow walks: tests, test helpers, generated skills, and settings no user runs. */
export const NO_FLOW: ReadonlyArray<RegExp> = [
	/\.test\.ts$/,
	/\/src\/test\//,
	/^\.agents\/skills\/openspec-/,
	/^packages\/tsconfig\//,
	/(^|\/)(package\.json|tsconfig\.json|vitest(\.integration)?\.config\.ts|README\.md)$/,
];

/** The flows a set of changed paths needs, in the map's order. */
export const flowsFor = (paths: ReadonlyArray<string>): ReadonlyArray<Flow> => {
	const flowPaths = paths.filter((path) => !NO_FLOW.some((pattern) => pattern.test(path)));
	return FLOWS.filter((flow) =>
		flowPaths.some((path) => flow.paths.some((prefix) => path.startsWith(prefix))),
	);
};

const git = (...args: ReadonlyArray<string>): ReadonlyArray<string> =>
	execFileSync("git", args, { encoding: "utf8" }).split("\n").filter(Boolean);

/** Everything the branch changes against base: commits, uncommitted work and new files. */
export const changedPaths = (base: string): ReadonlyArray<string> => [
	...new Set([
		// Three dots diff from the merge base, so commits that landed on base since don't count.
		...git("diff", "--name-only", `${base}...HEAD`),
		...git("diff", "--name-only", "HEAD"),
		...git("ls-files", "--others", "--exclude-standard"),
	]),
];

if (import.meta.main) {
	const base = process.argv[2] ?? "origin/main";
	const flows = flowsFor(changedPaths(base));
	if (flows.length === 0) {
		console.log(`No flow: nothing against ${base} needs one. Write "No flow: <reason>".`);
	} else {
		for (const flow of flows) console.log(`${flow.id}\n  ${flow.walk}\n`);
	}
}
