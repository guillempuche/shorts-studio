## ADDED Requirements

### Requirement: A draft's memory SHALL NOT grow with each beat's image

A draft SHALL be rendered in one ffmpeg run that reads each beat's image once, so its peak memory grows far less with each beat than it did with one looping input per beat. Its motion and frame counts SHALL stay as they are.

#### Scenario: Twice as many beats

- **WHEN** the same 66 s draft is rendered with 23 beats and with 46
- **THEN** the second peak is at most 25 % above the first

#### Scenario: The same frames

- **WHEN** a draft of generated images is rendered before and after this change
- **THEN** every frame is the same
