# review-decisions Specification

## Purpose

The review page is where the user makes every decision on their posts, from a browser, while an agent runs the CLI; a passkey shows the decision is the user's and not the agent's.

## Requirements

### Requirement: The review page SHALL list every decision waiting on the user

`review serve` SHALL open on an inbox listing, across the posts it serves, each script waiting for approval (with the character and world pictures it would approve), each draft waiting for review, each beat with untried or unjudged attempts, and each rendered carousel waiting for review. Each entry SHALL open its review. An empty inbox SHALL say nothing is waiting.

#### Scenario: A day of three posts

- **WHEN** one post's script waits for approval and another's draft waits for review
- **THEN** the inbox lists both, each with its post, and the third post is not listed

### Requirement: The review page SHALL record decisions only with a passkey signature

The page SHALL record a decision or edit only with a valid passkey assertion, with user verification, over the exact text of that batch and a one-time nonce under 5 minutes old, made at the page's own origin with a passkey enrolled and confirmed on this machine. A request without one, with an unknown or unconfirmed passkey, with a used or expired nonce, or with a signature over other content SHALL record nothing and say so. One assertion SHALL cover every decision and edit submitted together.

#### Scenario: A script approved from the page

- **WHEN** the user approves a script on the page and confirms with Touch ID
- **THEN** the script is approved as if `script approve` had run
- **AND** `post.json` records that the approval came from the page, with the passkey's id

#### Scenario: A request without a signature

- **WHEN** a request posts an approval to the page without a passkey assertion
- **THEN** nothing is recorded and the response says a passkey is needed

#### Scenario: A replayed signature

- **WHEN** a request sends again an assertion that was already accepted
- **THEN** nothing is recorded and the response says the confirmation expired

#### Scenario: Several decisions at once

- **WHEN** the user picks attempts on two beats, approves a carousel and confirms once
- **THEN** all three are recorded under one signature

### Requirement: The page SHALL show what it recorded

After applying a signed batch, the page SHALL show a receipt built by the server from the batch it verified and decoded, not from the page's own summary.

#### Scenario: The receipt

- **WHEN** the user approves a script and picks an attempt in one batch
- **THEN** the page lists both, as recorded, with the time

### Requirement: A passkey SHALL be enrolled only from the user's terminal

`review passkey add` SHALL be CLI-only and SHALL refuse with `needs-approval`, enrolling nothing, when stdin isn't an interactive terminal or an agent's marker is set. It SHALL open the page's enrolment in the browser with a one-time code that expires after 5 minutes, printing the address only when no browser opens. `review passkey remove` SHALL be CLI-only; `review passkey list` SHALL show enrolled passkeys.

#### Scenario: An agent tries to enrol

- **WHEN** `review passkey add` runs with stdin that isn't a terminal
- **THEN** no passkey is enrolled and it exits 3 with `needs-approval`

#### Scenario: Enrolment from the page alone

- **WHEN** a request reaches the enrolment endpoint without a live one-time code
- **THEN** nothing is enrolled

### Requirement: A new passkey SHALL sign only once the user confirmed it

A passkey registered through `review passkey add` SHALL sign nothing until the user confirms it, named by its authenticator and time, through the dialog approvals use.

#### Scenario: A passkey the user didn't confirm

- **WHEN** a passkey registered with a live code but the user answered no
- **THEN** it is not kept, and it can't sign

### Requirement: The page SHALL edit the script, prompts, hook and captions

The page SHALL edit the script, the hook, beat prompts and caption words, each saved only under a signature. A signed edit SHALL count as the user's: an edited prompt SHALL be approved with it, and caption edits SHALL be allowed after the draft was approved, which reopens the draft's review. Edits SHALL apply before the decisions of the same batch.

#### Scenario: Rewriting one prompt

- **WHEN** the user rewrites beat 4's prompt on the page and confirms with a passkey
- **THEN** beat 4 has the new prompt, still approved, and its image is out of date

### Requirement: The page SHALL refuse edits to a post that changed since it was shown

Each item of a submitted batch SHALL carry the version of what it decides on: the script's hash, the draft's hash, the carousel's render, or the attempt and the beat's current image. When any changed since, when an item's own checks fail, or when a post's lock stays held, the page SHALL record nothing from that batch, show what changed, and keep the user's choices to submit again.

#### Scenario: The agent rendered while the user was choosing

- **WHEN** the user submits a draft review after the agent rendered a new draft
- **THEN** nothing is recorded and the page shows the new draft with the user's notes kept

