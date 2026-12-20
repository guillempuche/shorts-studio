# Platform length limits

How long a post can run on each platform before it loses something: it stops counting as a short, stops reaching new audiences, or can't be recorded. The numbers the code uses live in [`packages/domain/src/manifest/platform-limits.ts`](../../packages/domain/src/manifest/platform-limits.ts) (`PLATFORM_LENGTH`), each with its source and the day it was checked. They only warn: the platforms change them without notice, and a longer post is still a good long video.

Read on 2026-12-06, each on the platform's own help pages. Evidence strength as in the [README](README.md).

| Platform  | Limit                                   | Seconds | Strength | What going past it means                                                                                                                                 |
| --------- | --------------------------------------- | ------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| YouTube   | A Short is up to 3 minutes              | 180     | strong   | A vertical or square video longer than this is a regular video, not a Short. YouTube's page sets no minimum.                                             |
| Instagram | Reels over 3 minutes aren't recommended | 180     | strong   | A Reel can be up to 20 minutes, but past 3 minutes it's only shown to people who already follow the account. The creators' FAQ says "3 minutes or less". |
| TikTok    | A video recorded in the app: 10 minutes | 600     | moderate | TikTok states no length for For You reach. Uploads in the app go up to 60 minutes; the web upload limit couldn't be read (its page didn't load).         |

**At the limit is within it.** YouTube says "up to 3 minutes" and Instagram "3 minutes or less", so a post of exactly 180 s doesn't warn. A post is measured by ffprobe, so a three-minute export can read 180.02 s: the warning rounds the seconds over up to a tenth, and says 0.1 s rather than nothing.

**TikTok's 600 s** is the in-app recording cap, the only one between a short and a long upload. It warns that a post is long for TikTok, not that it can't be uploaded.

**Not used:**

- TikTok's Creator Rewards pays only for videos of one minute or longer. That's a minimum, about earning, not reach.
- Facebook Reels have no maximum and a 3-second minimum, but Facebook isn't one of the post's platforms.
- An older Facebook business page still says Reels stop at 60 seconds. Meta's own news post of June 2025 says they have no limit.
- Instagram's own feature page still says 3 minutes as an upload limit; its help page says 20.

## Sources

- YouTube Help, [Upload YouTube Shorts](https://support.google.com/youtube/answer/10059070), read 2026-12-06.
- Instagram Help, [Record a reel on Instagram](https://help.instagram.com/2720958398006062/), read 2026-12-06: the 20-minute limit and the 3-minute note.
- Instagram for Creators, [FAQ](https://creators.instagram.com/faq?locale=en_US), read 2026-12-06: "3 minutes or less" for unconnected audiences.
- TikTok Help, [Camera tools](https://www.tiktok.com/support/faq_detail?id=7581821547946580492), read 2026-12-06: 10 minutes recorded, 60 minutes uploaded in the app.
- TikTok, [Creator Rewards Program terms (EEA)](https://www.tiktok.com/legal/page/global/tiktok-creator-rewards-program-eea/en), read 2026-12-06.
- Meta, [Making it easier to create videos on Facebook](https://about.fb.com/news/2025/06/making-it-easier-create-videos-facebook/), June 2025.
