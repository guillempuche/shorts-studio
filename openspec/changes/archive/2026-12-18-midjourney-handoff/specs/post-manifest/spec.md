## MODIFIED Requirements

### Requirement: A post SHALL report the parts AI made

A post's AI-made parts SHALL be worked out from what it records: beats whose image is `generated` or has origin `ai` (an image made by AI elsewhere, such as a Midjourney download), clips with origin `ai`, and audio with origin `ai`. `post show` SHALL list them. They SHALL never be stored.

#### Scenario: Generated images

- **WHEN** `post show` runs on a post whose beats 0–5 have generated images and beat 6 an imported one
- **THEN** it lists beats 0–5 as made by AI and not beat 6

#### Scenario: Images made in Midjourney

- **WHEN** beats 0–3 show images imported from Midjourney downloads
- **THEN** `post show` lists beats 0–3 as made by AI

#### Scenario: Nothing made by AI

- **WHEN** a post's images are all the user's own photos and its audio is the user's own
- **THEN** `post show` lists no AI-made parts
