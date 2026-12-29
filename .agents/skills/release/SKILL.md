---

name: release
description: Cut a shorts-studio release - check main is ready, show the dry run's version and notes, get the user's OK, run release-it, watch the release workflow build the binaries, and check the published GitHub Release. Use when asked to release, cut or publish a version, tag a release, or ship what's on main to users. Not for opening or merging pull requests.
compatibility: Needs the main checkout on main, the repository's nix develop shell, and gh signed in with push rights.
---

# Cut a release

`pnpm release` (release-it, [.release-it.json](../../../.release-it.json)) runs the gates, takes the version from the day (`2026.12.8-0`, then `2026.12.8-1` for a second release that day; [why that form](../../../scripts/release-calver.ts)), moves every entry in [changelog/](../../../changelog/README.md), and any line still under CHANGELOG.md's `[Unreleased]`, into that version's section and deletes the files ([release-changelog.ts](../../../scripts/release-changelog.ts)), writes the version into `apps/cli/package.json`, commits `chore: release <version>`, tags `v<version>`, and pushes both at once. The tag starts [release.yml](../../../.github/workflows/release.yml): it builds each binary on a machine of its kind and smoke-tests it ([binaries.yml](../../../.github/workflows/binaries.yml), the same jobs CI runs on every pull request and push to `main`), then publishes only those files, each with a build attestation. The release stays a draft until every file is uploaded, and its notes are [the install lines](../../../.github/release-notes-preamble.md) followed by the version's CHANGELOG section.

## Gotchas

- **A pushed tag publishes a release** that `install.sh` and `install.ps1` install by default. Run the real release only after the user says yes in chat, for this version. `pnpm release` and `release-it` ask for permission, dry runs included.
- **From the main checkout, on `main`,** inside `nix develop` (the gates call `openspec`). A worktree's branch is refused.
- **An agent passes `--ci`.** Without a terminal, release-it's first prompt fails, after the gates have run. In their own terminal, the user can run `pnpm release` and answer its prompts before commit, tag and push.
- **When release-it fails, it undoes its own commit and tag,** and the entry files are back. It does so while it exits, so if `git status` still shows changes, look again a few seconds later. Never `git reset` and never delete a tag to clean up.
- **Answering "No" at "Commit?" undoes nothing:** the new section, the version and the deleted entry files stay staged, and it still says `Done`. Show the user `git status`, and on their OK put them back with `git restore --staged --worktree CHANGELOG.md changelog apps/cli/package.json`.

## 1. Pre-flight

```bash
git branch --show-current                                   # main
git status --short --untracked-files=no                     # nothing
git fetch origin && git rev-list --count HEAD...origin/main # 0: not behind, nothing unpushed
gh run list --workflow ci.yml --commit "$(git rev-parse HEAD)" --json status,conclusion --jq '.[0]'
git ls-files changelog/ ':!*/README.md'                     # the entries this release publishes, a file per change
sed -n '/^## \[Unreleased\]/,/^## \[[0-9]/p' CHANGELOG.md   # and any lines still here
```

CI must have `completed` with `success` on this commit. Its `nix` job checks `flake.nix`'s `pnpmDeps` hash, and its `binary` job builds and smoke-tests the binaries, which the release's own gates don't. At least one of the two must hold an entry, or release-it refuses. If any check fails, tell the user what failed and stop.

## 2. Dry run

```bash
nix develop -c pnpm release --dry-run --ci
```

It changes nothing and skips the gates. Show the user three things: the version (`Let's release shorts-studio (<latest>...<version>)`), the changelog it prints, with the entries of both places, which becomes the release notes, and the tag `v<version>`.

## 3. Confirm

Ask the user: release `<version>` with these notes, pushing `main` and `v<version>`, which publishes the GitHub Release? Go on only after a clear yes, for this version. If the day changes before the release runs, the version changes too: show the new one and ask again.

## 4. Release

```bash
nix develop -c pnpm release --ci
```

The gates take a few minutes. It ends with `Done`. Anything else: see [When something fails](#when-something-fails).

## 5. Watch the release workflow

```bash
gh run list --workflow release.yml --branch "v<version>" --json databaseId,status   # empty for a few seconds after the push: list again
gh run watch <databaseId> --exit-status                                           # 10 to 15 minutes: run it in the background
```

## 6. Check the release

```bash
gh release view "v<version>" --json isDraft,isPrerelease,body,assets --jq '{isDraft, isPrerelease, body, assets: [.assets[].name]}'
gh api 'repos/{owner}/{repo}/releases/latest' --jq .tag_name
```

- `assets`: the binaries [check-release-assets.sh](../../../scripts/check-release-assets.sh) lists, `checksums.txt`, `NOTICE` and the fonts' `OFL-*.txt`.
- `body`: the install lines, then the version's CHANGELOG section. Not a draft, not a prerelease, and the latest release is `v<version>`.
- One binary's provenance: `gh release download "v<version>" -p shorts-studio-linux-x64 -D "$(mktemp -d)"`, then `gh attestation verify <that file> -R guillempuche/shorts-studio`.
- If the release adds a build the previous one lacked, the installers on `main` already ask for it: cut releases soon after such a change merges.

Tell the user the version, the release's address, and anything that didn't match.

## When something fails

- **It says that CHANGELOG.md has text in a released section that the last tag doesn't:** either a branch from before the last release merged its lines there, where no release notes would hold them, or someone reworded an old entry. Nothing has changed. In a pull request, move new entries to a file, `changelog/<change>.md` ([format](../../../changelog/README.md)), and undo a rewording; then start again at step 1.
- **A gate fails:** nothing has changed yet. The fix goes in a pull request; then start again at step 1.
- **The push is refused** (`main` moved, or a pre-push hook failed): `--atomic` keeps both the branch and the tag off GitHub, and release-it takes its commit and tag back locally. Check with `git log -1 --oneline`, `git tag -l 'v*'` and `git ls-remote --tags origin`, then start again at step 1.
- **The release workflow fails:** the tag exists, but there's no public release, and `latest` is still the previous one (a failed `publish` may leave a draft, which the next run reuses). Read the failed step with `gh run view <databaseId> --log-failed`. If it's a passing problem (the network, the runner), re-run it with `gh run rerun <databaseId> --failed`, but only for the newest tag. If the workflow itself needed a fix, merge it, then run it again on the same tag: `gh workflow run release.yml -f tag=v<version>`. Deleting a pushed tag is the user's decision.
