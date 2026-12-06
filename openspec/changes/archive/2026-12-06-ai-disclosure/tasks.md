# Tasks

## 1. AI-made parts

- [x] 1.1 A domain function that lists a post's AI-made parts from its beats, clips and audio; verify unit tests for generated, imported, AI clip and AI audio cases
- [x] 1.2 `post show` lists them; verify an operation test on a fake post

## 2. Publishing

- [x] 2.1 Published entries gain an optional `aiLabel`; `pnpm schemas`; verify an older `post.json` still decodes and shows the label as unknown
- [x] 2.2 `post publish --ai-label on|off`, required when the post has AI-made parts; verify the refusal records nothing and names the flag, on CLI and MCP (parity test)
- [x] 2.3 The publish next steps, and the user's polish step at `approved`, mention the label; verify next-step tests
- [x] 2.4 The make-shorts skill asks the user before recording a platform; `pnpm skills:sync`; verify the pre-commit skills check passes
- [x] 2.5 Describe it in `docs/architecture.md`; verify `pnpm check-links`

## 3. Around publishing

- [x] 3.1 The approved carousel step mentions the label when a slide shows the post's own pictures and the post's video shows AI images or clips; verify operation tests with and without
- [x] 3.2 `post report` columns and `note export` properties for each platform's label; verify report and note unit tests
