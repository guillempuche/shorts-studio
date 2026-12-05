# Tasks

## 1. Clips from images (first pull request)

- [x] 1.1 `clip animate`, reserving cost in the ledger and resuming requests
- [x] 1.2 Ask for the shortest model length that covers the beat plus one frame; reserve the cost of that length
- [x] 1.3 Convert the result like an imported clip and save it in the beat's clip slot (video-beats) with origin `ai`; up to 0.5 s short is saved with `hold`
- [x] 1.4 Review marks record the beat's first and last frame, and count while the beat keeps them
- [x] 1.5 An AI clip records its source image's hash; out of date when the image changes
- [x] 1.6 `clip animate` requests share the provider's request limit (`providers.<id>.parallel`, parallel-stories), counted with its images
- [x] 1.7 Clip models as data with their lengths, image field and length format; `ClipMaker` port, shared contract, FAL layer and local fake
- [x] 1.8 The saved request stays on the beat until the clip is on it; `beat plan`, `clip import`, `image import`, `attempt pick` and `post archive` refuse while it's there
- [x] 1.9 Clips are attempts: `post history` lists them, `attempt pick` puts one back, `post archive` keeps the current ones
- [x] 1.10 Agents ask before `clip animate` (`.claude/settings.json`, `.codex/rules/decisions.rules`)
- [x] 1.11 The verify skill: `clip animate` in the `clips` flow, against the FAL fake's test pattern

## 2. Voice and music (second pull request)

- [ ] 2.1 Voice library in `brand.json`; `voice search`, `voice preview` and `voice add` (adds a library voice to the ElevenLabs account)
- [ ] 2.2 Voice named in `script.md`, with `[voice: name]` for several speakers
- [ ] 2.3 `audio voice` with Fish Audio and ElevenLabs providers, reserving cost by character (ElevenLabs) or UTF-8 byte (Fish)
- [ ] 2.4 `audio music` with ElevenLabs, reserving cost by minute, as a track or a bed under the voice
- [ ] 2.5 Music beats with aubio, falling back to equal-length beats
- [ ] 2.6 The verify skill: every new provider (voices, music) is a `PaidService` with a URL override, so the sandbox blocks it; a `sound` flow checks audio with `ffprobe` and `silencedetect`, and beat finding on `clicks.wav`'s known tempo
- [ ] 2.7 Voices and music as attempts, and `attempt pick` for them
- [ ] 2.8 Agents ask before `audio voice` and `audio music`
