# Tasks

## 1. AI-made parts

- [ ] 1.1 A domain function that lists a post's AI-made parts from its beats, clips and audio; verify unit tests for generated, imported, AI clip and AI audio cases
- [ ] 1.2 `post show` lists them; verify an operation test on a fake post

## 2. Publishing

- [ ] 2.1 Published entries gain an optional `aiLabel`; `pnpm schemas`; verify an older `post.json` still decodes and shows the label as unknown
- [ ] 2.2 `post publish --ai-label on|off`, required when the post has AI-made parts; verify the refusal records nothing and names the flag, on CLI and MCP (parity test)
- [ ] 2.3 The publish next step mentions the label; verify a next-step test
- [ ] 2.4 The make-shorts skill asks the user before recording a platform; `pnpm skills:sync`; verify the pre-commit skills check passes
- [ ] 2.5 Describe it in `docs/architecture.md`; verify `pnpm check-links`
