## ADDED Requirements

### Requirement: A word wider than its box SHALL be made to fit

On slides, covers, hooks and captions drawn by Takumi, a word wider than its box SHALL stay whole if its box's text at 90% of its size or more holds it. Otherwise it SHALL break at its separators, before a dot or before a hashtag's capital, and the text SHALL shrink if needed, to no less than 75%. A word that needs more SHALL be cut at 75%. No letter SHALL be drawn past the box's sides. Text whose words all fit SHALL be drawn as before.

#### Scenario: A link in a slide's title

- **WHEN** a title is "Morning guide: https://www.example.com/morning-walks-guide"
- **THEN** the link takes several lines inside its box, each ending after a separator or before a dot
- **AND** the title takes no more lines than its box holds

#### Scenario: A price slightly too wide

- **WHEN** a cover's hook holds "$1,250,000,000.50", slightly wider than its box
- **THEN** the hook is drawn slightly smaller, with the price on one line

#### Scenario: A long German word

- **WHEN** a title holds "Geschwindigkeitsbegrenzung", 15% wider than its box
- **THEN** the title is drawn smaller, with the word whole

#### Scenario: A handle

- **WHEN** a title holds "@morningwalksguideforever", wider than its box
- **THEN** the "@" stays on the line of the letters after it

#### Scenario: A link inside Arabic

- **WHEN** an Arabic title holds a link wider than its box
- **THEN** the link breaks inside its box, and the lines around it still run from the right

#### Scenario: A Hebrew hashtag

- **WHEN** a Hebrew title holds a hashtag wider than its box, its words joined by "_"
- **THEN** it breaks after a "_", and its "#" stays at the right end of its first line

### Requirement: A word that can't fit its box SHALL be reported

`carousel check`, `carousel render` and `cover render` SHALL warn about each word that has to be cut. `draft check` and `draft render` SHALL list it. Advice SHALL suit the kind of word, and be said once for each kind. With `render.text` set to `ass`, both SHALL list every word wider than its box, except in text they can't measure, which they SHALL name. Text with more lines than its box holds SHALL still be refused on slides and covers, naming the word.

#### Scenario: A word with nowhere to break

- **WHEN** a slide's title is one word of 50 letters
- **THEN** `carousel check` exits 0 with a warning that names the slide and the word, and says to shorten it or add a hyphen or a space

#### Scenario: A hashtag with no capitals

- **WHEN** a slide's title holds a hashtag of 32 small letters that has to be cut
- **THEN** the warning says to start each of its words with a capital, and not to add a hyphen or a space

#### Scenario: A link with libass

- **WHEN** `render.text` is `ass`, the hook holds a link wider than its box, and the draft is rendered
- **THEN** the render succeeds, and its problems name the link
- **AND** its first next step is `draft check`, before the user's review

#### Scenario: A cut word in a title that's refused

- **WHEN** a slide's title has a word that has to be cut, and still takes more lines than its box holds
- **THEN** `carousel check` fails, naming the lines and the word

#### Scenario: Japanese with libass

- **WHEN** `render.text` is `ass` and a caption is in Japanese, which the caption font has no letters for
- **THEN** `draft check` lists no width or line problem for that caption
- **AND** it says the caption wasn't measured, and which letters the font lacks

#### Scenario: A long word with hyphens with libass

- **WHEN** `render.text` is `ass` and a caption holds "well-known-and-much-loved-walks", wider than its box
- **THEN** `draft check` lists it, though Takumi would wrap it without help

#### Scenario: A price or an email that's too wide

- **WHEN** a hook holds "$1,250,000,000,000.50" or "hello@mymorningwalksguide.com", and a check lists it
- **THEN** the price's advice is to write it shorter, and the email's to put it in the post's text
- **AND** neither is told to add a hyphen or a space

### Requirement: A report about a word SHALL lead an agent to the fix

A refusal of `draft check`, `carousel check`, `carousel render` or `cover render` SHALL give one next step for each kind of problem. After a cut word on a slide or cover the user hasn't decided on, the step that changes it SHALL come first. `draft render` SHALL list a draft's problems also when it's up to date, until the user reviews it. `draft check` SHALL say that a problem the user has seen and is happy with can stay.

#### Scenario: Several links in a draft's captions

- **WHEN** `draft check` finds three captions with a link that's too wide
- **THEN** its next steps name `caption fix` once, then `draft render`

#### Scenario: Rendering an up-to-date draft again

- **WHEN** a draft with a link that's too wide is rendered twice, before the user's review
- **THEN** the second answer has the same problems, and `draft check` as its first next step

#### Scenario: A draft the user approved

- **WHEN** the user approved a draft with such a link, and it's rendered again
- **THEN** the answer lists no problems

#### Scenario: Slides that rendered before

- **WHEN** a slide's link takes more lines than its box holds
- **THEN** the refusal says that earlier versions let the word run off the edges, and that the slide isn't drawn until it fits

### Requirement: Fitting a word SHALL change only the looks it's in

The look of a draft drawn by Takumi, a cover or a carousel SHALL change when one of its words is wider than its box, and SHALL NOT change otherwise. When that can't be measured, the look SHALL NOT count as changed. `carousel render` SHALL leave approved slides as they are, unless forced or changed since.

#### Scenario: A cover with a link

- **WHEN** a cover whose hook holds a link wider than its box was drawn before this change
- **THEN** `post show` says its look is out of date

#### Scenario: A cover with a long word that fits

- **WHEN** a cover whose hook has long words that fit their box was drawn before this change
- **THEN** `post show` still says it's up to date

#### Scenario: No Takumi on this machine

- **WHEN** `post show` runs where Takumi doesn't load, on a carousel with a long link
- **THEN** it answers, and doesn't say the look changed

#### Scenario: Approved slides with a link too long for its box

- **WHEN** slides approved before this change hold a link that would now take too many lines, and `carousel render` runs
- **THEN** it says they're kept, and draws nothing

### Requirement: A CapCut export without its styled captions SHALL give a next step

When `capcut export` leaves the text overlay out because the draft's look changed, its next steps SHALL tell the agent to ask the user whether they want the styled captions, then give the `draft render` call that draws them, and say that the user reviews the draft again.

#### Scenario: The look changed since the draft was approved

- **WHEN** an approved draft that Takumi drew has a link now drawn differently, and `capcut export` runs
- **THEN** the export succeeds without the overlay
- **AND** its next steps ask the user first, then name `draft render` with `force`
