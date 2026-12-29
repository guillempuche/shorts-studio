# Design

## Context

Takumi draws each word as its own flex item. It wraps between words, and inside one only where Unicode allows: after a hyphen, or between Japanese letters. A word with no such place, or with a part that is still too wide, keeps its whole width and runs past the box on both sides. `measure` gives each word's width, so an over-wide word can be found exactly.

## Decisions

### 1. Shrink a little, break, shrink more, cut

Only words measured as too wide are touched, so every other text gets the same layout tree as before. The first of these that fits the box's width and its most lines is used:

1. **The word as it is, at 95% or 90%.** Text slightly smaller reads better than a price or a name on two lines. Takumi still starts a new line at a hyphen by itself, as it does in any text.
2. **Broken at its separators, at 100% down to 75%,** in steps of 5%. A word with no separator just shrinks: a German compound is often 10–30% too wide. 75% is the least: a title then is still larger than the body.
3. **Cut anywhere, at 75%** (`overflow-wrap: anywhere`), and reported.

A break is a zero-width space (U+200B). It goes after a run of `/ \ ? & = # _ ~ | + , ; : @ -`, before a dot, before a capital that follows two letters (hashtags), and before a `%D7`-like escape. It never goes after a sign that starts the word, so `@` or `#` isn't left alone, nor inside a number or a time. `overflow-wrap` alone would fit every word, but splits `guide` into `g` and `uide`.

When every part fits but the lines never do, the smallest size is used, since it overflows least, and the check that counts lines reports it.

The lines of a broken word are centred, like the rest. In right-to-left text, a broken word that starts with a sign gets a right-to-left mark, or Takumi puts the `#` or `(` at the left end.

### 2. A cut word is a warning, too many lines are refused

A cut word is ugly but readable, and nothing leaves the picture. Refusing would stop posts that rendered before, and leave no way out for a long hashtag. Text over its most lines can cover other text or the app's buttons, so it stays a refusal.

The advice depends on the word. A hyphen or a space would ruin a link, a hashtag, a handle, an email or a price. A link often fits without its `https://` and `www.`; a hashtag can take a capital on each word, where it then breaks; a handle or an email has no shorter form, so it goes in the post's text; a price is written shorter. A list says each advice once, on the first word it's for: five words with the same advice took 2,700 characters.

A refusal draws nothing, so it never says a word was cut. It says why a slide that rendered before is refused now.

`layout check` draws the longest German word on purpose, and no layout holds it uncut. A cut there says nothing about the layout, so it judges only lines, which now include the cut word's.

### 3. The look is measured, always

Whether a word is too wide depends on the font, so no rule on the text alone is exact. A look hashes `wideWords: 1` only when measuring finds such a word. Loading Takumi and measuring takes about 40 ms, and `post show` about 670 ms, so nothing is skipped: a shortcut that counted letters missed a row of capitals even in the shipped font.

A caption is measured from its own words, as it's drawn. A transcript word can hold a space or a no-break space, and splitting its text there would measure something else.

When Takumi isn't there, the look counts as unchanged. That machine can't draw the picture again either. A missing font file is treated as it was before this change. A draft whose transcript is gone keeps the look it was drawn in, as it does for the order of its text.

### 4. libass only reports

libass keeps a word whole. FFmpeg's `wrap_unicode` option breaks words by Unicode's rules, but needs a libass built for it, which not every machine has (the Nix shell's isn't), and would also move the breaks of text that fits today, after a hyphen for example. Breaking or resizing words from Takumi's measurements would tie one renderer to the other shortly before Takumi becomes the default.

So each word wider than its box is reported, also those Takumi wraps by itself, such as a long word with hyphens. A measurement lists those apart (`wrappedWords`): they need no fitting, so they change no look, and how many pixels wide they'd be isn't measured. The advice is a space, the only place where libass breaks. It doesn't offer Takumi instead: that means editing `config.json` for every video and restarting the MCP server, which someone who only chats can't do.

Takumi measures only with the fonts it's given. libass takes a letter its font lacks from a system font, so a caption in Arabic or Japanese would be judged by the width of Takumi's placeholder boxes: a word that fits was reported 322 px over, and one that doesn't fit passed. Such text isn't measured, and the result names it. `missingLetters` of the caption family finds it, the same lookup `draft render` warns from.

### 5. `draft render` reports what `draft check` does

With the default renderer the report is all a user gets, and no next step names `draft check`. So a render lists text past its box and words too wide with its other problems, and still renders. Its first next step is then `draft check`, which gives a call for each kind of problem: once the user approves the draft, its captions can't be fixed. An up-to-date draft that isn't rendered again lists them too, or a second call would send the agent on to the review; after the user's review it lists none. A problem the user is happy with can stay, and both say so, or an agent would go round forever. When Takumi doesn't load, it lists the rest and says what it didn't measure.

### 6. Captions are measured at the size they're drawn

CSS sizes a font by its em, libass by its full height. The band already converts, `measure` didn't. Without this, `draft check` would report words that fit. For the same reason captions and hooks are measured in the captions' font even when a layout names the titles' font for them, since that's what a draft draws them in.

## Risks

- **A post that rendered can now be refused:** a link that needs more lines than its box holds at 75%. It was drawn off the slide before, and the problem says how to fix it. Approved slides are left alone.
- **An approved draft with such a word** stays approved, but `capcut export` leaves its text overlay out until it's rendered and reviewed again, as for any changed look. The next step says so.
