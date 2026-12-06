# Carousels

Builds on: renderer-text-layers, brand-look

## Why

Carousels are the other daily format: 5–10 pictures that people swipe through, each with a line or two of text over an image. A carousel tells its post's story with the post's own images. The agent writes and checks it, and the user, who guides the story, reviews it like a draft.

## What Changes

- **The agent writes the slides.** `carousel set --post <slug> --slides <json>` (or `--from slides.json`) saves 5–10 slides, for `--platforms instagram,tiktok` (both unless it says). Each slide has:
  - a role: `hook`, `point`, `proof` or `cta`. The first slide is the hook and the last the call to action;
  - a title of one line and an optional body;
  - a layout from `layout list` (`photo-bottom` with an image and `text-only` without, unless it says);
  - its picture, and where the crop sits on it (`focus`, as a clip's).

  `slide set --slide N` changes one slide under the same rules. Slides are numbered from 1, as people count them on a phone. Every slide that breaks a rule is named, and nothing is saved until all pass. `carousel remove [--platform]` drops one platform's carousel, or all of it.
- **Where pictures come from:**
  - a beat's image, or for a beat with a clip its frame at the beat's middle, or at `at` seconds;
  - any image attempt in the post's history;
  - a JPEG, PNG or WebP file the agent names, for a post that's only a carousel;
  - the same picture can serve several slides; a `text-only` slide needs none.

  Each slide keeps its own copy of its picture in `images/`, made once by ffmpeg: turned upright by its EXIF orientation, at most 4096 px on its long side, and refused when it isn't a whole picture. Takumi ignores a phone photo's orientation and can't open very large pictures, so drawing from the copy keeps slides and drafts showing the same thing. A slide keeps its copy when its beat later shows another image; the check warns about it.
- **Limits in the domain**, like caption limits. A title holds at most 8 words and 60 characters; a body at most 25 words and 180 characters, counting characters as a reader sees them (an emoji with its skin tone is one). The character limits matter for languages written without spaces, such as Japanese and Chinese. These are starting values, to tune from use.
- **`carousel check --platform <p>`** (and `--aspect 4:5|3:4` for Instagram) runs the limits, checks every picture is still the one set, and measures every slide's text in its layout at that platform's size. Text over its box, or a picture gone or changed, fails it with every problem listed at once, so the agent fixes them all. Warnings don't fail it: text a layout lets reach under the app's own buttons (where text goes is the brand's choice), an enlarged picture, a beat that shows another picture since, and someone else's footage. It works over MCP too.
- **`carousel render --platform instagram|tiktok`** draws PNG slides with Takumi from a layout in the brand's look (brand-look):
  - sizes: TikTok 9:16 (1080×1920). Instagram needs `--aspect 4:5` (1080×1350) or `--aspect 3:4` (1080×1440);
  - it writes `carousel/<platform>/slide-01.png` and onwards, the clean crops without text in `clean/`, and `slides.md` with the text, so a typo can be fixed in the app;
  - it draws into a temporary folder and swaps it in whole, so going from 10 slides to 6 never leaves old slides behind. It refuses a folder that's a link, or one holding files a render didn't write, since the swap would delete them;
  - fonts and emoji come from files (brand-look), so it works offline;
  - a new look renders again before the review and after a fix request; slides the user approved or rejected are kept unless `--force`.
- **The user reviews, like a draft.** `carousel review --platform <p> --render <id> --decision approve|fix|reject` takes a note and notes per slide (`--slide-notes "3:too long"`). `post show` names the render the user looks at, and the review refuses another render, slides changed since it was drawn, or a picture changed on disk, so an approval is of exactly the pictures the user saw. Like `post review`, it runs only in a terminal, so no agent can decide. The review page's waiting slide notes come with review-page, which builds on this change.
- **Its own status, per platform.** A post's video stage stays as it is. Each platform's carousel gets a status worked out from `post.json`:
  - `written`: the slides are set and that platform's render doesn't match them;
  - `rendered`: the PNGs were drawn from the slides as they are;
  - `needs-fix` or `rejected`: the user's decision on the current render, kept until a new render so every note stays in view;
  - `approved`: the user approved those PNGs.

  Changing a slide's text, picture, crop or layout undoes the approval. Changing the brand's look doesn't. `post show` and `post list` give each platform's status, and `post show` its next steps; a post that's only a carousel gets only carousel steps, and archiving isn't offered while a carousel waits.

Not part of this change:
- new images made only for slides (slides use the post's images or imported ones);
- video carousel slides;
- previews of single slides (`carousel preview`, after agent-previews' pictures over MCP);
- scheduling and publishing;
- getting the slides onto a phone;
- HEIC photos (export them as JPEG first).
