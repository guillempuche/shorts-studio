## RENAMED Requirements

- FROM: `### Requirement: The review page SHALL record decisions only with a passkey signature`
- TO: `### Requirement: The review page SHALL record decisions only once the user confirmed them`

## MODIFIED Requirements

### Requirement: The review page SHALL record decisions only once the user confirmed them

The page SHALL record a batch only with one of two proofs, over its exact text and a one-time nonce under 5 minutes old: an assertion, with user verification, made at the page's own origin by a passkey enrolled and confirmed on this machine; or, with no confirmed passkey, the Mac's own yes. A request without one, with an unknown or unconfirmed passkey, a used or expired nonce, or a signature over other content SHALL record nothing and say so. One proof SHALL cover the whole batch.

#### Scenario: A script approved from the page

- **WHEN** the user approves a script on the page and confirms with their passkey
- **THEN** the script is approved as if `script approve` had run
- **AND** `post.json` records that the approval came from the page, with the passkey's id

#### Scenario: A request without a signature

- **WHEN** a request posts an approval without a passkey assertion while a passkey is enrolled and confirmed
- **THEN** nothing is recorded, the Mac doesn't ask, and the response says a passkey is needed

#### Scenario: A replayed signature

- **WHEN** a request sends again an assertion that was already accepted
- **THEN** nothing is recorded and the response says the confirmation expired

#### Scenario: Several decisions at once

- **WHEN** the user picks attempts on two beats, approves a carousel and confirms once
- **THEN** all three are recorded under one confirmation

### Requirement: The page SHALL edit the script, prompts, hook and captions

The page SHALL edit the script, the hook, beat prompts and caption words, each saved only once confirmed. An edit signed with a passkey SHALL count as the user's: an edited prompt SHALL be approved with it. Confirmed by the Mac, a prompt of an approved script SHALL NOT be edited. Caption edits SHALL be allowed after the draft was approved, which reopens the draft's review. Edits SHALL apply before the decisions of the same batch.

#### Scenario: Rewriting one prompt

- **WHEN** the user rewrites beat 4's prompt on the page and confirms with a passkey
- **THEN** beat 4 has the new prompt, still approved, and its image is out of date

#### Scenario: A prompt already approved, confirmed by the Mac

- **WHEN** a request edits beat 4's prompt of an approved script with no passkey enrolled
- **THEN** it is refused before the Mac asks

### Requirement: The page SHALL refuse edits to a post that changed since it was shown

Each item of a batch SHALL carry the version the user chose it on: everything the script's approval records, the draft's hash, the carousel's render, or the attempt and the beat's current image. When any changed since, an item's own checks fail, or a post's lock stays held, the page SHALL record nothing from that batch and show what changed. A choice made on another version SHALL be dropped, also after a reload, and the page SHALL say so; text the user typed SHALL stay.

#### Scenario: The agent rendered while the user was choosing

- **WHEN** the user submits a draft review after the agent rendered a new draft
- **THEN** nothing is recorded and the page shows the new draft with the user's notes kept
- **AND** the review itself is to be chosen again

#### Scenario: The audio changed while the user confirmed

- **WHEN** the user approves a script and the agent imports another audio, or makes a beat continue from the one before, before the confirmation is recorded
- **THEN** nothing is recorded, and the page says the audio or the script changed

#### Scenario: The script changed after the tick

- **WHEN** the user ticked Approve and the agent then saves another script
- **THEN** the tick is gone, and the page says the script changed since they chose

### Requirement: The page SHALL fall back to the terminal command

When neither a passkey nor the Mac can confirm, the page SHALL record nothing, say why in one message, and show the terminal command that records the same decision. That is so when `review.pageDecisions` is off; when a passkey is enrolled but the browser can't use it or the page was opened at `127.0.0.1`; and when no passkey is enrolled and the computer can't ask (not a Mac, over SSH, no login password, the prompt switched off).

#### Scenario: A browser with no passkey

- **WHEN** the user approves a script on a computer that can't ask, with no passkey enrolled
- **THEN** nothing is recorded and the page shows `script approve --post <slug>` and `review passkey add`

#### Scenario: A Mac with no passkey

- **WHEN** the user opens the page on a Mac with no passkey enrolled, at `localhost` or `127.0.0.1`
- **THEN** the page says to use Touch ID or the Mac's password, and names no terminal command for it

