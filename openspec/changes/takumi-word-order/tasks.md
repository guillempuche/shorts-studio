# Tasks

## 1. Order

- [x] 1.1 Add `bidi-js` 1.1.0 to `packages/providers`, with the lockfile and the `pnpmDeps` hash
- [x] 1.2 `orderedLines`: each line's pieces from left to right, with tests for names, phrases, commas, brackets, last marks, numbers, emoji, Adlam, and lines on their own
- [x] 1.3 Measure where the lines break, then draw them in order: draft frames, previews, slides and covers
- [x] 1.4 Tests with the real Takumi that read the drawn words from left to right: captions by colour, the hook by width
- [x] 1.5 Keep the order of the lines around a word too long for one, and a box's width over several lines

## 2. Lines and looks

- [x] 2.1 Count lines from the words' boxes, with tests for several words on a line and for a text without spaces
- [x] 2.2 Make the order part of a look only for text it changes, with tests for drafts, covers and carousels, and for a transcript that's gone or damaged

## 3. Docs and checks

- [x] 3.1 Update `docs/research/text-rendering.md`, `docs/architecture.md` and the changelog
- [x] 3.2 Verify in the sandbox, with frames looked at
- [x] 3.3 The Bun binaries and the Nix package draw mixed text on every platform CI builds
