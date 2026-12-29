## ADDED Requirements

### Requirement: Takumi SHALL draw each line in reading order

Captions, hooks, slides and covers drawn by Takumi SHALL show the words of each line in the order Unicode's bidirectional algorithm gives for the whole text. Punctuation and brackets SHALL follow the same rules, and a highlighted word SHALL keep its colour. Lines SHALL break where they would in reading order. A word too long for a line SHALL be broken by Takumi, on lines of its own.

#### Scenario: An English name in Arabic

- **WHEN** Takumi draws the caption "أحب New York كثيرا"
- **THEN** the Arabic runs from the right
- **AND** "New" is on the left of "York"

#### Scenario: An Arabic phrase in English

- **WHEN** Takumi draws "Say مرحبا بالعالم, ok?"
- **THEN** the phrase's first word is on its right
- **AND** the comma is on the phrase's right, before "ok?"

#### Scenario: A phrase over two lines

- **WHEN** an English title inside an Arabic caption breaks over two lines
- **THEN** its words read in order on both
- **AND** the caption takes no more lines than before

#### Scenario: A link too long for a line

- **WHEN** an Arabic slide title holds a link that takes two lines by itself
- **THEN** the lines before and after the link still run from the right

#### Scenario: A boxed caption over two lines

- **WHEN** a boxed Hebrew caption takes two lines
- **THEN** its box is as wide as that of an English caption of two lines

### Requirement: Takumi SHALL count a line once, whatever its fonts

Text measured with Takumi SHALL count as many lines as it's drawn on, also when a line takes letters from more than one font.

#### Scenario: A Hebrew font with Inter

- **WHEN** a caption of Hebrew and English words fits on one line, and its letters come from two fonts
- **THEN** it's measured as one line
- **AND** `draft check` reports no text past its box

### Requirement: Text order SHALL change only the looks it applies to

How Takumi orders text SHALL be part of a draft's, cover's or carousel's look only when one of its texts has right-to-left letters and something else: other letters, digits, punctuation or emoji. Captions that can't be read SHALL NOT count as a changed look.

#### Scenario: A cover in Catalan

- **WHEN** a cover with a Catalan hook was drawn before this change
- **THEN** `post show` still says it's up to date

#### Scenario: A cover with Arabic words alone

- **WHEN** a cover whose hook is Arabic words and spaces, with no mark or digit, was drawn before this change
- **THEN** `post show` still says it's up to date

#### Scenario: An approved draft that names a city in Arabic

- **WHEN** an approved draft with the hook "أحب New York" was drawn by Takumi before this change
- **THEN** it stays approved
- **AND** `capcut export` leaves out the text overlay, says how text is ordered may have changed, and names the render that brings it back

#### Scenario: A transcript that's gone

- **WHEN** `draft render` runs on an up-to-date draft with Arabic captions whose transcript file is missing or damaged
- **THEN** the draft is kept as it is