### Requirement: The page SHALL fall back to the terminal command

When no passkey is enrolled for this browser, the browser can't make an assertion, the page was opened at `127.0.0.1`, or `review.pageDecisions` is off, the page SHALL record nothing and SHALL show the terminal command that records the same decision.

#### Scenario: A browser with no passkey

- **WHEN** the user approves a script in a browser with no enrolled passkey
- **THEN** nothing is recorded and the page shows `script approve --post <slug>` and `review passkey add`

### Requirement: An agent SHALL be able to start the page but never decide

`review serve` SHALL run from an agent's shell and over MCP, and SHALL print its address at `localhost`. It SHALL listen only on 127.0.0.1, require the token in its address, reject a `Host` other than its own, and serve only the selected posts' files. Over MCP, one server SHALL serve the process, and a second call SHALL return its address with the new posts added. No MCP tool SHALL record a decision.

#### Scenario: The agent hands over a link

- **WHEN** an agent runs `review serve --day today --json`
- **THEN** the result holds the page's address and the inbox's count of waiting decisions

### Requirement: The agent SHALL learn when the user has submitted

`review wait` SHALL block until the user submits on the page, then print the decisions, edits and notes recorded, read from the posts, with their next steps. It SHALL take `--post`, `--day`, `--since` and `--timeout` (30 minutes on the CLI, 50 seconds over MCP); on timeout it SHALL exit 0 with `pending` and the `since` to call again with, so no submission between two calls is missed. Each submission SHALL be saved in the post so `post show` lists it whether or not anything waited.

#### Scenario: An agent waiting in the background

- **WHEN** an agent runs `review wait --post demo` and the user then asks for fixes on beats 2 and 5
- **THEN** `review wait` ends with the fix decision and both notes, naming their beats

#### Scenario: Waiting runs out

- **WHEN** an agent runs `review wait --post demo --timeout 50s` and nothing is submitted
- **THEN** it exits 0 with `pending` and a `since` value
- **AND** a submission made before the next `review wait --since <that value>` is returned by it

### Requirement: The user SHALL be told when new decisions wait

While a page is served, a desktop notification SHALL say when new items reach its inbox, where the system offers one (`osascript` on macOS, `notify-send` on Linux, a PowerShell toast on Windows). `doctor` SHALL warn when none is found.

#### Scenario: A draft rendered while the page is open

- **WHEN** the agent renders a draft for a served post
- **THEN** a notification says one more decision waits

### Requirement: The review page SHALL show each post as one card

The page SHALL show each served post as one card holding what waits on it, its draft, a board of its beats and its decisions, in that order, with no second place on the page showing the same post. Cards SHALL come in the order of what the user must do, and a post with nothing waiting SHALL fold to its title and status.

#### Scenario: A post with a draft to review

- **WHEN** a post's draft waits for the user's review
- **THEN** its card plays the draft, lists its beats, and ends with the draft's decision
- **AND** no other part of the page shows that post

#### Scenario: A post with nothing waiting

- **WHEN** a served post has nothing waiting on the user
- **THEN** its card shows only its title and status until the user opens it

### Requirement: The board SHALL take a note per beat beside the beat

The board SHALL list the post's beats in order, each with its picture, its words, a way to play the draft from it, and its own note box. A note typed there SHALL be saved at once as a waiting note on that beat, at the paused moment when the draft is paused inside the beat and else at the beat's first frame, with no beat number typed by the user; the draft's review SHALL take it in as it takes in every waiting note.

#### Scenario: A note on beat 3

- **WHEN** the user types "too dark" in beat 3's note box and saves it, then asks for fixes and confirms
- **THEN** `post show` lists "too dark" waiting on beat 3 as soon as it's saved
- **AND** the review records it as a note on beat 3

#### Scenario: Playing from a beat

- **WHEN** the user plays the draft from beat 2
- **THEN** the draft plays from beat 2's first frame

### Requirement: The review page SHALL ask for confirmation in a dialog and report in place

Before the passkey prompt, the page SHALL list every choice of the batch in a dialog that takes the focus and returns it on close. After a submission, the page SHALL report what was recorded, or why nothing was, in a message that stays until dismissed and is announced to screen readers.

#### Scenario: Confirming two choices

- **WHEN** the user has approved a script and asked for fixes on a draft, and presses Review and confirm
- **THEN** a dialog lists both, with the button that asks for the passkey
- **AND** closing it returns the focus to the button that opened it
