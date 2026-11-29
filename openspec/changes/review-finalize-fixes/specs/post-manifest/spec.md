## ADDED Requirements

### Requirement: A refused final video SHALL leave the post's files as they were

`post finalize` SHALL replace `final.*` only together with the `post.json` update that records it, under the post's lock. When the post changed meanwhile and the command refuses, or it fails or is interrupted, `final.*` SHALL stay as it was and no temporary file SHALL be left in the post's folder.

#### Scenario: Published while finalizing

- **WHEN** a post with a final video is published by another command while `post finalize` runs with a new video
- **THEN** it fails with `conflict`
- **AND** `final.*` is still the earlier video, matching `post.json`
- **AND** no temporary file is left in the post's folder
