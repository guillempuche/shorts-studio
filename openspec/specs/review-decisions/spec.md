# review-decisions Specification

## Purpose

The review page is where the user makes every decision on their posts, from a browser, while an agent runs the CLI; a passkey shows the decision is the user's and not the agent's.

## Requirements

### Requirement: The review page SHALL list every decision waiting on the user

`review serve` SHALL open on an inbox listing, across the posts it serves, each script waiting for approval (with the character and world pictures it would approve), each draft waiting for review, each beat with untried or unjudged attempts, and each rendered carousel waiting for review. Each entry SHALL open its review. An empty inbox SHALL say nothing is waiting.

#### Scenario: A day of three posts

- **WHEN** one post's script waits for approval and another's draft waits for review
- **THEN** the inbox lists both, each with its post, and the third post is not listed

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

### Requirement: The user SHALL hear about someone else's sound before approving the draft

When a waiting draft plays someone else's sound, its card on the review page SHALL say so above the decision, and `post review --decision approve` SHALL print it before asking the user to confirm. Neither SHALL stop the user from approving.

#### Scenario: On the review page

- **WHEN** a draft over a saved reel's sound waits for review
- **THEN** its card says that the video plays someone else's sound, and what to do when posting

#### Scenario: In the terminal

- **WHEN** the user runs `post review --decision approve` on that draft
- **THEN** the same words are printed before the question

### Requirement: The page SHALL take the approval again after a picture or a voice changed

When an approved character picture is gone or changed, a picture of a world in use was added, changed or removed, or a voice's id changed since the script was approved, the page SHALL show that script to approve again, until the video is final. A picture added to a character SHALL NOT count. Neither SHALL a voice missing from the library or a world that can't be read, which an approval doesn't fix. It SHALL compare as the paid runs do, and go once nothing differs.

#### Scenario: A world picture added before the images

- **WHEN** a picture is added to the post's world after the approval, and `image generate` refuses
- **THEN** the page shows the script to approve again, and that approval lets `image generate` run

#### Scenario: Changed back

- **WHEN** the added picture is removed again
- **THEN** the page no longer shows it

#### Scenario: A character left with no picture

- **WHEN** a character's last picture is removed
- **THEN** the page shows why the script can't be approved, and offers no approval

#### Scenario: A world that is gone

- **WHEN** a world's file is removed after the approval
- **THEN** the page doesn't ask to approve again, and still shows the post's other decisions

### Requirement: An approval again SHALL count as waiting only when a step needs it

While the next `image generate` would send a beat that uses the changed pictures, or the voice-over is still to be made, and no draft waits for review or was approved or rejected, the approval again SHALL be a decision like any other. Otherwise the page SHALL offer it as a line at the end of the post's card, and it SHALL NOT count in `review serve`'s `waiting`, the notification, the cards' order or fold, or what the page says is still to decide.

#### Scenario: Every image is made

- **WHEN** a picture is added to a world and every beat in it has its image
- **THEN** `review serve` gives `waiting` 0 for the post, and its card ends with a line to approve again

#### Scenario: A draft waits for review

- **WHEN** a voice changes while a draft waits for review
- **THEN** the draft is the only decision counted, and approving the script again leaves the draft waiting

#### Scenario: Confirmed with another decision

- **WHEN** the user ticks that line and picks an attempt on another beat
- **THEN** one confirmation records both, and names each

#### Scenario: The only image missing was flagged

- **WHEN** the safety checker flagged beat 0's image, every other beat has its image, and a picture is added to the world
- **THEN** `review serve` gives `waiting` 0 for the post, since beat 0 needs a new prompt or a reroll first

### Requirement: The page SHALL say what changed and what approving again leads to

The card SHALL name each character, world and voice that changed, show the pictures and the script without letting them be edited, and name the beats whose images, made or paid for, would need making again, at a new cost. The Mac's prompt SHALL call it approving the script again, by what the server reads in the post.

#### Scenario: Images made with other pictures

- **WHEN** beats 1 and 3 have images made with a world's earlier pictures
- **THEN** the card says that approving again means new images for beats 1 and 3, at a new cost

#### Scenario: A beat with an AI clip that the next one carries on from

- **WHEN** beat 0 shows an AI clip and a character whose approved picture is gone, and beat 1 carries on from its image
- **THEN** the card names beats 0 and 1, since a plain run would make both again

#### Scenario: A beat that carries on from a flagged one

