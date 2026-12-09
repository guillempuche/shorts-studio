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
