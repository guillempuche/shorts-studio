# Platform copy limits

The limits `copy set` warns about. The numbers the code uses live in [`packages/domain/src/copy.ts`](../../packages/domain/src/copy.ts) (`COPY_LIMITS`). They only warn: they change without notice, and the sources below disagree with each other.

Read in December 2026. Evidence strength as in the [README](README.md).

| Platform  | Limit                           | Number | Strength | Notes                                                                                                                                                                                                          |
| --------- | ------------------------------- | ------ | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Instagram | Caption, hashtags included      | 2,200  | moderate | The same caption field for Reels and feed posts. Hashtags and `#` count toward it.                                                                                                                             |
| Instagram | Hashtags per post               | 5      | moderate | Down from 30 in December 2025. A few guides still say 30, which looks out of date. Hashtags in the post's comments count too.                                                                                  |
| TikTok    | Caption, hashtags included      | 2,200  | moderate | TikTok's Content Posting API caps a video's caption at 2,200. The app allows 4,000, a figure TikTok's Help Center doesn't state. 2,200 is the safe number for anything pasted or scheduled.                    |
| TikTok    | Hashtags per post               | 5      | weak     | No limit TikTok documents. Reported caps range from 5 to 30, so `copy set` warns above 5, the most often reported.                                                                                             |
| YouTube   | Title                           | 100    | moderate | Every guide agrees. The title of a Short is shown cut much earlier on mobile.                                                                                                                                  |
| YouTube   | Description                     | 5,000  | moderate | Every guide agrees.                                                                                                                                                                                            |
| YouTube   | Hashtags before all are ignored | 60     | strong   | YouTube's Help Center: with more than 60 hashtags, it ignores every hashtag on that video. Up to three from the description show above the title. Several guides say 15, which YouTube's page doesn't support. |

**How characters are counted** isn't documented by any of them. `copy set` counts graphemes, the characters a reader sees, so an emoji with a skin tone counts once. A platform that counts code units instead would allow a little less, which is one more reason these are warnings.

**A cover's hook** is held to the same 3–7 words as the draft's hook title (`HOOK_LAYOUT` in [`story/numbers.ts`](../../packages/domain/src/story/numbers.ts), evidence in [captions.md](captions.md)).

## Sources

- YouTube Help, [Use hashtags for titles and descriptions](https://support.google.com/youtube/answer/6390658), read December 2026.
- Instapect, [Instagram caption limit 2026](https://instapect.com/blog/instagram-caption-limit).
- Swap Biswas, [Instagram hashtag limit: 5, not 3 or 30](https://swapbiswas.com/blog/instagram-hashtag-limit/).
- Omnisocials, [TikTok character limits](https://omnisocials.com/tiktok-character-limits), citing TikTok's Content Posting API reference.
- Influencer Marketing Hub, [YouTube character limits](https://influencermarketinghub.com/youtube-character-limits/).
