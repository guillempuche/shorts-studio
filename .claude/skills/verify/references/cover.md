# The cover flow

Read this when `pnpm verify:flows` prints `cover`: a change to `cover render`, the cover record, or how `post show` reports covers. Walk it in the sandbox's shell (SKILL.md step 2), with the sample media only. Every picture stays in `$SANDBOX`.

## 1. A post with a hook in two places

With `fake-services.sh` started: `post create`, `source import` of `tone.wav` as speech, `audio transcribe`, `beat plan`, then `image import` of `image.png` on every beat. `sample-media.sh clips` and `clip import` put a clip on one beat. `script set --hook` and `copy set --platform instagram --hook` give it two different hooks. `draft render` so the post has a draft with captions, which no cover may show.

## 2. A cover per platform

1. `cover render --platform instagram --at <t>` on an image beat that moves: `covers/instagram.png`, 1080×1920, the copy's hook (`hookFrom: copy`), `grid` 1080×1440 from y 240. Look at it: the beat's picture at its zoom as the draft shows it at `<t>`, no caption and no draft hook under the cover's own.
2. Crop the grid's part (`ffmpeg -i covers/instagram.png -vf crop=1080:1440:0:240 grid.png`) and look at it: the whole hook is inside.
3. `--platform tiktok --at <t>` on the clip beat: the script's hook, the clip's frame at its focus. Crop and look at its grid part too.
4. `--platform youtube --beat 0 --text "<hook>"`: the beat's image not zoomed, `--text`'s hook, no `grid`.
5. Compare with the draft: `ffmpeg -ss <t> -i draft.mp4 -frames:v 1 draft-frame.png` shows the same picture with captions; the cover has none.

## 3. Refusals

1. A post with no copy or script hook and no `--text`: exit 2, the fix naming `--text`, `copy set` and `script set --hook`.
2. `--at` with `--beat`: exit 2. Neither, on a platform with no cover yet: exit 2 naming both.
3. A 12-word `--text`: exit 1, code `problems`, naming the words over 8.
4. A layout in the data folder's `layouts/` whose title hangs 120 px from the top (`layout check` first), with `--layout`: Instagram exit 1 naming the pixels past the grid's top; TikTok draws it with a warning; YouTube draws it without.
5. Replace `covers/instagram.png` with any other picture: exit 1, code `conflict`, the file kept; `--force` draws over it.

## 4. Kept up to date

1. `post show`: each cover with its hook, nothing out of date.
2. `copy set --platform instagram --hook "<another>"`, then `post show`: the Instagram cover is out of date (`hook`), naming `cover render --platform instagram`.
3. `cover render --platform instagram` with no `--at` or `--beat`: the same picture as before, the new hook. `post show` is clean again.
4. `post archive`, then `cover render` once more: it draws.

## 5. Over MCP

`tools/list` has `cover_render`. `tools/call cover_render` with `platform`, `at` and `text`: the result names the file (no image block: a full-size picture goes by its path). With no hook anywhere: an error with the same fix as the CLI.
