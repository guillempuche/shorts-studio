## MODIFIED Requirements

### Requirement: A pick and an approval that can't both hold SHALL be refused before the user confirms

When one batch approves a post's script and picks an image made with other pictures than that approval takes in, or made in another world than its beat is in, the page SHALL record nothing, before the user is asked to confirm, and say what to do instead. A pick the approval leaves up to date SHALL be recorded with it.

#### Scenario: A pick made with the world's earlier pictures

- **WHEN** a world got a picture, and the user ticks the approval again and picks an image made before it, in either order
- **THEN** nothing is recorded, the Mac's prompt never opens, and the message says to do one of the two

#### Scenario: A pick made in another world

- **WHEN** the user approves the script and picks an image made in another world than its beat is in, in either order
- **THEN** nothing is recorded, the Mac's prompt never opens, and the message says to confirm the image first, then approve the script
