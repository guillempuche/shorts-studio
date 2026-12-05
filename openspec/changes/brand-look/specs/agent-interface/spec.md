## ADDED Requirements

### Requirement: Adding fonts SHALL stay on the CLI

`font add` SHALL be CLI-only, with `--file` and with `--google`, since the brand's fonts change how every draft looks. `font add --google` SHALL download every asked weight of the family into the data folder's `fonts/`, adding all of them or none. Nothing else SHALL download fonts. `font list` SHALL be on the CLI and MCP.

#### Scenario: An agent over MCP

- **WHEN** an MCP client lists the tools
- **THEN** there is no tool that adds or downloads fonts
- **AND** `font_list` is there

#### Scenario: The network drops halfway

- **WHEN** the download of a family stops after two of its four weights
- **THEN** `font add` exits 1
- **AND** `fonts/` has no partial file

### Requirement: Adding a font SHALL keep fonts/ consistent

`font add --file` SHALL refuse a file that isn't a static TrueType or OpenType font (a WOFF web font, a collection or a variable font is refused, each with what to use instead), and SHALL refuse a family, weight and style that `fonts/` already has unless `--replace` is given. Files are written under `fonts.lock`, to a temporary name and renamed, so no reader sees half a file.

#### Scenario: The same weight twice

- **WHEN** `fonts/` has Lora 700 and another Lora 700 file is added without `--replace`
- **THEN** `font add` exits 2
- **AND** the error names the file already there

### Requirement: The setup check SHALL name missing fonts

`doctor` SHALL fail with code `missing-tool` when `brand.json` names a font family that isn't in `fonts/` or shipped, naming the family and how to add it. It SHALL warn about files in `fonts/` it doesn't use, and a caption family with no bold face. With `render.text` set to `ass`, it SHALL fail when libass draws the caption family from anywhere but its file.

#### Scenario: An old caption setting

- **WHEN** `config.json` still has `captions.font`
- **THEN** `doctor` reports it as a setting that moved to brand.json's `look.fonts.captions`

#### Scenario: A font named but not added

- **WHEN** `brand.json` names the family "Lora" and `fonts/` has no Lora file
- **THEN** `doctor` exits 1
- **AND** its fix is `font add --google Lora` or `font add --file`

### Requirement: A fork's layouts SHALL be checked before use

`layout check --name <layout>` SHALL draw the layout with the longest text each box is meant to hold, in Latin, German, Japanese and Arabic, at every size its kind is drawn at, and run the fit check, reporting every text box that overflows and every stack that leaves the frame. It SHALL write one picture per size to look at.

#### Scenario: A layout whose box is too small

- **WHEN** a fork's layout has a title box too short for two lines
- **THEN** `layout check` exits 1
- **AND** it names the box and by how many pixels it overflows
