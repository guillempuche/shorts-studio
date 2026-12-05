# Spec Delta

## Purpose

Puts copies of the drafts waiting for the user's review and of approved videos in a folder the user chooses, such as a cloud-synced one, so they reach other devices without syncing the posts folder.

## ADDED Requirements

### Requirement: The outbox SHALL be off until a folder is set

Nothing SHALL be copied while `outbox.dir` is unset. When it is set, `doctor` SHALL fail when the folder doesn't exist or can't be written, and warn when it is inside the posts or data folder.

#### Scenario: No outbox

- **WHEN** `draft render` finishes and `outbox.dir` is unset
- **THEN** nothing is written outside the post's folder

#### Scenario: A folder that can't be written

- **WHEN** `doctor` runs with `outbox.dir` naming a read-only folder
- **THEN** it fails, naming the folder and the setting

### Requirement: A draft waiting for review SHALL be copied for review

After `draft render` writes a draft that waits for the user's review, `review/<slug>/draft.mp4` SHALL hold that draft. Once the user records a review, the post's `review/` folder SHALL be removed.

#### Scenario: A new draft

- **WHEN** `draft render` writes a new draft for a post with no review yet
- **THEN** `review/<slug>/draft.mp4` is that draft

#### Scenario: Reviewed

- **WHEN** the user runs `post review` on that post
- **THEN** `review/<slug>/` no longer exists

### Requirement: An approved post SHALL be copied ready to publish

When the current review approves the draft, `ready/<slug>/` SHALL hold the video to publish and the post's `copy.md` when it has one. The video SHALL be `final.mp4` once one is recorded, otherwise the approved draft. `post archive` SHALL remove the post's `ready/` folder.

#### Scenario: Approved

- **WHEN** the user approves a post's draft
- **THEN** `ready/<slug>/video.mp4` is that draft and `ready/<slug>/copy.md` is the post's copy

#### Scenario: Finalized

- **WHEN** `post finalize` records a final video for an approved post
- **THEN** `ready/<slug>/` holds that final video in place of the draft

### Requirement: Outbox files SHALL appear only whole

Each file SHALL be written under a temporary name in the same folder and renamed once complete. A copy that fails SHALL leave the post's own files and records as they were and SHALL be reported as a warning, not a failure of the command.

#### Scenario: The disk fills during a copy

- **WHEN** copying a draft to the outbox fails part-way
- **THEN** no partial `draft.mp4` is left in the outbox, the draft is still recorded, and the result names the warning