### Requirement: The review page SHALL ask for confirmation in a dialog and report in place

Before the user confirms several choices, or one that takes in waiting notes, the page SHALL list them in a dialog that takes the focus and returns it on close. When the Mac confirms a single choice, the button SHALL ask at once: the Mac's prompt says what it records. After a submission, the page SHALL report what was recorded, or why nothing was, in a message announced to screen readers; once recorded, it SHALL send the user back to their chat.

#### Scenario: Confirming two choices

- **WHEN** the user has approved a script and asked for fixes on a draft, and presses Review and confirm
- **THEN** a dialog lists both, with the button that asks for the confirmation
- **AND** closing it returns the focus to the button that opened it

#### Scenario: One choice on a Mac

- **WHEN** the user ticks Approve on a script, with no passkey enrolled, and presses the bar's button
- **THEN** the Mac asks, with no dialog before it
- **AND** once they confirm, the page says it's recorded and to go back to the chat

#### Scenario: Reading how it ended

- **WHEN** a confirmation is recorded, or refused
- **THEN** the message names each post by its title, as the Mac's prompt does
- **AND** "Recorded" closes by itself, and the bar still says so, while a refusal says what to do next and stays until the user dismisses it

#### Scenario: Something still waits after a confirmation

- **WHEN** the user saves only an edit, picks a look, or decides on one platform's slides, and the script or other slides of that post still wait
- **THEN** the page says what still waits instead of sending them back to the chat at once, and says an edit isn't an approval
- **AND** the message stays until they dismiss it or confirm again

### Requirement: The page SHALL offer the looks a post was drawn in

When a post has offers and no look picked, the inbox SHALL list it once as waiting for a look, not its offers as beat 0's unjudged attempts. Its review SHALL show the offers side by side with each world's name and cost. Picking one SHALL be a decision confirmed like any other, and SHALL set the post's world.

#### Scenario: Offers in the inbox

- **WHEN** a post has three offers on beat 0 and no look picked
- **THEN** the inbox has one entry for that post, waiting for a look, and no entry for beat 0's attempts

#### Scenario: Picking a look

- **WHEN** the user taps the `dream` offer and confirms with Touch ID
- **THEN** the post's world is `dream`, recorded as the user's decision from the page

#### Scenario: Picking without a signature

- **WHEN** a request picks a look and neither a passkey nor the Mac confirms it
- **THEN** it is refused like any unconfirmed batch, and the post's world doesn't change

## ADDED Requirements

### Requirement: The page SHALL judge and record a post with its own brand

What the page lists for a post, the version it shows, its checks and what it records SHALL use the brand profile the post records, as the terminal commands do, or brand.json when it records none. When that profile is gone, the page SHALL still show the post, and SHALL refuse every decision on it, before the Mac asks, naming the missing file.

#### Scenario: Approving a voice of another brand

- **WHEN** a post of brand `north` names a voice that brand.json has too, and the user approves its script on the page
- **THEN** the approval holds `north`'s voice, and `audio voice` takes it

#### Scenario: The brand is gone

- **WHEN** the user approves a post whose brand profile was removed
- **THEN** nothing is recorded, the Mac doesn't ask, and the page names the file to restore

### Requirement: The Mac SHALL confirm only with its owner's yes

With no confirmed passkey, the server SHALL ask macOS to check the Mac's owner (Touch ID, a paired Apple Watch or the login password). Only a yes given in time SHALL count: a cancel, a wrong password, a timeout or an error SHALL record nothing, with no other question in its place. Each prompt SHALL be a new check. A passkeys file that can't be read SHALL count as having a passkey. No setting or variable SHALL give a yes; `SHORTS_NO_OWNER_PROMPT` SHALL only turn the prompt off.

#### Scenario: Cancelled

- **WHEN** the user presses Cancel in the Mac's prompt
- **THEN** nothing is recorded, their choices stay, and the page says so

#### Scenario: The program that asks crashes

- **WHEN** the program ends without an answer of its own
- **THEN** nothing is recorded, and the page says the program doesn't run, not that the user cancelled

#### Scenario: An unreadable passkeys file

- **WHEN** `passkeys.json` exists and can't be read
- **THEN** the Mac doesn't ask, and nothing is recorded

