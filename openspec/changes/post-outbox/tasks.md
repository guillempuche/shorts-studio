# Tasks

## 1. Setting

- [x] 1.1 `outbox.dir` in the Config schema and `SHORTS_OUTBOX_DIR`; `pnpm schemas`; verify a settings test reads both layers
- [x] 1.2 `doctor` rows for a missing, read-only or nested outbox folder; verify with doctor tests for each case

## 2. Copies

- [x] 2.1 One outbox step that writes a temporary file and renames it; verify a test where the copy fails leaves no partial file and the command still succeeds with a warning
- [x] 2.2 `draft render` copies a draft waiting for review to `review/<slug>/`; `post review` removes it; verify with use case tests on fake ports
- [x] 2.3 Approval, `post finalize` and `post archive` keep `ready/<slug>/` (video, `copy.md`, covers and approved carousels) in step, and `copy set`, `cover render` and the carousel commands refresh it; verify with operation tests on the fake outbox
- [x] 2.4 `outbox sync` brings one post's outbox in step on demand; a hidden manifest keeps the outbox to its own files; verify with the outbox contract on the fake and on a folder on disk
- [x] 2.5 Describe the outbox and reviewing over SSH in `docs/getting-started.md` and `docs/architecture.md`; verify `pnpm check-links`

## 3. Check

- [x] 3.1 The verify skill walks a post from draft to archive with an outbox in the sandbox; verify the PR's `## Verification` section lists each copy
