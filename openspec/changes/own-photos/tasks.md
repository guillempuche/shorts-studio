# Tasks

## 1. The crop

- [x] 1.1 Work out what a crop leaves out, and read a picture's size as it's shown, turned JPEGs and HEIC headers included; verify `crop.test.ts` and `image-bytes.test.ts`
- [x] 1.2 Record `focus` on a beat's image and an imported image's history line, and run `pnpm schemas`; verify `image-crop.test.ts`: kept in the history and by a fork
- [x] 1.3 Crop in the draft and in stills; verify `ffmpeg-stills.test.ts` and `ffmpeg-render.test.ts`: the same arguments as before without a focus; and in `ffmpeg-render.integration.test.ts`, round circles and a preview that matches the draft's frame
- [x] 1.4 Use the crop in covers, slides, AI clips and the board; verify their tests

## 2. Saying it

- [x] 2.1 `image import --focus`, what is left out, and the step that moves it; verify `image-crop.test.ts`
- [x] 2.2 `image crop` with its refusals; verify `image-crop.test.ts`
- [x] 2.3 List a photo an earlier version stretched in `draft check`; verify `image-crop.test.ts` and `draft-check.test.ts`, and that an approval from before stands

## 3. iPhone photos

- [x] 3.1 Read HEIC in `ClipTools.photo`, checked against the header's size, with `sips` on macOS; verify `ffmpeg-clip.test.ts` for each system and `ffmpeg-clip.integration.test.ts` on macOS
- [x] 3.2 Take HEIC in `image import`, slides, characters and worlds; verify their tests

## 4. Guides and checks

- [x] 4.1 Update the skills (then `pnpm skills:sync`), `docs/architecture.md`, `docs/getting-started.md`, the verify flows and `changelog/own-photos.md`
- [x] 4.2 Walk it over MCP with the verify skill, wrong inputs included, and look at a wide, tall, square, tiny, turned and HEIC photo; approvals are the user's, so those steps are not walked, and tests cover them
- [x] 4.3 Review the diff with `REVIEW.md` and for Effect v4 idiom, then run every check
