# Drawing caption text: libass and Takumi

How the two text renderers (`render.text`: `ass` or `takumi`) draw the same captions, measured on real frames. See [README.md](README.md) for the other notes. Measured on 2026-12-04 on macOS (arm64) with ffmpeg-full 9.0.2 and `@takumi-rs/core` 2.22.1. The test that draws them is `packages/providers/src/languages.integration.test.ts`; `LANGUAGE_FRAMES_DIR=<folder> pnpm test:integration` keeps one frame of each, to look at.

## Five languages

Both renderers drew one highlighted caption per language from the same font file (Arial Unicode, in the brand's `fonts/`), half its words spoken. The test also checks where the spoken (highlighted) words land: at the start of the line, which is the right for Arabic.

| Language               | Sample                             | libass                                          | Takumi |
| ---------------------- | ---------------------------------- | ----------------------------------------------- | ------ |
| Catalan                | `L·lums del col·legi, perquè així` | right, but one word highlighted early (below)   | right  |
| Spanish                | `¿Qué tal? ¡Olé, niño!`            | right, but one word highlighted early           | right  |
| Arabic (right to left) | `مرحبا بالعالم الجميل`             | letters joined, but words left to right (below) | right  |
| Hindi (Devanagari)     | `नमस्ते दुनिया क्षत्रिय`                | right: conjuncts क्ष and त्रि formed              | right  |
| Japanese               | `こんにちは 世界、 日本語`         | right                                           | right  |

What Takumi gets wrong, and how the layout works around it:

- **Right-to-left order across runs.** Takumi shapes each Arabic word (letters joined, right to left), but lays separate text nodes out left to right, as inline runs and as flex items, whatever `direction` or `unicode-bidi` says. Each word is its own node, so it can take the highlight colour. For text with right-to-left letters, Takumi first measures where the lines break, then `packages/providers/src/text-order.ts` puts each line in the order Unicode's bidirectional rules give. Checked on 2026-12-26 with Arabic and Hebrew sentences that hold English names, and the other way round. Reversing the row, as before, drew "New York" as "York New". A word too long for a line, such as a link, is drawn whole for Takumi to break, so its own letters are read from the left.
- **Words wider than their box.** Takumi breaks a word only after a hyphen or between letters such as Japanese ones, and draws anything longer past both sides of its box. `overflow-wrap: anywhere` fits every word, but broke `example.com` into `example.co` and `m`. A zero-width space (U+200B) is drawn as nothing and allows a break, so `packages/providers/src/long-words.ts` puts one at each place a reader would expect it. Over several lines, Takumi also puts a sign that starts a right-to-left word, such as `#`, at the left end, unless a right-to-left mark (U+200F) comes before it. Checked on 2026-12-29 with links, hashtags and long German words, in left-to-right and right-to-left text.
- **Two fonts on one line.** Letters from each font start at their own height, so lines are counted from the words' boxes, which are one line height tall in any font.
- **Balanced lines.** libass wraps a two-line hook into lines of even length ("Wake before / the sun rises"). Takumi can do that for inline runs (`text-wrap: balance`), but not for flex items, so its lines fill greedily ("Wake before the sun / rises"). Inline runs would break right-to-left order (above), so the layout keeps flex items.

What still needs a font file: the shipped Inter covers Latin, Greek and Cyrillic, and Noto Color Emoji the emoji. Arabic, Devanagari and Japanese need a font added to `fonts/` and named in the look; until then Takumi draws them as boxes, and `draft render` names the letters no font file has (`missingLetters`).

## Sizes

libass sizes a font so its OS/2 win ascent plus descent fill the font size, as VSFilter did; CSS, and so Takumi, sizes it by its em. The same `captions.fontSize` came out about 20% larger in Takumi with Arial Unicode until the layout read each font's own ratio (`emPerAssSize` in `packages/domain/src/font-file.ts`). With it, both renderers draw the same size and wrap at the same words. Takumi's built-in font has no file to read, so it uses Arial's ratio (2048 / 2288).

## What libass gets wrong

Follow-ups for the ASS renderer. The first two only show with `captions.highlight` on:

- **Right-to-left order.** Each word's karaoke tag breaks libass's right-to-left run, so a highlighted Arabic caption shows its words left to right. Without highlight, ASS writes the caption as one run and libass orders it right.
- **A word highlighted early.** When two words after the first start on the same frame, the later one gets a zero-length `\k0` syllable after a timed one, and libass highlights it at once, at the caption's start. Joining such words into one syllable fixed the Latin samples; whether it also helps right-to-left order wasn't settled, so it wasn't kept.
- **A word wider than its box.** libass keeps it whole, so it runs past both sides of the frame. That includes a Japanese sentence, which has no spaces. `draft check` and `draft render` name such a word, unless the caption font lacks its letters: libass then draws them in a system font, and Takumi can't measure that. On 2026-12-29 a 27-letter Arabic word 795 px wide measured 322 px too wide for its 850 px box. ffmpeg's `wrap_unicode` option breaks words by Unicode's rules, but only with a libass built for it, and on 2026-12-29 the one in this repository's Nix shell wasn't. It would also move the breaks of text that fits.

## Emoji

libass can't draw colour emoji (🔥 came out as an empty box and ❤️ as a plain white shape with ffmpeg-full 9.0.2; with a `fontsdir` it drew nothing). Takumi 2.22.1 draws the shipped Noto Color Emoji (CBDT bitmaps) in colour, on 2026-12-05 (reference picture `markup-and-emoji.png`).

## Fonts in libass

Measured on 2026-12-05, macOS, ffmpeg-full 9.0.2:

- **A name not on the system** becomes a system sans (Helvetica) without a word, unless the font's file is in ffmpeg's `fontsdir`. With it, libass draws the file.
- **Letters the file lacks** still come from system fonts (日本 from PingFang through CoreText), so with ASS the fallback list is only the brand's file, then whatever the machine has. Takumi falls back through the look's own files.
- **The family name.** libass matches the legacy family name (name ID 1); Takumi and the look use the typographic one (ID 16) when there is one. They differ for weights outside regular and bold: "Lora SemiBold" against "Lora". The ASS file names the face's ID-1 name.
- **What it picked** shows in ffmpeg's verbose log: `fontselect: (Inter, 700, 0) -> Inter-Bold, 0, Inter-Bold` for a file from `fontsdir`, a path for a system font. `doctor`'s `ass fonts` row reads it.

## Previews against the draft

Measured on 2026-12-05, macOS, ffmpeg-full 9.0.2, Takumi 2.22.1 (`packages/providers/src/preview.integration.test.ts`): a still from `Renderer.still` at full size against the same frame of a rendered draft, a moving test pattern (push-slow at 4 %/s) and a clip beat, with captions and a hook, frames 0, 10, 40, 59 and 89. The mean luma difference was at most 2.6 of 255 with ASS and 1.5 with Takumi for the image, and 0.33 for the clip, with either. The image's comes from cropping the view from the image itself where the draft's zoompan crops it from the image upscaled to 2496×4448: the largest single pixel differs at the test pattern's sharpest edges. A preview of frame 59 against the draft's frame 60 differed by 4.1–4.6, so a frame off shows. A still took about 0.2 s, and a whole `draft preview --at` run about 0.9 s with the CLI's own start.
