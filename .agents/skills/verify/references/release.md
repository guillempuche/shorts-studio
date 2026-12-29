# The release flow

Read this when `pnpm verify:flows` prints `release`: a change to how releases are cut (`.release-it.json`, `scripts/release-calver.ts`, `scripts/release-changelog.ts`, `.github/workflows/release.yml`, the release skill). Rehearse two real releases in a scratch clone whose `origin` is a bare repository on this machine, so nothing reaches GitHub. Never run `pnpm release` without `--dry-run` in the worktree or the main checkout: that pushes a real tag.

## 1. A scratch clone with a local origin

From the worktree, inside `nix develop`:

```bash
W="$PWD"
R="$(mktemp -d)"
git init -q --bare "$R/origin.git"
git clone -q "$W" "$R/repo"
cd "$R/repo"
# The branch's uncommitted work, new files included (git add -N); nothing to do when it's all committed.
if ! git -C "$W" diff HEAD --quiet; then
  git -C "$W" diff HEAD --binary | git apply && git add -A && git commit -qm "rehearsal: the branch's work" --no-verify
fi
git remote set-url origin "file://$R/origin.git"       # an absolute address: release-it can't parse a relative one
git push -q origin HEAD:main && git checkout -q -B main --track origin/main
pnpm install --frozen-lockfile --offline
```

## 2. The first release

It publishes entries of both kinds, so give it both: commit a line under `[Unreleased]` in `CHANGELOG.md`, and two files in `changelog/` ([format](../../../../changelog/README.md)), one with a heading that `[Unreleased]` has too. Leave one more file there uncommitted.

1. `pnpm release --ci`: the gates run (check, types, tests, links, OpenSpec), then `🚀 Let's release … (<old>...<today>-0)` and the changelog: every committed entry, each heading once, and nothing of the uncommitted file.
2. `git log -1 --format=%s` is `chore: release <today>-0`; `git show --stat HEAD` changes only `CHANGELOG.md` and `apps/cli/package.json` (one line), and deletes the committed files in `changelog/` but its README. The uncommitted one is still there: delete it.
3. `git ls-remote --tags origin` lists `v<today>-0`; `git cat-file -t v<today>-0` is `tag` (annotated).
4. `CHANGELOG.md` starts with an empty `## [Unreleased]`, then `## [<today>-0] - <yyyy-mm-dd>` holding the old entries.
5. `pnpm install --frozen-lockfile --offline` and `pnpm check` pass on the released tree.
6. `release.yml`'s checks on it: `test "v$(jq -r .version apps/cli/package.json)" = "$(git describe --tags --abbrev=0)"`, and its awk (copy it from the workflow) prints the section's entries.

## 3. A second release the same day

1. Commit one file in `changelog/`, and leave `[Unreleased]` empty.
2. `pnpm release --ci`: version `<today>-1`, tag `v<today>-1`, and the new section above `[<today>-0]`.
3. Commit another file; `pnpm release --ci --dry-run` shows `<today>-1...<today>-2` with its entry, and changes nothing (`git status` clean, the file there, no new tag).
4. A refused push: make the origin refuse with `printf '#!/bin/sh\nexit 1\n' > "$R/origin.git/hooks/pre-receive" && chmod +x "$R/origin.git/hooks/pre-receive"`, then `pnpm release --ci`. It fails, and the commit and tag are gone, the file is back, and `git ls-remote origin` is as before (give it a few seconds: release-it resets while it exits). Remove the hook.
5. Commit a file that starts with `### New`: `pnpm check` and the dry run both fail, naming it. The same with a file that repeats an entry of `[<today>-0]`. Take both back out: the dry run reads the files first.
6. Commit a new bullet at the end of the `[<today>-0]` section, as a late merge leaves it: the dry run stops, naming it.

## 4. The dry run in the worktree

Back in the worktree: `pnpm release --dry-run --ci --no-git.requireBranch --no-git.requireCleanWorkingDir --no-git.requireUpstream` shows the version the next real release takes and the entries of `changelog/` and `[Unreleased]` as its notes, and every git command with a `!` (not run).

`release.yml` itself, the binaries and the GitHub Release can only be seen on a real release: mark that step `not walked: needs a real release` and leave it to the release skill's last steps. Delete `$R` when done.
