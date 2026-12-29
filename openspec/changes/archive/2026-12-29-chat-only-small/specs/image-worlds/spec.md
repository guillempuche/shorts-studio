# Spec Delta

## ADDED Requirements

### Requirement: A sample run SHALL draw only the scenes it names

`world sample --scene <n>[,<n>…]` SHALL limit the run to those test scenes of every world named, numbered from 0 as in its results and picture labels. A scene left out SHALL NOT be drawn, paid for, counted in the estimate or listed as planned or missing. Every command the run suggests to sample again SHALL name the same scenes and model, and after a reroll only the scenes not redrawn yet. Without `--scene`, every scene is in the run.

#### Scenario: One scene of a world

- **WHEN** `cartoon` has 2 test scenes and `world sample --name cartoon --scene 0 --dry-run` runs
- **THEN** it plans and estimates scene 0 alone
- **AND** its next step is the real run, with `scene` `0` and `yes`

#### Scenario: The same scene of several worlds

- **WHEN** `world sample --name daylight,dream --scene 1 --yes` runs
- **THEN** scene 1 is drawn in each world, and the results and labels say scene 1

#### Scenario: Drawing one scene again

- **WHEN** both scenes of `cartoon` are drawn and `world sample --name cartoon --scene 1 --reroll --yes` runs
- **THEN** only scene 1 is drawn again, with a seed none of its samples used
- **AND** scene 0's picture is kept, and comes back when it's sampled

#### Scenario: A run that couldn't send

- **WHEN** a run limited to scene 0 gets no answer to its request
- **THEN** the command its error gives to run again names scene 0, and the model and `--reroll` if they were given

### Requirement: A paid picture of a scene left out SHALL be named

A request already sent for a scene that `--scene` leaves out SHALL stay saved, not fetched. The dry run and the result SHALL say that its picture is paid for and waiting, with the call that fetches it at no cost.

#### Scenario: A request waiting for a scene left out

- **WHEN** scene 1's request was sent and not fetched, and `world sample --name cartoon --scene 0` runs
- **THEN** scene 1's request isn't fetched, and the result says its picture is paid for and waiting
- **AND** `nextSteps` holds `world_sample` with `scene` `1`, which fetches it at no cost

### Requirement: A scene a world doesn't have SHALL be refused

A `--scene` value that isn't the number of a test scene of every world named SHALL fail with `usage` before anything is reserved or sent, saying which scenes each world named has, with their numbers and texts. Its `nextSteps` SHALL hold a dry run for each world, with the scenes left to fill in where the world lacks one.

#### Scenario: Counting from one

- **WHEN** `dream` has one test scene and a client calls `world_sample` with `{ name: "dream", scene: "1" }`
- **THEN** it fails with `usage`, naming scene 0 and its text, and nothing is spent

#### Scenario: One of the worlds has fewer scenes

- **WHEN** `daylight` has 2 scenes, `dream` has 1, and `world sample --name daylight,dream --scene 1 --yes` runs
- **THEN** it fails naming `dream` and its scene, and `daylight` isn't drawn either
- **AND** its steps are a dry run of `daylight` with scene 1, and one of `dream` alone with the scene to fill in

#### Scenario: Not a scene number

- **WHEN** `--scene` gets `dog park`, `1.5`, `-1` or an empty value
- **THEN** it exits 2 and nothing is reserved or sent

## MODIFIED Requirements

### Requirement: A world SHALL be sampled on its own test scenes

`world sample --name <a>[,<b>…]` SHALL draw each world's test scenes, or those `--scene` names, spend under `worlds/<name>` through the ledger and every cap like `image generate`, take `--dry-run`, and keep its images in `worlds/<name>/samples/` with their model, seed and cost. The next run with that scene SHALL fetch a request sent and not yet fetched, and skip a scene already sampled with the same inputs unless `--reroll`. A world without test scenes SHALL be refused.

#### Scenario: Comparing two worlds before using them

- **WHEN** `world sample --name daylight,dream --dry-run` runs and each has 2 test scenes
- **THEN** it estimates 4 images and spends nothing

#### Scenario: Interrupted after sending

- **WHEN** a sample run stops after its request was sent and runs again
- **THEN** it fetches that image and reserves nothing new for it

#### Scenario: A world without test scenes

- **WHEN** a client calls `world_sample` on a world that has none
- **THEN** it fails with `usage`, and its step is `world_add` with that world's name and its scenes to fill in
