# Design

## Context

- `publishable` (`packages/usecases/src/operations/post-publish.ts`) never looks at the carousel, so a carousel-only post is refused with "has no draft yet".
- `published` holds one entry per platform, and much reads it as "the video is out": `stageOf`, `post finalize`'s refusal, `caption fix`'s refusal, which attempts are kept, the sound note, the length warnings.
- A platform's approval is worked out by `carouselStatusOf`: the user's review of the current render, while that render still matches the slides. `outbox.ts` already works out the approved platforms from `post.json` alone.
- `mayShowAi` (`carousel-steps.ts`) needs AI images on the post's beats, and skips pictures that came from a file. A carousel-only post has no beats and only files, so it never reminds.
- `image import` recognises a Midjourney download by its own marks (`inspectFile`). Slides made from files don't use it.

## Decisions

### A posted carousel has a record of its own

`publishedCarousels` is a list beside `published`, one entry per platform: address, time, AI label, readings, the render's id, the number of slides and the first slide's title.

- Why not an entry in `published` with a mark on it: every reader listed above would have to learn to skip it, and one that didn't would freeze or finish a video that isn't out. With a list of its own, videos keep their rules with no change to them.
- Why not inside `carousel.instagram`: `carousel remove` and `carousel set --platforms` drop that record, and the numbers would go with it.

### Ready means: this platform's slides, as they are now, approved

- Instagram's approval says nothing about TikTok's.
- **Slides changed after the approval:** the status is `written` again, so recording is refused, with the steps to check, render and review. Checked again under the post's lock.
- **It reads `post.json` only,** like the outbox, whose helper it shares. `post show` also looks for the pictures on disk, but ones already posted don't need to be there.
- **Slides changed after posting:** the record stays, and still names the render that went up. The platform's steps don't ask for a new render or review. Changing slides isn't refused, since both platforms share them and the other may still be waiting. `post show` says the slides changed since, and the review page's inbox leaves that platform out.
- **Recording the platform again** corrects the address, and the label when one is given. It looks at neither the slides nor their pictures, since they may have changed, and keeps the first time, the render and the readings, as for videos. Different slides posted again are a new post.

### Which one, when a platform can have both

Without `--what`:

1. The post is only a carousel: the carousel.
2. The post has a video side too, and this platform's carousel is recorded, or its last review is an approval, even of an earlier render: refused with `usage`. The agent asks the user which one they posted. An earlier render counts because slides may change between the upload and the record. Only calls that would go through are offered; when the slides changed since their approval, the carousel's answer leads to check, render and review.
3. Otherwise: the video, exactly as today.

Asking in case 2 is a change for posts that have both. The alternative, taking the video silently, would file a carousel's address as the video's, and a publication can't be taken back. Every step for a carousel carries `what: "carousel"`, and the video's steps carry `what: "video"` once the post has a carousel, so an agent that follows them never meets the question.

`post stats` looks at what is recorded on the platform: one of them, that one; both, it asks. Watch numbers mean the video, so when only the carousel is there they're refused rather than saving the reel's views as the carousel's.

### The AI label: one question per platform, never per picture

Each slide's picture records `ai`, true or false, when it's set: a beat's image or an attempt as the post already counts it, a clip by its origin, a file as the agent says. A file `image import` would take for a Midjourney download is always `true`. A file nobody spoke for has no `ai`. So do slides from before, for which a clip's origin and the beat's image (while it's still the same picture) answer when they can.

- AI made a picture: the label decision is needed, as for videos.
- None is AI, but some aren't known: needed too. The question covers the whole carousel: did AI make any of these pictures, and if so, did they turn the label on? `off` is true in both other cases.
- Every picture is known not to be AI: never asked.

Setting slides again with the same picture keeps its `ai`, so an agent that resends the list to fix a title doesn't bring the question back. The two commands' descriptions tell the agent to ask once about the whole set, and to leave `ai` out rather than guess.

### Numbers

| Number                                            | Instagram carousel | TikTok photo post |
| ------------------------------------------------- | ------------------ | ----------------- |
| Views, likes, comments, shares, saves, follows    | yes                | yes               |
| Watch time, watched to the end, didn't swipe away | no                 | not shown as such |
| How many photos were seen                         | no                 | yes, but unclear  |

Instagram counts a carousel as a whole, and [an article that read its help pages](https://studioselene.app/en/articles/likes-per-slide-how-to-find-out-which-part-of-your-carousel-worked) found no count of slides seen. A third party lists "number of photos viewed" and "total play time" for TikTok ([Socialinsider](https://www.socialinsider.io/blog/tiktok-carousel/)), and nothing official says whether the first is an average or a total. So it waits for a later change, once someone reads it off a real post. The evidence is in `docs/research/carousels.md`, marked as weak.

Every number stays optional. A watch number given for a carousel is refused, naming the six it takes.

### Reports: a row each

A post with a video and a posted carousel gets two rows. One row would add a reel's views to a carousel's. `what` says `video` or `carousel`; `slides` gives the count. A carousel's row has the first slide's title as its hook, and no length, beats or models. Filters and sorting go by row. When both rows are listed, attempts and spend are only on the video's, so a column's sum stays right; when a filter leaves only the carousel's, they're on that. A note stays one per post, with the carousel's properties under `<platform>-carousel`.

### Where the post ends

- A post with no script, audio or beats is `posted` once a carousel of it is recorded, also after its slides are removed: "only a carousel" means it has slides or a record of them, and no video side. In a post with a video side, the stage stays the video's.
- **A script and beats don't mean a video is wanted:** pictures made here need both. So once the carousel is up everywhere it's for, and the post has no draft, the first step asks the user whether they want a video too, and the last offers to archive the post if they don't. Without that, an agent would go straight on to the video's paid steps.
- An approved platform that isn't recorded counts as in progress, so archiving isn't offered yet: an archived post can't record it. `carousel set` is for both platforms unless told otherwise, so a platform nobody wants is common: its steps offer `carousel remove --platform`.
- Rejected slides don't hold archiving back, as today.
- The note is offered from `posted` on, as for videos, and archiving comes last.

| The platform's slides               | What `post show` gives                                                                           |
| ----------------------------------- | ------------------------------------------------------------------------------------------------ |
| written, rendered, to fix, rejected | as today                                                                                         |
| approved, not recorded              | the user posts them, then `post_publish` with `what`, and the label if due; or `carousel_remove` |
| recorded                            | `post_stats` with `what`, whatever happens to the slides since                                   |
| all recorded, rejected or dropped   | the above, then `post_archive`                                                                   |

## Risks

- **A post with both now gets a question** where `post publish` used to go through. It happens only when the user approved that platform's slides or posted them, and the error carries the calls.
- **Two rows with one slug** may surprise a script that keys on `post`. It happens only for posts with a recorded carousel, which no post has today.
- **The publish day is the day it's recorded,** as for videos, so a carousel posted last week counts its days from today.
- **`posted` after the first platform,** as for videos, so a batch with `--in-stage posted` picks up a post whose other slides still wait.
- **Carousels already archived** can't be recorded: archiving is final.
