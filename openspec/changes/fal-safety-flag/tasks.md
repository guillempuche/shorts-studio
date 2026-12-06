# Tasks

## 1. Find out

- [x] 1.1 Record what FAL's API schema says a flagged request returns (the response fields and the picture) in `docs/research/`, without a paid request; verify the note names the endpoints, the source and the date
- [ ] 1.2 The user sends one request FAL flags (paid, their call) and adds the response fields and the picture returned to the same note

## 2. Provider

- [x] 2.1 The FAL result schema reads `has_nsfw_concepts`; collect returns the image and the flag; verify against the local fake FAL service with a flagged, an unflagged and a malformed response
- [x] 2.2 The `imageMakerContract` covers a flagged result; verify the contract runs for FAL and the in-memory fake
- [x] 2.3 The standalone fake FAL flags a prompt containing `[flagged]` and answers with a black picture; verify with the verify skill

## 3. Use case

- [x] 3.1 `image generate` keeps a flagged image as a `flagged` attempt and leaves the beat's image as it was; the beat records the flag only for the request planned for it; verify with use case tests, including that spend stays counted, a flagged try, and an older saved request
- [x] 3.2 A plain run skips a beat whose flag matches the request it would send, and its dry run marks it; a reroll sends a new one; verify with use case tests
- [x] 3.3 The run's result, `post show`, `draft render` and `draft check` name flagged beats with their next steps; verify next-step tests
- [x] 3.4 `post history` shows flagged attempts; verify its test
- [x] 3.5 Describe it in `docs/architecture.md`, `docs/providers.md`, the make-shorts skill and `CHANGELOG.md`; verify `pnpm check-links` and `pnpm skills:sync`
