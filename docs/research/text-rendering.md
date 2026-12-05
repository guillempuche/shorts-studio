# Drawing caption text: libass and Takumi

How the two text renderers (`render.text`: `ass` or `takumi`) draw the same captions, measured on real frames. See [README.md](README.md) for the other notes. Measured on 2026-12-04 on macOS (arm64) with ffmpeg-full 9.0.2 and `@takumi-rs/core` 2.22.1. The test that draws them is `packages/providers/src/languages.integration.test.ts`; `LANGUAGE_FRAMES_DIR=<folder> pnpm test:integration` keeps one frame of each, to look at.

## Five languages

Both renderers drew one highlighted caption per language from the same font file (Arial Unicode, through `captions.fontsDir`), half its words spoken. The test also checks where the spoken (highlighted) words land: at the start of the line, which is the right for Arabic.

| Language               | Sample                             | libass                                          | Takumi |
| ---------------------- | ---------------------------------- | ----------------------------------------------- | ------ |
| Catalan                | `L·lums del col·legi, perquè així` | right, but one word highlighted early (below)   | right  |
| Spanish                | `¿Qué tal? ¡Olé, niño!`            | right, but one word highlighted early           | right  |
| Arabic (right to left) | `مرحبا بالعالم الجميل`             | letters joined, but words left to right (below) | right  |
| Hindi (Devanagari)     | `नमस्ते दुनिया क्षत्रिय`                | right: conjuncts क्ष and त्रि formed              | right  |
| Japanese               | `こんにちは 世界、 日本語`         | right                                           | right  |

What Takumi gets wrong, and how the layout works around it:

- **Right-to-left order across runs.** Takumi shapes each Arabic word (letters joined, right to left), but lays separate text nodes out left to right, as inline runs and as flex items, whatever `direction` or `unicode-bidi` says. Each word is its own node, so it can take the highlight colour; the `bold-outline` layout reverses the row (`row-reverse`) when the text's first letter is in a right-to-left script, so the first word sits on the right and lines still fill from the top.
- **Balanced lines.** libass wraps a two-line hook into lines of even length ("Wake before / the sun rises"). Takumi can do that for inline runs (`text-wrap: balance`), but not for flex items, so its lines fill greedily ("Wake before the sun / rises"). Inline runs would break right-to-left order (above), so the layout keeps flex items.

What still needs a font file: Takumi's built-in font (Geist) covers Latin text only. With no `captions.fontsDir`, Arabic, Devanagari, Japanese and emoji show as boxes, and `draft render` says which characters no font draws.

## Sizes

libass sizes a font so its OS/2 win ascent plus descent fill the font size, as VSFilter did; CSS, and so Takumi, sizes it by its em. The same `captions.fontSize` came out about 20% larger in Takumi with Arial Unicode until the layout read each font's own ratio (`emPerAssSize` in `packages/providers/src/fonts.ts`). With it, both renderers draw the same size and wrap at the same words. Takumi's built-in font has no file to read, so it uses Arial's ratio (2048 / 2288).

## libass and the karaoke highlight

Both are follow-ups for the ASS renderer, and only show with `captions.highlight` on:

- **Right-to-left order.** Each word's karaoke tag breaks libass's right-to-left run, so a highlighted Arabic caption shows its words left to right. Without highlight, ASS writes the caption as one run and libass orders it right.
- **A word highlighted early.** When two words after the first start on the same frame, the later one gets a zero-length `\k0` syllable after a timed one, and libass highlights it at once, at the caption's start. Joining such words into one syllable fixed the Latin samples; whether it also helps right-to-left order wasn't settled, so it wasn't kept.

## Emoji

libass can't draw colour emoji (🔥 came out as an empty box and ❤️ as a plain white shape with ffmpeg-full 9.0.2). Takumi with a colour emoji font in `captions.fontsDir` wasn't tested here: the only one on the test machine is a `.ttc` collection, which `captions.fontsDir` doesn't read. brand-look ships Noto Color Emoji and tests it.