- **WHEN** beat 0's reroll was flagged beside its earlier image, beat 1 carries on from that image, and a picture of beat 0's character is gone
- **THEN** the card names beat 1, since the run after the approval makes beat 0 and then beat 1 again

### Requirement: A pick and an approval that can't both hold SHALL be refused before the user confirms

When one batch approves a post's script and picks an image made with other pictures than that approval takes in, or made in another world than its beat is in, the page SHALL record nothing, before the user is asked to confirm, and say what to do instead. A pick the approval leaves up to date SHALL be recorded with it.

#### Scenario: A pick made with the world's earlier pictures

- **WHEN** a world got a picture, and the user ticks the approval again and picks an image made before it, in either order
- **THEN** nothing is recorded, the Mac's prompt never opens, and the message says to do one of the two

#### Scenario: A pick made in another world

- **WHEN** the user approves the script and picks an image made in another world than its beat is in, in either order
- **THEN** nothing is recorded, the Mac's prompt never opens, and the message says to confirm the image first, then approve the script

### Requirement: The page SHALL take a script's approval only for the text it shows

The page shows script.md, and an approval counts for the text that was saved. When the two differ, or the file can't be read, the page SHALL say so and SHALL NOT record the approval, unless the same batch saves the script's text. The post's other decisions SHALL still be shown.

#### Scenario: The file was edited since it was saved

- **WHEN** script.md is edited by hand and the user approves the script on the page
- **THEN** nothing is recorded, and the page says to have the agent save it again

#### Scenario: The file is gone while a draft waits

- **WHEN** an approved script's file is removed and a draft waits for review
- **THEN** the page still shows the draft to decide on

### Requirement: An open page SHALL notice a changed picture or voice

The page SHALL read a post again when a picture or a world file its script was approved with, or its brand file, is added, replaced, edited or removed, though `post.json` stays as it was. A page started from a shell SHALL use `brand.json` as it is now; one served over MCP SHALL use it as its server's other tools do.

#### Scenario: A picture added while the page is open

- **WHEN** a picture is added to a world while a post in it is shown
- **THEN** that post is read again, and the page shows the script to approve again

### Requirement: Opening the page SHALL lead to waiting for the decision

`review serve` SHALL give, with its address, a `since` and the next step: `review_wait` with that `since` and the post or day it serves, or `since` alone for several posts or a stage. Its note SHALL say to send the user the address first. Beside it, marked `or`, SHALL go `post_show`, for a decision made elsewhere. A wait that runs out SHALL give both, with its own `since`.

#### Scenario: A user quicker than the agent

- **WHEN** an agent calls `review_serve`, the user approves, and the agent then calls the `review_wait` it was given
- **THEN** the wait ends at once with the approval and the post's next steps

#### Scenario: Still deciding

- **WHEN** `review_wait` runs out over MCP
- **THEN** it says `pending`, and its first step is `review_wait` with the same post and the `since` to go on from

#### Scenario: Approved in the terminal instead

- **WHEN** the user runs `script approve` in their terminal while the agent waits, and says so
- **THEN** the step marked `or` is `post_show` with the post, which gives what comes after the approval

#### Scenario: One of today's posts decided

- **WHEN** a wait for today's posts ends with a decision on one of two
- **THEN** it gives that post's next steps, and `review_wait` with the new `since` for the other

#### Scenario: An app that shows a message only when the turn ends

- **WHEN** the agent ends its turn after sending the address, and the user writes back once they decided
- **THEN** the step marked `or` is `post_show`, which gives what they recorded and what comes next

#### Scenario: Two posts at once

- **WHEN** `review_serve` runs with two posts
- **THEN** its first step is `review_wait` with only `since`, and the other is `post_list`

### Requirement: The page SHALL be opened only for posts that exist

`review serve` SHALL fail with `not-found`, serving nothing new, when `--post` names a post that doesn't exist, and SHALL suggest the one meant as other commands do.

#### Scenario: A pasted link

- **WHEN** an agent calls `review_serve` with a link as `post`
- **THEN** it fails with `not-found`, and its step is the tool `post_list`

### Requirement: The inbox SHALL leave out slides already posted

A platform whose carousel is recorded SHALL NOT wait for a review in the inbox, even when its slides changed and were rendered again. The post's card SHALL still show them.

#### Scenario: A slide changed for the other platform

- **WHEN** the carousel is recorded on instagram, a slide changed for TikTok, and both platforms were rendered again
- **THEN** the inbox lists the TikTok slides and not the Instagram ones
