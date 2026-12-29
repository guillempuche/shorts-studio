# Tasks

## 1. Making words fit

- [x] 1.1 Find where a word can break, with tests for links, hashtags, file names and plain words
- [x] 1.2 Break, shrink or cut a word wider than its box, on slides, covers, hooks and captions
- [x] 1.3 Links in right-to-left text
- [x] 1.4 Measure captions and hooks at the size they're drawn at
- [x] 1.5 Keep a word whole when 90% of its size is enough
- [x] 1.6 Never leave a sign or one letter alone, nor break a number; break web addresses before a `%`
- [x] 1.7 Keep the first sign of a right-to-left hashtag or bracket on its side
- [x] 1.8 Use the smallest size when the lines never fit

## 2. Reporting

- [x] 2.1 Say in a measurement which words are too wide, by how much, and which had to be cut
- [x] 2.2 Warn about cut words in `carousel check`, `carousel render` and `cover render`, list them in `draft check`, with advice for a link, a hashtag or a word
- [x] 2.3 With libass, list every word wider than its box, also those Takumi wraps by itself
- [x] 2.4 List these after `draft render` too
- [x] 2.5 Leave approved slides alone in `carousel render`
- [x] 2.6 Use the shrunk size in a cover's grid check
- [x] 2.7 After `capcut export` leaves the overlay out for a changed look, give the agent a next step
- [x] 2.8 After a `draft render` with problems, send the agent to `draft check` before the user's review
- [x] 2.9 Name a cut word when its slide or cover is refused, and give no advice about slides that are kept
- [x] 2.10 Don't judge text with letters that libass takes from a system font; say it wasn't measured
- [x] 2.11 Measure captions and hooks in the captions' font, whatever font their box names
- [x] 2.12 Say each advice once, with its own for a handle, an email and a price
- [x] 2.13 Give a next step for each kind of problem in every refusal, and first after a cut word
- [x] 2.14 List an up-to-date draft's problems until the user reviews it

## 3. Looks

- [x] 3.1 Hash that a word was made to fit into the look of drafts, covers and carousels, and only then
- [x] 3.2 Always measure, and measure a caption from its own words

## 4. Proof

- [x] 4.1 Compare old and new drawing on random texts: those whose words fit are the same picture
- [x] 4.2 The same on the finished code, with capitals and hashtags, on all four edges
- [x] 4.3 Walk the `verify` flows and look at the pictures, left to right and right to left
- [x] 4.4 The changelog and the docs, brought in line with the final behaviour
