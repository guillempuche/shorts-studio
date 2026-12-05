## ADDED Requirements

### Requirement: Every attempt SHALL be recorded

Each image a beat gets, generated, rerolled, tried, imported or fetched from a saved request, SHALL add one line to the post's `history.jsonl`, under the post's lock. The line SHALL hold the provider, model, prompt, seed, brand style, cost, file and, when given, the experiment. Lines SHALL never be changed or removed. A generated attempt's id SHALL come from its request's reservation, so fetching that request again records the same attempt.

#### Scenario: A rerolled image

- **WHEN** beat 3 is rerolled twice
- **THEN** `history.jsonl` holds three lines for beat 3, each with its own seed and file

#### Scenario: A saved request the run no longer needs

- **WHEN** a run fetches a saved request for beat 3 whose image the beat no longer needs
- **THEN** the image is kept in its own file, with its line in `history.jsonl`
- **AND** beat 3's image is unchanged

#### Scenario: Lines repeated by a merge

- **WHEN** a line-by-line merge leaves the same attempt's line twice
- **THEN** it counts as one attempt

### Requirement: An attempt's file SHALL never move

Each attempt's image SHALL be written to a file of its own (`images/beat-03-<id>.jpg`), which no later attempt writes over and no command moves. `post.json` SHALL name the beat's current attempt by its id.

#### Scenario: Rerolling keeps the earlier image

- **WHEN** beat 3 is rerolled
- **THEN** the earlier image's file is still there, at the path its line names

### Requirement: Images made before history SHALL be recorded when replaced

A post made before attempts were recorded SHALL read as it is, with no migration. The first time a beat's image without an attempt id is replaced, the same write SHALL add a line for it, marked as made before history, with its cost unknown.

#### Scenario: Rerolling an older post

- **WHEN** beat 3 of a post from an earlier version is rerolled
- **THEN** `history.jsonl` holds a line for its earlier image, marked as made before history, then one for the new image

### Requirement: Archiving SHALL remove only the attempts that weren't kept

An attempt SHALL count as kept when the user picked it and didn't reject it later, or when it's the current image of a post whose draft the user approved, finished or published. `post archive` SHALL delete the files of attempts that aren't kept and that no beat shows, and SHALL keep `history.jsonl`. It SHALL refuse with `conflict` while a beat's request is paid for and not fetched, naming the free fetch.

#### Scenario: Archiving

- **WHEN** a post with three attempts for beat 3 is archived
- **THEN** only the image beat 3 shows remains
- **AND** `history.jsonl` still lists all three

#### Scenario: A pick that was replaced later

- **WHEN** the user picked an attempt, beat 3 was rerolled since, and the post is archived
- **THEN** the picked attempt's file stays

#### Scenario: An image paid for and not fetched

- **WHEN** `post archive` runs while beat 3's request is saved and not fetched
- **THEN** it fails with `conflict`, naming the command that fetches it at no cost
- **AND** the post isn't archived

### Requirement: Models SHALL be tried side by side without replacing

With `--try`, `image generate` SHALL make one attempt per model listed in `--model`, from the same prompt and seed (the beat's next seed with `--reroll`), and SHALL leave the beat's image and seed as they are. Each attempt SHALL reserve its own cost and get its own line. A model whose image for that prompt and seed is the beat's, or is in its history with its file, SHALL be skipped at no cost. Several models without `--try` SHALL be a usage error.

#### Scenario: Two models for one beat

- **WHEN** `image generate --beat 3 --model flux-schnell,flux-dev --try` runs
- **THEN** beat 3 gets two new attempts, one per model, from the same prompt
- **AND** its current image is unchanged

#### Scenario: The same try again

- **WHEN** the same `--try` runs a second time
- **THEN** nothing is sent or reserved

### Requirement: Verdicts SHALL be the user's

`attempt pick` and `attempt reject` SHALL be CLI-only and SHALL refuse an archived post. Each SHALL add a verdict line to `history.jsonl` that names the attempt. `attempt pick` SHALL also make that attempt the beat's image, with its seed, and `image generate` SHALL keep a picked image unless the beat is rerolled or its prompt changes. `attempt report --by model` SHALL count attempts, kept attempts and cost per kept attempt, for each job and model.

#### Scenario: Picking the flux-dev attempt

- **WHEN** the user picks beat 3's flux-dev attempt
- **THEN** it becomes beat 3's image
- **AND** `attempt report --by model` counts one kept attempt for flux-dev

#### Scenario: An agent's tools

- **WHEN** an MCP client lists the tools
- **THEN** no tool records a verdict

### Requirement: A pick SHALL need the beat as the attempt was made for it

`attempt pick` SHALL refuse with `conflict` an attempt made from another prompt than the beat has now, since that image would need the user's approval of that prompt again, and a beat whose request is paid for and not fetched. It SHALL refuse with `not-found` an attempt whose file is gone, naming how to make it again.

#### Scenario: An attempt from an earlier prompt

- **WHEN** the user picks an attempt made before beat 3's prompt changed
- **THEN** it fails with `conflict`, naming both prompts
- **AND** beat 3's image is unchanged
