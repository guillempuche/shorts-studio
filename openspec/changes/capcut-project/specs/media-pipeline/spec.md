## ADDED Requirements

### Requirement: A CapCut project file SHALL be an experiment beside the plain export

`capcut export` SHALL write a CapCut desktop project only when its experiment flag is given, next to the plain export, which it SHALL always write too. A project file that can't be written SHALL be reported, and SHALL NOT fail the export.

#### Scenario: The experiment fails

- **WHEN** `capcut export` runs with the experiment flag and the project file can't be written
- **THEN** the clips, audio, captions and README are written
- **AND** the result says why there is no project file
