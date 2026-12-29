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

### Requirement: The review page SHALL show a board of the post's beats

For each beat the page SHALL show its words on screen, its moment and motion, its world, its reference pictures (and the beat it continues from), every attempt with the current one marked, and its frame in the draft when one is rendered. It SHALL update itself like the rest of the page and SHALL write nothing but notes and signed decisions.

#### Scenario: A beat with two attempts

- **WHEN** beat 3 has two attempts and the second is current
- **THEN** the board shows both images under beat 3, the second marked as current

#### Scenario: The agent makes beat 4 again

- **WHEN** `image generate` makes beat 4 while the board is open
- **THEN** the new attempt appears under beat 4 without reloading the page

### Requirement: The board SHALL speak the post's mode

On a storyteller post the board SHALL name moments, motion and continuity in plain words and keep model names, seeds and hashes out of view. On creator and explorer posts it SHALL use the CLI's own words and show the model and cost of each attempt.

#### Scenario: The same beat in two modes

- **WHEN** beat 0 is a `hook` with `push-slow` and is shown on a storyteller post and on a creator post
- **THEN** the storyteller board says "opening" and "slow zoom in", and the creator board says `hook` and `push-slow` with the model and cost

### Requirement: The page SHALL offer the looks a post was drawn in

When a post has offers and no look picked, the inbox SHALL list it once as waiting for a look, not its offers as beat 0's unjudged attempts. Its review SHALL show the offers side by side with each world's name and cost. Picking one SHALL be a decision signed with the passkey, and SHALL set the post's world.

#### Scenario: Offers in the inbox

- **WHEN** a post has three offers on beat 0 and no look picked
- **THEN** the inbox has one entry for that post, waiting for a look, and no entry for beat 0's attempts

#### Scenario: Picking a look

- **WHEN** the user taps the `dream` offer and confirms with Touch ID
- **THEN** the post's world is `dream`, recorded as the user's decision from the page

#### Scenario: Picking without a signature

- **WHEN** a request picks a look without a passkey assertion
- **THEN** it is refused like any unsigned batch, and the post's world doesn't change

### Requirement: The page SHALL reload only the posts that changed

When the server reports that a post changed, the page SHALL read that post again and leave the others as they are; a post that is gone SHALL leave the page. When the page connects or reconnects, it SHALL read every post, since nothing is reported while it is away. Choices the user made but hasn't signed SHALL survive a reload of the browser page, except those whose decision is no longer waiting.

#### Scenario: An attempt made while the board is open

- **WHEN** `image generate` records an attempt on one post while the page shows five
- **THEN** the page reads that one post again, and the other four aren't read

#### Scenario: Reloading the browser page

- **WHEN** the user picked an attempt without signing yet and reloads the page
- **THEN** the pick is still chosen, and goes into the next signed batch

### Requirement: Stopping SHALL leave a batch whole

When the program serving the review page stops while a batch is being recorded, by Ctrl-C, SIGTERM or its MCP client closing, it SHALL finish recording that batch, its event included, before it exits. A batch whose event can't be written SHALL leave every post as it was. When the page gets no answer to a batch, it SHALL say the choices may be recorded or not.

#### Scenario: Stopped while recording

- **WHEN** the program gets SIGTERM after a batch's first write and before its event
- **THEN** every choice of the batch and its event are recorded, and the program then exits

#### Scenario: The event can't be written

- **WHEN** `events.jsonl` can't be read or written while a batch is recorded
- **THEN** the page says nothing was recorded, and the posts hold none of the batch

#### Scenario: The answer doesn't arrive

- **WHEN** the program stops before the page gets its answer to a batch
- **THEN** the page doesn't say that nothing was recorded

### Requirement: The page SHALL end with the program that serves it

A review page started over MCP SHALL close when its MCP client closes the connection, and the program SHALL then exit.

#### Scenario: The chat app closes

- **WHEN** an agent has started the page with `review_serve` and the chat app closes
- **THEN** the program exits, and the page's address answers no more
