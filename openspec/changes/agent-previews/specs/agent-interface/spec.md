## ADDED Requirements

### Requirement: Previews SHALL show the draft's frames without rendering it

`draft preview --at` SHALL draw the frame on screen at a time, and `--sheet` every beat's middle frame in sheets of at most 12 labelled cells, without rendering the draft, with the draft's own text renderer. Over MCP the result SHALL hold each picture as image content with its path; on the CLI the paths. Pictures SHALL be 540 px wide unless `--full`, and a sheet at most 1.15 megapixels.

#### Scenario: An agent checks one frame

- **WHEN** an MCP client calls `draft_preview` for 12.3 s of a post
- **THEN** the result holds a 540×960 picture of that frame and its path
- **AND** no draft is rendered

#### Scenario: A frame inside a clip beat

- **WHEN** 12.3 s falls in beat 4, which has a clip
- **THEN** the picture shows the clip's frame at that moment, with the text over it

#### Scenario: A time past the end

- **WHEN** `draft preview --at 90` runs on a 66 s post
- **THEN** it exits 2
- **AND** the error names the range 0 to 65.96 s

### Requirement: An operation with a picture SHALL still be defined once

An operation whose output names pictures SHALL be defined once in the operation list, like every other. The MCP server SHALL register it so its result also carries the pictures, keeping the tool's schemas and errors, and `schema show` SHALL describe its output.

#### Scenario: Listing the tools

- **WHEN** an MCP client lists the tools
- **THEN** `draft_preview` is listed with the same parameters as the CLI's `draft preview`

### Requirement: Checks SHALL report problems in one shape

`draft check` and `layout check` SHALL report every problem as one item, with where it is, what is wrong, by how much and in what unit. Captions SHALL be named by their word range and start time, numbered from 0. With problems they SHALL fail with code `problems` and exit 1, listing them in the error; with none they SHALL exit 0.

#### Scenario: A long caption

- **WHEN** the caption of words 41–44, at 12.4 s, is 6 characters over its limit
- **THEN** `draft check --json` lists `{where: "words 41–44 (0:12.4)", what: "too many characters", amount: 6, unit: "characters"}` in `error.problems`
- **AND** it exits 1

#### Scenario: Emoji with ASS

- **WHEN** the hook has 🔥 and `render.text` is `ass`
- **THEN** `draft check` reports the hook's emoji as something ASS can't draw
