# Tasks

## 1. Find out

- [ ] 1.1 Send one request FAL flags (with the user's OK, it's paid) and record the response fields and the picture returned in `docs/research/`; verify the note names the endpoint and date

## 2. Provider

- [ ] 2.1 The FAL result schema reads `has_nsfw_concepts`; collect returns the image and the flag; verify against the local fake FAL service with a flagged and an unflagged response
- [ ] 2.2 The `imageMakerContract` covers a flagged result; verify the contract runs for FAL

## 3. Use case

- [ ] 3.1 `image generate` keeps a flagged image as a `flagged` attempt and leaves the beat's image as it was; verify with use case tests, including that spend stays counted
- [ ] 3.2 The run's result and `post show` name flagged beats with their next steps; verify next-step tests
- [ ] 3.3 Describe it in `docs/architecture.md`; verify `pnpm check-links`
