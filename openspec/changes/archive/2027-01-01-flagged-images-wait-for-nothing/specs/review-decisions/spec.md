## MODIFIED Requirements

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
