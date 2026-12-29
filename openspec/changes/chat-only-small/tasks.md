# Tasks

## 1. Scenes

- [x] 1.1 Limit `world sample` to the scenes named: the plan, the estimate, the requests fetched, the results and a reroll; verify `world-sample.test.ts` for one world and several, and that a picture waiting for a scene left out is named, with the call that fetches it
- [x] 1.2 Refuse a scene a world doesn't have before anything is reserved; verify the error names the scenes it has, with one callable step per world
- [x] 1.3 Keep `--scene`, the model and `--reroll` in every command a run suggests, and correct the description; verify the next steps and the errors' texts

## 2. Posts

- [x] 2.1 Suggest the closest posts for a misspelt name; verify `post-store.test.ts` for a typo in the name and in the date, several posts and no close one, and that a command that changes a post does nothing
- [x] 2.2 Say in the server's instructions to ask which post is meant, and that an estimate from before the approval isn't a yes for images, voice-over or music; verify `mcp.test.ts`
- [x] 2.3 Read a name as people write it, only to guess the post meant; verify `post-store.test.ts` for capitals, signs and accents, a name with nothing left, a path, and a new post's name

## 3. Together

- [x] 3.1 Update `docs/getting-started.md`, `CHANGELOG.md` and the verify skill's worlds walk; verify `pnpm check-links` and `pnpm skills:sync`
- [x] 3.2 Review the diff for Effect v4 idiom, every API checked in the installed source; run the `readability-improver` agent
- [x] 3.3 Walk each fix over MCP in the sandbox with the verify skill, wrong inputs included; verify the `## Verification` section passes `scripts/check-verification.ts`
- [x] 3.4 Run `pnpm check`, `pnpm check-types`, `pnpm test`, `pnpm check-links` and `openspec validate --all --strict`; verify all pass
