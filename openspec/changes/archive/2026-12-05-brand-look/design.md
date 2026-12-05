## Context

renderer-text-layers left Takumi drawing from `captions.fontsDir`, its built-in Latin font when unset, and libass drawing fonts by name, so a draft looked different on every machine. It also left the bytes of font files out of the draft's look (its task 1.7, moved here as 1.8). Carousel and agent-previews draw slides and covers next, from the layouts this change defines.

## Goals / Non-Goals

**Goals:** text drawn only from font files, the same on every machine; the brand's look in one place; a short list of layouts that agents pick and fill in, and forks extend without writing code.

**Non-Goals:** carousel and cover commands, previews, variable-font settings, new caption animations, a layout editor, making `takumi` the default.

## Decisions

### Shipped fonts in the repository

Inter 4.1 (Regular, Bold) and Noto Color Emoji 2.047 are committed under `packages/providers/fonts/` with their OFL texts and a `shipped.json` listing each file's family, size, SHA-256 and source. That adds 11.5 MB to the repository once, and nothing needs a download to build, test or run: Nix gets them through its fileset, and each release binary embeds them (`with { type: "file" }`, like Takumi's native file), growing from 68.7 MB to 80.3 MB. A global set by the binary's entry, not a `SHORTS_*` variable, says where they are: an unknown `SHORTS_*` variable is a settings issue that stops spending. Their hashes come from the manifest, so `post list` never reads the 10 MB emoji file. The release attaches `NOTICE` and the OFL texts.

### Fonts resolved once, in the use case

`loadTextFonts` reads the brand's `fonts/` and the shipped list, builds each role's fallback chain (its family, the look's other families, the shipped ones) and reads each file's bytes once. The renderer gets the bytes, and the draft records the look of those bytes, so a `font add --replace` during a render can't draw a file the look doesn't cover. Only files in a chain count: adding a family the look doesn't name changes no draft. A brand face named like a shipped family replaces it whole. This replaced `Renderer.fontsHash` and the renderer reading `config.json` itself.

### libass gets a folder of files

ffmpeg is another process: it can't read the use case's bytes or a binary's embedded files. The caption family's files are written to `<cache>/fonts/<hash>/`, named by the hash of the bytes, made in a temporary folder beside it and renamed whole; a folder there is reused only when every file is at its size. Racing renders write the same bytes, so the loser drops its copy. The ASS style names the face's legacy family (name ID 1), which libass matches: for a SemiBold face it differs from the typographic name the look uses. Without the folder, libass silently drew Helvetica; with it, it draws the file, but still takes letters the file lacks from system fonts and draws no emoji. `doctor`'s `ass fonts` row burns one caption and reads libass's `fontselect` log line: a path means a system font. ASS draws only `bold-outline`; `boxed` with `ass` is a usage error.

### Static TrueType and OpenType only

WOFF2 needs a FreeType built with Brotli for libass, and the file's tables can't be read without decompressing; a variable font's instance is picked differently by each renderer; a collection holds several faces. `font add` refuses each with what to use instead, and `fonts/` files dropped in by hand are skipped with a `doctor` warning. `font add --google` asks Google Fonts' `css2` stylesheet, which gives a plain client one static `.ttf` per weight.

### The look in brand.json

`look` holds the fonts by role, the colours (CSS hex, `#rgb` to `#rrggbbaa`: a typo drops all of brand.json, which blocks image spending, so it's lenient), the text size, the corner radius and the caption layout. `config.json`'s `captions.font`, `fontsDir` and `fontSize` moved here; nobody used them yet, so they're gone rather than read, and a config.json that has one says where it went. Pre-look drafts keep their approvals: their hash writes out `"Arial"` and 80.

### Layouts as data

A layout is stacks of text boxes anchored to an edge; each box has a font role, a size (times the look's text size), a style and a most lines. One tested function per style draws them (`takumi-layout.ts`); the Schema bounds every number, and a pure geometry check refuses a stack that leaves the frame. `bold-outline` is built from `CAPTION_LAYOUT` and `HOOK_LAYOUT`, and drew its existing reference pictures pixel for pixel before the default font changed; the hook now scales with the text size. Overflow comes from Takumi's text runs, since `measure` reports a fixed box's own height. Reference pictures for every shipped layout are compared in unit tests with a small PNG reader, so CI checks them without ffmpeg.

## Risks / Trade-offs

- [Every draft's look changes once] Inter replaces Arial and font bytes join ASS's hash. → Approved and rejected drafts keep their review and still export; drafts waiting for review render again; an approved Takumi draft's export leaves the overlay out, saying why.
- [libass falls back to system fonts for missing letters] → Documented; the fallback list is only guaranteed with Takumi, as the proposal says.
- [Google Fonts' `css2` answer for a plain client isn't a documented API] → It's the only download path, CLI-only, behind one provider with a local fake; a change there fails `font add --google` with the provider's error, and `font add --file` still works.
- [Repository size] → 11.5 MB once; the fonts change rarely.

## Migration Plan

No migration. Deploy as one release; the CHANGELOG says drafts waiting for review render again once, and that every machine sharing a data folder should update together.
