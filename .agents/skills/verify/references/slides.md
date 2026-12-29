# The slides flow

Read this when `pnpm verify:flows` prints `slides`: a change to carousels (the slides, their pictures, checking, rendering, the user's review) or to the ffmpeg code that makes slide pictures. Walk it in the sandbox's shell (SKILL.md step 2), after `sample-media.sh slides`, with the sample media only. Every picture stays in `$SANDBOX`.

## 1. Two posts

- **A post with beats and images.** Build it in memory as the attempts walk does (`seedUpToDate` from `packages/usecases/src/test/posts.ts`), with beat 0's image `$SAMPLE/media/slides/portrait.jpg` and beat 1's `$SAMPLE/media/slides/turned.jpg` (a phone's portrait photo stored on its side), each copied into the post's `images/`. Give beat 2 a clip with `clip import --file $SAMPLE/media/video.mp4` (it shows its frame number).
- **A post that's only a carousel:** `post create --post only-slides`.

## 2. Writing the slides

1. `carousel set` with 4 slides, one with a 12-word title and one with 70 Japanese characters and no spaces: exit 2, every slide named with its limit, and `post show` has no carousel.
2. `carousel set` with 5 slides (hook first, cta last) over beats 0, 1 and 2 and one `{"beat": 2, "at": <a time inside beat 2>}`: exit 0. `post show` gives both platforms as `written` and next steps `carousel check`, then `carousel render`.
3. Look at each copy in `images/slide-*`: the turned photo is upright (portrait), the clip frames show the frame numbers expected (the middle of beat 2, and the one at the time given).
4. On the carousel-only post: `--from` a slides file whose images are `{"file": "$SAMPLE/media/slides/small.jpg"}` and one `cut.jpg`: exit 2 naming the cut file's slide. With `small.jpg` alone it saves, and `post show` gives only carousel steps.

## 3. Checking and fixing

1. `carousel check --platform tiktok`: exit 0 with warnings (text that can reach under TikTok's bottom and sides, once per layout).
2. A slide with a body near its limit in a large `look.textSize` (the sandbox's `brand.json`): `carousel check` exits 1 naming that slide and the pixels over. `slide set --slide <n> --body "<shorter>"` fixes it; check again passes. A link in a title is drawn inside its box; one word of 50 letters is a warning that says it's cut.
3. `carousel check --platform instagram` without `--aspect`: exit 2, the fix names `--aspect 4:5` and `--aspect 3:4`.
4. On the carousel-only post, `carousel check --platform tiktok`: a warning that `small.jpg` is enlarged, by how much.

## 4. Rendering, and looking at every slide

1. `carousel render --platform tiktok`, then `--platform instagram --aspect 4:5` and `--aspect 3:4 --force`. Each lists its slides at 1080×1920, 1080×1350, 1080×1440.
2. Open every `slide-NN.png` and `clean/slide-NN.png`: the text is inside the picture and readable, nothing is cut off, the crop sits where the focus says, the turned photo is upright, the clean crops have no text and no dark gradient. Read `slides.md`.
3. `carousel set` with 10 slides, render TikTok, then 6 slides and render again: `carousel/tiktok/` holds exactly six slides and six clean crops, and no `.tiktok-*` folder is left.
4. Put a file of your own in `carousel/tiktok/`, change a slide, render: exit 1 with `conflict` naming it, and it's still there.

## 5. The user's review

1. From the agent's shell: `carousel review --post <slug> --platform tiktok --render <id> --decision approve` exits 3 with `needs-approval`, and `post show` still says `rendered`.
2. Approved, fixed and rejected states are the user's: build them in memory (a `review` on the platform's render, as `carousel-review.test.ts` does), or ask the user to run the `carousel review` that `post show` names in their own terminal. With a fix and a note on slide 3, `post show` gives the note with the slide's title.

## 6. Over MCP

`tools/list` has `carousel_set`, `slide_set`, `carousel_check`, `carousel_render` and `carousel_remove`, and no `carousel_review`. `tools/call carousel_check` and `carousel_render` give what the CLI's `--json` gives, and `carousel_set` takes the slides inline.
