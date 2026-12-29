# Design

## Context

Takumi 2.22.1 orders letters within one text node, but lays separate nodes out left to right, whatever `direction` or `unicode-bidi` says. Each word is its own node, to take the highlight colour. `wordRow` reversed the row when the text's first letter read right to left, which is right only when every word reads that way.

## Decisions

### 1. Break the lines first, then order each

For a text with right-to-left letters, Takumi first measures its block in reading order, which shows where the lines break. `orderedLines` then works out each character's direction over the whole text and the order of each line, and the block is drawn as one row per line that can't wrap. A piece is the letters of one word that read one way, so each keeps its word's colour, and a phrase's comma or bracket can sit apart from its word. Right-to-left pieces carry U+200F on both sides, so Takumi places their punctuation and mirrors their brackets.

A text is measured once per render (about 0.2 ms), not once per frame. Text without right-to-left letters isn't measured, and its pictures don't change. Text of several lines takes its block's whole width, as before, so a box around it is as wide as one around English.

Alternatives: nested rows for the words that read against the line put commas and brackets inside the phrase, and gave long phrases lines of their own. One text node per caption keeps the line left to right.

### 2. `bidi-js` for the rules

The rules cover numbers, brackets and nesting, and are easy to get subtly wrong. `bidi-js` is small, has no native code, and passes Unicode's conformance tests by its own account. It reads UTF-16 code units, so an emoji or an Adlam letter reads as two left-to-right letters; it's given one stand-in of the right kind for each. A flag's halves are left-to-right letters in Unicode, so they stay that.

### 3. Count lines from the words' boxes

Letters from two fonts start at different heights on one line, and lines were counted by where letters start. A word's box is as tall as its lines whatever its font, so lines are counted from the boxes.

### 4. The look changes only for text it changes

`LAYOUT_STYLES_VERSION` is part of the look of every Takumi draft, cover and carousel, so raising it would mark them all out of date, for people who draw captions with libass too. The look instead hashes a version of the ordering, only when a text it shows has right-to-left letters and something else.

Arabic or Hebrew words alone draw as before. Old and new code drew 1,500 random texts of such words, in every shipped layout and four sets of fonts, and 1,800 more with rarer scripts and odd spaces: none that kept its look differed by more than a rounding step. Digits and no-break spaces count as something else: a few texts with them differed. If a later version draws right-to-left words alone differently, their looks must hash it too.

A look can't say how captions are ordered when the transcript is gone or damaged. The draft then keeps the look it was drawn in, since drawing it again would lose its captions.

### 5. A word too long for a line stays whole

A link, or Japanese without spaces, can take several lines by itself, and only Takumi can break it. Such a word always has its row to itself, so that row is one text node that wraps, and the lines around it are ordered as usual.

## Risks

- Inside a word too long for a line, Takumi reads from the left: a Hebrew name at the start of unspaced Japanese stays on the left, and a mark after a link in Arabic stays on its right. Both were so before.
- A waiting Takumi draft that mixes directions is drawn again once, by the next `draft render`; its covers are listed as out of date until `cover render`. An approved draft stays, and `capcut export` leaves its text overlay out, saying why and how to get one.
- A Takumi upgrade that starts ordering nodes itself would order them twice. The test that reads the drawn colours from left to right would fail.