### Requirement: The Mac's prompt SHALL say what it records

The prompt's words SHALL come from the batch the server will record, not from the page: each kind of item in its own words, posts by the name their card shows, and an edit said together with the approval it comes with. Names SHALL be quoted and shortened, with the slug beside a name any two posts share. Everything that can be checked SHALL be checked before the Mac asks, and the versions again after it.

#### Scenario: A script edited and approved

- **WHEN** the user rewrites a script, ticks Approve and confirms
- **THEN** the prompt names both the changes and the approval

#### Scenario: Many edits and one approval

- **WHEN** the user changes prompts on two posts and approves the script of one
- **THEN** the prompt says which post's script is approved, however many edits there are

#### Scenario: More than is read at once

- **WHEN** the words would run past 260 characters
- **THEN** each post's edits are counted, and every decision still stands beside its own post
- **AND** only a batch that decides more than three posts counts its decisions too

#### Scenario: A prompt changed together with a pick

- **WHEN** the user goes back to a beat's earlier prompt and picks the picture made from it, in one batch
- **THEN** the pick is checked against the prompt the batch gives the beat, and both are recorded

#### Scenario: The post changes while the Mac asks

- **WHEN** the agent saves another script while the prompt is open and the user then says yes
- **THEN** nothing is recorded, and the page says the script changed

### Requirement: Only one prompt SHALL be open for a person on a Mac

Across every server of one account, one prompt SHALL be open at a time. Another request SHALL close it, refuse both, and keep prompts closed for 10 seconds, also when that request is refused before the Mac asks; only the same press sent twice SHALL leave it open. After three prompts in a row without a yes, the server SHALL refuse new ones for one minute, then count again from none. A lock left by a crash, a damaged file or a clock set back SHALL NOT keep the user out for longer.

#### Scenario: Two requests at once

- **WHEN** a second program asks while the user's prompt is open
- **THEN** the prompt closes, neither batch is recorded, and the page says something else asked too

#### Scenario: A press that is refused

- **WHEN** another program's prompt is open and the user presses the button on a page whose confirmation has expired
- **THEN** that prompt closes, so the user never answers it thinking it's theirs

#### Scenario: Asking again and again

- **WHEN** three prompts in a row are cancelled
- **THEN** the next request within a minute is refused without a prompt, from any server

### Requirement: The page SHALL warn about a prompt it didn't start

While a prompt is open that this page didn't start, whichever server asked, the page SHALL say that something else is asking the Mac to approve, with the prompt's words, and to press Cancel if that wasn't them. No log SHALL hold the prompt's words.

#### Scenario: A prompt from elsewhere

- **WHEN** another program makes the Mac ask while the page is open
- **THEN** the page shows the warning until that prompt closes

#### Scenario: The same words again

- **WHEN** another program's prompt opens right after the user's own closed, with the same words
- **THEN** the page shows the warning

### Requirement: No prompt SHALL outlive its server

Closing the tab or stopping the server SHALL close the prompt, and a prompt whose server was killed SHALL close by itself. A yes that comes after either, or after two minutes by the clock, SHALL record nothing.

#### Scenario: The server is killed

- **WHEN** the server is killed while its prompt is open
- **THEN** the prompt closes by itself and nothing is recorded

### Requirement: The passkey page SHALL say what it's for and how it ended

The page `review passkey add` opens SHALL say what the person gets, show its two steps (create the passkey, then answer the terminal's question), and say whether the passkey was kept. It SHALL tell them to confirm only when the passkey taken in is its own. It SHALL learn only the outcome, with its own one-time code; nothing it sends SHALL keep a passkey. When the browser refuses, it SHALL say what to do instead: on a Mac with no passkey, that the review page works without one.

#### Scenario: Kept

- **WHEN** the user creates the passkey and confirms it in the terminal's question
- **THEN** the page says it's all set and the tab can be closed

#### Scenario: A passkey from elsewhere

- **WHEN** another program used the page's code first
- **THEN** the page says to press Cancel in the question that opened

#### Scenario: A password manager that can't save it

- **WHEN** the browser refuses to make the passkey on a Mac with none enrolled
- **THEN** the page says that no passkey is needed there, and that the review page asks for Touch ID or the password
