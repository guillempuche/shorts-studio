# Tasks

- [x] 1.1 The question to the user is an Effect, and a batch's posts wait for each other with `Deferred`; verify `cli.test.ts`, with Ctrl-C at each kind of question, and `confirm-decision.test.ts`
- [x] 1.2 `script approve` reads, asks and compares, and refuses a script that isn't the saved text; verify `script.test.ts`
- [x] 1.3 `script set` saves the file and its record together; verify `script.test.ts`, where `post.json` can't be written
- [x] 1.4 The page uses `scriptVersionOf` and the file check from `script.ts`; verify `apply.test.ts` and `inbox.test.ts`
- [x] 1.5 Posts in tests name a script file that exists; verify the touched test files
- [x] 1.6 Update `docs/architecture.md` and the changelog; verify `pnpm check` and `pnpm check-links`
- [x] 1.7 Review the diff, Effect v4 idiom included, walk it with the verify skill, and run the checks
