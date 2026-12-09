## Purpose

The review page is where the user makes every decision on their posts, from a browser, while an agent runs the CLI; a passkey shows the decision is the user's and not the agent's.

## ADDED Requirements

### Requirement: The review page SHALL list every decision waiting on the user

`review serve` SHALL open on an inbox listing, across the posts it serves, each script waiting for approval, each draft waiting for review, each beat with untried or unjudged attempts, and each rendered carousel waiting for review. Each entry SHALL open its review. An empty inbox SHALL say nothing is waiting.

#### Scenario: A day of three posts

- **WHEN** one post's script waits for approval and another's draft waits for review
- **THEN** the inbox lists both, each with its post, and the third post is not listed

### Requirement: The review page SHALL record decisions only with a passkey signature

The page SHALL record a decision or edit only with a valid passkey assertion over that batch, made with a passkey enrolled on this machine. A request without one, with an unknown passkey, or with a signature over other content SHALL record nothing and say so. One assertion SHALL cover every decision and edit submitted together.

#### Scenario: A script approved from the page

- **WHEN** the user approves a script on the page and confirms with Touch ID
- **THEN** the script is approved as if `script approve` had run
- **AND** `post.json` records that the approval came from the page, with the passkey's id

#### Scenario: A request without a signature

- **WHEN** a request posts an approval to the page without a passkey assertion
- **THEN** nothing is recorded and the response says a passkey is needed

#### Scenario: Several decisions at once

- **WHEN** the user picks attempts on two beats, approves a carousel and confirms once
- **THEN** all three are recorded under one signature

### Requirement: A passkey SHALL be enrolled only from the user's terminal

`review passkey add` SHALL be CLI-only and SHALL refuse with `needs-approval`, enrolling nothing, when stdin isn't an interactive terminal or an agent's marker is set. It SHALL open the page's enrolment in the browser with a one-time code that expires after 5 minutes. `review passkey list` and `review passkey remove` SHALL show and drop enrolled passkeys.

#### Scenario: An agent tries to enrol

- **WHEN** `review passkey add` runs with stdin that isn't a terminal
- **THEN** no passkey is enrolled and it exits 3 with `needs-approval`

#### Scenario: Enrolment from the page alone

- **WHEN** a request reaches the enrolment endpoint without a live one-time code
- **THEN** nothing is enrolled

### Requirement: The page SHALL edit the script, prompts, hook and captions

The page SHALL edit the script, the hook, beat prompts and caption words, each saved only under a signature. A signed edit SHALL count as the user's: an edited prompt SHALL be approved with it, and caption edits SHALL be allowed after the draft was approved.

#### Scenario: Rewriting one prompt

- **WHEN** the user rewrites beat 4's prompt on the page and confirms with a passkey
- **THEN** beat 4 has the new prompt, still approved, and its image is out of date

### Requirement: The page SHALL refuse edits to a post that changed since it was shown

Each submitted batch SHALL carry the post's version it was made on. When the post changed since, or the post's lock is held, the page SHALL record nothing from that batch, show what changed, and keep the user's choices to submit again.

#### Scenario: The agent rendered while the user was choosing

- **WHEN** the user submits a draft review after the agent rendered a new draft
- **THEN** nothing is recorded and the page shows the new draft with the user's notes kept

### Requirement: The page SHALL fall back to the terminal command

When no passkey is enrolled for this browser, or the browser can't make an assertion, the page SHALL record nothing and SHALL show the terminal command that records the same decision.

#### Scenario: A browser with no passkey

- **WHEN** the user approves a script in a browser with no enrolled passkey
- **THEN** nothing is recorded and the page shows `script approve --post <slug>` and `review passkey add`

### Requirement: An agent SHALL be able to start the page but never decide

`review serve` SHALL run from an agent's shell and over MCP, and SHALL print its address. It SHALL listen only on 127.0.0.1, require the token in its address, reject a `Host` other than its own, and serve only the selected posts' files. No MCP tool SHALL record a decision.

#### Scenario: The agent hands over a link

- **WHEN** an agent runs `review serve --day today --json`
- **THEN** the result holds the page's address and the inbox's count of waiting decisions

### Requirement: The agent SHALL learn when the user has submitted

`review wait` SHALL block until the user submits on the page, then print the decisions, edits and notes recorded, with the posts' next steps. Each submission SHALL also show a desktop notification where the system offers one, and SHALL be saved in the post so `post show` lists it whether or not anything waited.

#### Scenario: An agent waiting in the background

- **WHEN** an agent runs `review wait --post demo` and the user then asks for fixes on beats 2 and 5
- **THEN** `review wait` ends with the fix decision and both notes, naming their beats
