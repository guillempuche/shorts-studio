### Added

- A carousel can be finished like a video: once you approve a platform's slides, `post publish` records where they went up, `post stats` saves their views, likes, comments, shares, saves and follows, and a post that is only a carousel reaches `posted` and can be archived.
- `post publish` and `post stats` take `--what video|carousel`, for a post that has both.
- `post report` gives a posted carousel a row of its own, with `what` and `slides` columns, and `note export` writes its address, AI label and numbers.
- `carousel set` and `slide set` take `"ai": true` or `false` with a picture's file, and recognise Midjourney downloads.

### Changed

- In a post with a video and a carousel, `post publish` asks which one you posted when you've approved that platform's slides and `--what` is left out.
- Recording a carousel asks about the platform's AI label once, when AI made a picture or nobody said.
- A post isn't offered for archiving while approved slides aren't recorded.
- Once a carousel is posted, in a post with a script or audio and no draft, your agent asks whether you want a video too, and offers to archive the post if you don't.
