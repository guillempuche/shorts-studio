## ADDED Requirements

### Requirement: The inbox SHALL leave out slides already posted

A platform whose carousel is recorded SHALL NOT wait for a review in the inbox, even when its slides changed and were rendered again. The post's card SHALL still show them.

#### Scenario: A slide changed for the other platform

- **WHEN** the carousel is recorded on instagram, a slide changed for TikTok, and both platforms were rendered again
- **THEN** the inbox lists the TikTok slides and not the Instagram ones
