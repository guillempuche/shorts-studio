# Tasks

## 1. Slides

- [x] 1.1 Slide schema in the domain: role, title, body, layout, its own picture by file and hash, crop focus; 5–10 slides, hook first, call to action last
- [x] 1.2 Word and character limits per slide in the domain, with tests in Catalan, English and Japanese
- [x] 1.3 `carousel set --slides|--from` and `--platforms`; the same rules for `slide set`; `carousel remove`
- [x] 1.4 Pictures from beats, image attempts, files or a clip's frame, each an upright copy at most 4096 px; reuse across slides; none for `text-only`
- [x] 1.5 Each platform's carousel status from `post.json`, in `post show` and `post list`, and its next steps

## 2. Drawing and checking

- [x] 2.1 Draw slides with Takumi from the brand's slide layouts
- [x] 2.2 Sizes per platform, `--aspect 4:5|3:4` required for Instagram, safe areas as warnings, crop kept inside the picture
- [x] 2.3 `carousel check --platform`: limits, pictures, then measure every slide; every problem at once, over the CLI and MCP
- [x] 2.4 `carousel render`: PNG slides, clean crops and `slides.md`, drawn into a temporary folder and swapped in whole; the user's files and links refused

## 3. Review

- [x] 3.1 `carousel review --platform --render --decision approve|fix|reject`, terminal only, with a note and slide notes
- [x] 3.2 It needs that render, its slides and pictures as drawn
- [x] 3.3 Changing a slide's text, picture, crop or layout undoes the approval; a look change doesn't
- [x] 3.4 The make-shorts skill: write, check and fix, render, then stop for the user
- [x] 3.5 The verify skill: a `slides` flow that walks `carousel set`, `carousel check` and `carousel render`, looks at each slide, and checks going from 10 slides to 6 leaves none behind; approved carousels are built in memory
