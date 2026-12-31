# review-decisions Delta

## ADDED Requirements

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

While a beat still needs an image that uses the changed pictures, or the voice-over is still to be made, and no draft waits for review or was approved or rejected, the approval again SHALL be a decision like any other. Otherwise the page SHALL offer it as a line at the end of the post's card, and it SHALL NOT count in `review serve`'s `waiting`, the notification, the cards' order or fold, or what the page says is still to decide.

#### Scenario: Every image is made

- **WHEN** a picture is added to a world and every beat in it has its image
- **THEN** `review serve` gives `waiting` 0 for the post, and its card ends with a line to approve again

#### Scenario: A draft waits for review

- **WHEN** a voice changes while a draft waits for review
- **THEN** the draft is the only decision counted, and approving the script again leaves the draft waiting

#### Scenario: Confirmed with another decision

- **WHEN** the user ticks that line and picks an attempt on another beat
- **THEN** one confirmation records both, and names each

### Requirement: The page SHALL say what changed and what approving again leads to

The card SHALL name each character, world and voice that changed, show the pictures and the script without letting them be edited, and name the beats whose images, made or paid for, would need making again, at a new cost. The Mac's prompt SHALL call it approving the script again, by what the server reads in the post.

#### Scenario: Images made with other pictures

- **WHEN** beats 1 and 3 have images made with a world's earlier pictures
- **THEN** the card says that approving again means new images for beats 1 and 3, at a new cost

#### Scenario: A beat with an AI clip that the next one carries on from

- **WHEN** beat 0 shows an AI clip and a character whose approved picture is gone, and beat 1 carries on from its image
- **THEN** the card names beats 0 and 1, since a plain run would make both again

### Requirement: A pick and an approval that can't both hold SHALL be refused before the user confirms

When one batch approves a post's script and picks an image made with other pictures than that approval takes in, the page SHALL record nothing, before the user is asked to confirm, and say to do one of the two. A pick the approval leaves up to date SHALL be recorded with it.

#### Scenario: A pick made with the world's earlier pictures

- **WHEN** a world got a picture, and the user ticks the approval again and picks an image made before it, in either order
- **THEN** nothing is recorded, the Mac's prompt never opens, and the message says to do one of the two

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
