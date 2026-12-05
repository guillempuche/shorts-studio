# Tasks

## 1. Setting

- [ ] 1.1 `outbox.dir` in the Config schema and `SHORTS_OUTBOX_DIR`; `pnpm schemas`; verify a settings test reads both layers
- [ ] 1.2 `doctor` rows for a missing, read-only or nested outbox folder; verify with doctor tests for each case

## 2. Copies

- [ ] 2.1 One outbox step that writes a temporary file and renames it; verify a test where the copy fails leaves no partial file and the command still succeeds with a warning
- [ ] 2.2 `draft render` copies a draft waiting for review to `review/<slug>/`; `post review` removes it; verify with use case tests on fake ports
- [ ] 2.3 Approval, `post finalize` and `post archive` keep `ready/<slug>/` (video and `copy.md`) in step, and a new `copy set` refreshes `copy.md` there; verify with lifecycle tests
- [ ] 2.4 Describe the outbox and reviewing over SSH in `docs/getting-started.md` and `docs/architecture.md`; verify `pnpm check-links`

## 3. Check

- [ ] 3.1 The verify skill walks a post from draft to archive with an outbox in the sandbox; verify the PR's `## Verification` section lists each copy
