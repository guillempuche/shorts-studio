## ADDED Requirements

### Requirement: The draft SHALL follow each beat's world hints

A beat's world MAY set a motion speed (0.5 to 2 times its moment's speed), a colour grade and grain or glow from fixed lists, and a cut into its beats (hard cut, crossfade, dip to white). The draft SHALL apply them to that beat only. A beat with no world, or a world without hints, SHALL render as before. A beat SHALL still never move past its image's edges.

#### Scenario: A slower world

- **WHEN** a beat's moment is `setup` and its world sets motion speed 0.5
- **THEN** the beat moves at half the speed `setup` gives

#### Scenario: Cutting into another world

- **WHEN** beat 4 is in a world that cuts with a crossfade and beat 3 is in another world
- **THEN** the draft crossfades from beat 3 into beat 4, and the beats' start times don't move

#### Scenario: No hints

- **WHEN** no beat has a world with hints
- **THEN** the draft's frames are the same as before this change

### Requirement: The CapCut export SHALL keep each beat's world look

`capcut export` SHALL carry each beat's grade and cut as CapCut filters and transitions where CapCut has a match, and SHALL list in `capcut/README.txt` the beats whose look it couldn't carry.

#### Scenario: A grade CapCut doesn't have

- **WHEN** a beat's world uses a grade with no CapCut match
- **THEN** the export still succeeds and its README names that beat and grade

### Requirement: A world's draft hints SHALL be part of the draft's own inputs

A world MAY hold a motion speed, a grade, grain, glow and a cut, and the World schema SHALL refuse other values. The hints each beat resolves to SHALL join the draft's own inputs, so a change to them makes the draft out of date, needs a new review, and stops exports until then, while its images stay current.

#### Scenario: A new grade after review

- **WHEN** the grade of the post's world changes after the draft was approved
- **THEN** the draft is out of date, the post waits for a new render and review, and its images are not out of date
