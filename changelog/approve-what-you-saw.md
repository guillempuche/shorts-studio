### Fixed

- `post review`, `carousel review` and `attempt pick` record your decision only on what you were asked about. When the agent renders the draft or the slides again while the question is open, nothing is recorded, and you're told to look at the new one and decide again. Before, `post review` approved the new draft unseen. `script approve` doesn't check this yet.
- `post review` on several posts reads every draft before it asks, so each post's warnings come before your answer, and a draft rendered again meanwhile isn't approved.
- `post review` refuses a post with no draft, and a beat that doesn't exist, before it asks you to confirm.
- `post review` refuses a draft whose video isn't the one recorded, as when a render was stopped halfway, and says how to render it again. Before, it approved that video as the old draft.
- `carousel review` says so when it refuses and the notes you typed weren't kept.
- `attempt reject` says whether the beat shows the attempt now, not before the question.
