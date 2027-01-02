# The photos flow

Read this when `pnpm verify:flows` prints `photos`: a change to how a person's own photo comes in, is cropped or is read. Walk it in the sandbox's shell (SKILL.md step 2), with the sample media only. Nothing here spends.

## 1. The photos and a post with beats

1. `.agents/skills/verify/scripts/sample-media.sh photos` makes the photos its header lists in `$SANDBOX/media/photos`. Each has a white circle in the middle, and edges in red (left), green (right), blue (top) and yellow (bottom).
2. `post create`, `source import` of `tone.wav` as music and `beat plan`: four beats of 2 s, with no script to approve. Make two posts, for six photos.

## 2. Each photo on a beat

Over `mcp serve`, `image_import` with `post`, `beat` and `file`. Read `imported[0].crop`, `warnings` and the last of `nextSteps`:

| Photo                      | Left out                           |
| -------------------------- | ---------------------------------- |
| `wide.jpg`                 | 58%: 29% at the left and the right |
| `tall.jpg`                 | 18%: 9% at the top and the bottom  |
| `square.jpg`               | 44%: 22% at the left and the right |
| `tiny.jpg`                 | as `wide.jpg`, and it will be soft |
| `turned.jpg`, `phone.heic` | 25%, at the left and the right     |
| `image.png` (9:16)         | nothing, and no `image_crop` step  |

`phone.heic` is kept as a `.jpg` with no EXIF (`ffprobe -show_frames` lists none).

## 3. Moving the crop

1. `image_crop` with the step's arguments and `focus` `0,0.5`, then `1,0.5`: `draft_preview` shows the red edge, then the green one. The same focus again: `changed` is false.
2. Refused, changing nothing: `focus` `left` and `2,0`, a beat that isn't there, one with no picture, one with a 9:16 picture, one with a clip (it names `clip_remove`).

## 4. Everywhere the same

`draft render`, then extract a frame of each beat and put it beside `draft preview --at` of the same moment: the circle is round in both, and the same edges show. `cover render --beat` shows the same part.

## 5. iPhone photos elsewhere

1. `carousel set` with `{"file": "phone.heic"}` and `character add --file phone.heic`: upright pictures.
2. With `photos/one-tile` first on `PATH`, `image import` of `phone.heic`: on macOS it still comes in whole, read by sips. On Linux and Windows it fails with `missing-tool`, and the fix says Most Compatible. The unit tests cover the systems you aren't on.
3. Without `--beat`, it asks which beat it goes on.
