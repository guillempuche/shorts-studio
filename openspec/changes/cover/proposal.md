# Cover

Builds on: renderer-text-layers, brand-look, daily-loop

## Why

Each platform shows a still before anyone plays the video: Instagram's profile grid, TikTok's profile, YouTube's Shorts shelf. Today the user makes that picture by hand in CapCut, or the platform picks a frame, which carries captions halfway through a word. A cover with the hook, drawn in the brand's look from a frame without text, takes that off the posting day.

## What Changes

- `cover render --platform instagram|tiktok|youtube` makes a cover picture with the hook, `covers/<platform>.png`. It draws the same way as carousel slides: Takumi, the brand's cover layout (`look.coverLayout`, default `cover-hook`, or `--layout` for one run), fonts from files (see renderer-text-layers and brand-look).
  - **The picture under the hook has no text.** `--at <time>` picks a moment of the video. The cover takes that frame from the beat's image at its zoom (`motionAt`) or from the beat's clip, never from `draft.mp4`, whose frames already carry captions and the hook. `--beat N` uses a beat's image as it is (its clip's middle frame when it has no image). With neither, the platform's last cover's picture.
  - **The hook text** is `--text` when given, then the platform's copy hook (`copy set`, from daily-loop), then the script's hook: a flag beats what's stored, as across the CLI. With none of them, it refuses and names all three.
  - Instagram covers keep the hook inside the 3:4 crop the profile grid shows; for TikTok, whose grid seems to crop the same, it's a warning.
  - **Covers are recorded** in `post.json`, so `post show` says when one no longer shows the post's hook, picture or look, and a cover the user made by hand is kept unless `--force`. Archived posts can still get a cover.

Not part of this change: uploading covers, animated covers, A/B testing covers.
