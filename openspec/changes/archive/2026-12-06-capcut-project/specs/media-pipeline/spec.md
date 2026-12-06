## ADDED Requirements

### Requirement: A CapCut project file SHALL be an experiment beside the plain export

`capcut export` SHALL write a CapCut desktop project only when its experiment flag (`--project`) is given, next to the plain export, which it SHALL always write too. A project file that can't be written SHALL be reported, and SHALL NOT fail the export.

#### Scenario: Without the flag

- **WHEN** `capcut export` runs without `--project`
- **THEN** no project is written, and the result says nothing of one

#### Scenario: The experiment fails

- **WHEN** `capcut export` runs with the experiment flag and the project file can't be written
- **THEN** the clips, audio, captions and README are written
- **AND** the result says why there is no project file
- **AND** nothing is left of a half-written project

### Requirement: The CapCut project SHALL hold the export's timeline

The project SHALL hold every beat's clip in order, the audio and music each on a track from 0, and the captions as text. When the export has the text overlay, it SHALL go on a track above the clips, with the captions hidden under it. Each export SHALL name its project after the post and the time, so a new one never replaces a project the user already copied into CapCut.

#### Scenario: With the flag

- **WHEN** `capcut export` runs with `--project`
- **THEN** the clips, audio, captions, clean draft and README are written
- **AND** `capcut/project/<slug>-<yyyymmdd-hhmmss>/` holds the project, its media at their absolute paths in the export
- **AND** the README's first step says how to copy it into CapCut's projects folder

### Requirement: The CapCut project SHALL warn about another CapCut version

When the installed CapCut desktop is another release than the one the project is written for, the result SHALL warn, and the project SHALL still be written.

#### Scenario: Another CapCut version is installed

- **WHEN** `capcut export --project` runs where the installed CapCut desktop is another release than the one the project is written for
- **THEN** the project is written
- **AND** the result warns, naming both versions and the plain export as the way back
