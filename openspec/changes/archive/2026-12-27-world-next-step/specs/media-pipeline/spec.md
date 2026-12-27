# Spec Delta

## ADDED Requirements

### Requirement: A still SHALL need only its own beat's world

`cover render` and `draft preview --at` SHALL read only the world of the beat they draw, and SHALL work while another beat's world can't be read; the preview SHALL then say so in `stale` and leave out `inputHash`. When the beat's own world can't be read they SHALL stop, naming its fix. `draft preview --sheet` draws every beat, so it SHALL stop when any world in use can't be read.

#### Scenario: Another beat's world is broken

- **WHEN** beat 3's world is broken and `cover render --beat 0` or `draft preview --at 0:00` runs, beat 0 being in another world
- **THEN** the picture is drawn with beat 0's look
- **AND** the preview's `stale` names the broken world, and it gives no `inputHash`

#### Scenario: Its own world is broken

- **WHEN** beat 3's world is broken and `cover render --beat 3` runs
- **THEN** nothing is drawn, and the error names the world's fix

#### Scenario: A sheet

- **WHEN** beat 3's world is broken and `draft preview --sheet` runs
- **THEN** nothing is drawn, and the error names the world's fix
