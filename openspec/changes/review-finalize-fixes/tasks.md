# Tasks

## 1. Beat notes

- [x] 1.1 `post review` reads each beat note as `<whole number>:<note>`, spaces around the colon allowed, and refuses anything else with `usage`
- [x] 1.2 Tests: no colon, a beat that isn't a whole number or is negative, nothing before or after the colon, and one bad part among good ones are refused, recording nothing; spaces, empty parts and a colon inside a note are read

## 2. Finalize

- [x] 2.1 `post finalize` copies to a temporary file of its own and renames it over `final.*` inside the locked update; the temporary file is removed on refusal, failure or interruption
- [x] 2.2 Tests: a new final replaces the old one and its hash; published while a new or a first final is saved, or locked past the wait, the final video and `post.json` stay as they were; no temporary file is left in any case
