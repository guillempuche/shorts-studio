# Research: how pacing, motion, sound and text shape a short video's story

This is the evidence behind shorts-studio's story-direction defaults. Each note lists rules, how strong the evidence for each one is, and where it comes from. The numbers the code uses live in each context's `numbers.ts` under `packages/domain/src/`: [story](../../packages/domain/src/story/numbers.ts) (pacing, motion by moment, captions, voice pace), [render](../../packages/domain/src/render/numbers.ts) (drawing), [images](../../packages/domain/src/images/numbers.ts), [audio](../../packages/domain/src/audio/numbers.ts), [publishing](../../packages/domain/src/publishing/numbers.ts), and [manifest](../../packages/domain/src/manifest/numbers.ts) (moments, motion types, frames). The [story-direction skill](../../.agents/skills/story-direction/SKILL.md) shows how an agent applies them.

| Note                                     | Covers                                                                                        |
| ---------------------------------------- | --------------------------------------------------------------------------------------------- |
| [pacing.md](pacing.md)                   | Shot length, cut rhythm, the hook window, cutting on a word or a pause                        |
| [motion.md](motion.md)                   | Zoom, push-in and pull-back, pans and drifts, stillness, transitions                          |
| [sound.md](sound.md)                     | Cutting to music, tempo and key, voice speed, pauses, ducking and loudness                    |
| [captions.md](captions.md)               | Reading speed, caption grouping, word highlight, emphasis, safe zones, hook text              |
| [text-rendering.md](text-rendering.md)   | How libass and Takumi draw the same captions: five languages, sizes, emoji                    |
| [render-memory.md](render-memory.md)     | What a render holds in memory, before and after joining the stills; slot sizes                |
| [platform-copy.md](platform-copy.md)     | Each platform's caption, hashtag and title limits, which `copy set` warns about               |
| [carousels.md](carousels.md)             | Slide sizes per platform, and what each app covers on a slide                                 |
| [covers.md](covers.md)                   | Cover size, and the part of it each profile grid shows                                        |
| [platform-length.md](platform-length.md) | How long a post can run on each platform before it stops being a short                        |
| [image-safety.md](image-safety.md)       | What FAL returns for an image its safety checker flags                                        |
| [image-prompting.md](image-prompting.md) | What image models' makers say about prompts, negatives and reference pictures                 |
| [effect-atom.md](effect-atom.md)         | Effect Atom's cost on the review page, and where Effect's state and stream tools help the CLI |

**Evidence strength** is one of:

- _strong_: standards, studies others repeated, or studies of large collections.
- _moderate_: single or small studies, or data the platforms publish.
- _weak_: vendor claims, or untested extrapolation.
- _lore_: common practice that nobody measured.

**One caveat applies to the four story notes** (text-rendering.md is measurements of the two renderers, platform-copy.md and platform-length.md the platforms' own limits, and image-safety.md a provider's API schema). Most evidence comes from feature films, broadcast TV, lab studies or platform ad research. None of it measured 60-second vertical videos made of still images. So every number here is a starting point to test, not a law. Researched in November 2026.
