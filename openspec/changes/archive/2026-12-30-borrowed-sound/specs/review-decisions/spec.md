# review-decisions Delta

## ADDED Requirements

### Requirement: The user SHALL hear about someone else's sound before approving the draft

When a waiting draft plays someone else's sound, its card on the review page SHALL say so above the decision, and `post review --decision approve` SHALL print it before asking the user to confirm. Neither SHALL stop the user from approving.

#### Scenario: On the review page

- **WHEN** a draft over a saved reel's sound waits for review
- **THEN** its card says that the video plays someone else's sound, and what to do when posting

#### Scenario: In the terminal

- **WHEN** the user runs `post review --decision approve` on that draft
- **THEN** the same words are printed before the question
