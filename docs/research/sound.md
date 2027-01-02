# Sound and rhythm

Cutting to music, voice speed, pauses, and mixing. See [README.md](README.md) for the summary and the evidence levels.

## Rules

| Rule                                                                                                                                                                         | Evidence                 | Source                                                                                                                                                                                 |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| People remember images shown on a regular musical beat better than images shown off it.                                                                                      | Moderate (lab)           | [Johndro et al. 2019](https://www.sciencedirect.com/science/article/abs/pii/S0001691819300149)                                                                                         |
| People notice sound that runs ahead of the picture from about 45 ms, and sound behind it from about 125 ms. Put a cut on the beat or one frame early, never late.            | Strong (ITU-R BT.1359)   | [ITU-R BT.1359](https://www.itu.int/dms_pubrec/itu-r/rec/bt/R-REC-BT.1359-0-199802-S!!PDF-E.pdf)                                                                                       |
| Engagement peaks where musical sections change and at climaxes.                                                                                                              | Moderate (concert music) | [NYAS 2025](https://nyaspubs.onlinelibrary.wiley.com/doi/full/10.1111/nyas.15279)                                                                                                      |
| Faster tempo raises excitement. Major keys sound positive and minor keys negative. People like fast music in a major key and slow music in a minor key more than mismatches. | Strong                   | [Hunter & Schellenberg review](https://pmc.ncbi.nlm.nih.gov/articles/PMC3726864/)                                                                                                      |
| People prefer a tempo of about 100–120 BPM.                                                                                                                                  | Moderate                 | [Moelants and later work](https://pmc.ncbi.nlm.nih.gov/articles/PMC5987030/)                                                                                                           |
| A good speaking rate is around 150–170 words per minute. Spanish can go faster (170–190), and easy-language Catalan slower (150). Understanding drops sharply near 315.      | Strong                   | [Rodero](https://www.sciencedirect.com/science/article/pii/S0271530925000709); [PubMed 34516216](https://pubmed.ncbi.nlm.nih.gov/34516216/)                                            |
| A silent pause helps people remember the word after it.                                                                                                                      | Moderate                 | [MacGregor et al. 2010](https://www.sciencedirect.com/science/article/abs/pii/S0028393210004148)                                                                                       |
| Keep music at least 10 LU under speech (15 under ambience). Ordinary listeners like more music than engineers do.                                                            | Strong                   | [Torcoli et al. 2019](https://salford-repository.worktribe.com/output/1360952/preferred-levels-for-background-ducking-to-produce-esthetically-pleasing-audio-for-tv-with-clear-speech) |
| Speech is easy to follow when the background is at least 15 dB under it, the target for classrooms. Read in summaries, not in the standard itself.                           | Moderate                 | [ANSI/ASA S12.60, summarised](https://www.audiologyonline.com/articles/20q-classroom-acoustics-and-audio-12285)                                                                        |
| Master to about −14 LUFS integrated and −1 dBTP. Only YouTube's normalisation can be observed; TikTok and Instagram publish no target.                                       | Weak to moderate         | [Loudness overview](https://apu.software/tiktok-instagram-reels-loudness/)                                                                                                             |
| Instagram favours reels whose audio page viewers open. It demotes muted or reposted reels.                                                                                   | Strong (official)        | [Instagram ranking explained](https://about.instagram.com/blog/announcements/instagram-ranking-explained)                                                                              |
| Whooshes and hits on cuts are common, but no evidence shows they change how fast a video feels.                                                                              | Lore                     |                                                                                                                                                                                        |

**Muted viewing** figures conflict: 85% muted (Facebook feed, 2016, publisher-reported), 69% muted in public (Verizon/Publicis survey, 2019), 80% of Reels with sound on (Instagram, 2022). Captions stay on for accessibility and for noisy places. But the data doesn't support "most people watch muted" for Reels or TikTok today.

## What shorts-studio does with it

The numbers live in [`audio/numbers.ts`](../../packages/domain/src/audio/numbers.ts) (`VOICE`, `RECORDING` and `MUSIC` loudness) and [`story/numbers.ts`](../../packages/domain/src/story/numbers.ts) (`SPEECH`, a voice's pace by moment, and `BEATS_PER_CUT`).

- With music, beats cut every 2, 4 or 8 musical beats, the fewest that make an image last at least 1.5 s, so each lasts about 2 s at 100–120 BPM. Cuts land on a whole frame at or just before the beat, never after it.
- Voices speak at their own pace (about 160 words per minute), 10 % faster on hooks and 10 % slower on vulnerable lines. A pause is silence put in between the pieces.
- A voice-over and a track on their own are set to −14 LUFS; a bed sits 12 LU under the voice and ducks while it speaks.
- Speech that is imported and quieter than that is raised to −14 LUFS, until its background is at −29: 15 under the voice. Music, and speech that is loud enough, come in as they are.

Not done yet: a cut on every section change or drop (it needs a detector for them), and snapping speech's cuts to a beat within ±120 ms when music plays under it.

## Raising a quiet recording, measured

A computer's own voice at several levels, with pink noise added, measured with FFmpeg 9.0 in January 2027. "One raise" is the same gain throughout with a peak limiter, as `source import` does. "`loudnorm`" is its one-pass mode, as voice-overs are joined with. Loudness is in LUFS, peaks in dBTP, the loudness range (LRA) in LU.

| Recording                                     | Before: loudness, peak, LRA | One raise         | `loudnorm`                         |
| --------------------------------------------- | --------------------------- | ----------------- | ---------------------------------- |
| At the right level                            | −14.1, −2.8, 2.2            | left as it is     | −14.3, −2.5, 2.0                   |
| A little soft                                 | −20.0, −4.5, 2.2            | −14.1, −0.8, 2.1  | −14.4, −0.9, 2.0                   |
| Far away, little noise                        | −43.0, −27.5, 2.2           | −14.1, −0.9, 2.1  | −14.4, −0.9, 2.0                   |
| Far away, noise 21 LU under                   | −43.0, −27.5, 2.2           | −14.1, −1.0, 2.1  | −14.4, −1.0, 2.0                   |
| Far away, noise 14 LU under                   | −42.9, −27.5, 2.1           | −15.1, −0.9, 2.1  | −14.4, −0.9, 1.9                   |
| Soft, after 6 s of silence                    | −33.1, −17.5, 3.0           | −14.1, −1.0, 2.8  | **−29.4**, −14.0, 7.1, moved 25 ms |
| Every other 2 s 12 dB softer                  | −34.7, −17.5, 5.7           | −14.5, −0.9, 5.9  | −15.4, −0.8, 5.5                   |
| Far away, with one knock 19 dB over the voice | −32.6, −8.9, 16.4           | its voice: −14.7  | −16.7, −1.0, 20.5                  |
| Far away, with a knock at full scale          | −12.8; its voice: −45.6     | its voice: −15.2  | not measured                       |
| Far away, with a one-second laugh             | −10.9; its voice: −45.6     | its voice: −17.1  | not measured                       |
| Loud and clipped                              | −3.4, 1.1, 1.6              | left as it is     | −14.3, −9.0, 1.8                   |
| A quiet room, no voice                        | −65.1, −54.5, 0.1           | −28.9, −17.9, 0.1 | **−14.3**, −3.3, 0.1               |

One raise moved nothing: 0 ms in every recording. Nobody has listened to these, and real rooms and phones weren't measured.

## Open questions

- No study shows beat-synced cuts raise retention or shares on the platforms.
- There's no data on how many beats to use per cut, or on whether syncopation helps.
- Nobody publishes how tempos are spread across trending audio.
