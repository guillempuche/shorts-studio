# Design

## The crop is data, and only photos that need one have it

A beat's image gets an optional `focus` (`{x, y}`, 0 to 1), the same type clips and slides use. `image import` records it, `{0.5, 0.5}` unless asked, when the photo is more than 2% from 9:16. That is the tolerance Midjourney downloads already have.

An image without `focus` is drawn by exactly the filters it had before. So 9:16 images, their drafts and their approvals can't change: the same pixels, and the same input hash, since an absent field isn't hashed.

Not chosen: cropping the file when it comes in. Moving the crop would then need the original again, and the page couldn't move it.

Not chosen: always cropping, whatever the post says. It would change approved drafts without anyone asking.

## A photo already stretched in an approved draft stays stretched

The user approved what they saw, perhaps exported and posted it, and the CapCut export draws the beats again from the post. Cropping by itself would either export something else than they approved, or take their approval away for an update. So a photo from before keeps its look. `draft check` and `draft render` list it as a problem with the call that fixes it (`image crop`), also for drafts nobody has approved yet. Cropping makes the draft out of date, like any edit, and the user reviews it again.

## `image crop` is an operation of its own

`beat set` is for what a beat says and how it moves, and belongs to the story context, which can't read pictures. A tool of its own is easier for an agent to find, answers with what is left out, and is the call the review page can make later. It refuses a beat that shows a clip, one whose AI clip is being made, and a 9:16 image, where nothing is left out.

## Where the crop applies

| What                       | How                                                                                                                                             |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| Draft, CapCut export       | `RenderBeat.focus`: the photo is cropped to 9:16 first, then goes through the filters every image has, so a beat's motion moves inside the crop |
| Preview, cover             | `StillPicture.focus`, with the same filter                                                                                                      |
| A slide made from the beat | starts at the beat's focus; the slide can still move its own                                                                                    |
| AI clip (`clip animate`)   | the still sent is the crop, not the centre                                                                                                      |
| Review page's board        | the thumbnail's `object-position`                                                                                                               |

What an AI clip or a cover was made from is recorded as one hash of the image and its focus (`shownImageHash`). Without a focus it is the image's own hash, so older records still match. Move the crop, and a cover is out of date, and an earlier clip can't be picked back until the crop is where it was. A clip's line records its crop too, so the refusal can say where that is. A clip from before crops was sent the centre, so it still matches a crop there.

`image crop` holds the post's images lock, so a crop can't move while a clip is being paid for. Drafts from before the look was recorded have a hash that can't see crops, so any crop puts them out of date, as clips and music do.

## What goes to a provider

An imported photo is never sent for the next beat to carry on from: that rule exists already and stays. It leaves the computer in two ways. `clip animate` sends the beat's picture: now only the part that shows, so someone cropped out isn't sent. A character's or world's picture is sent whole: the user sees that picture when they approve it.

## iPhone photos

An iPhone photo is a HEIC: many small HEVC tiles, a grid that joins them, a turn kept apart from EXIF, and often a second picture for HDR screens.

| Reads it                                    | Where                    | Result                                          |
| ------------------------------------------- | ------------------------ | ----------------------------------------------- |
| ffmpeg 9.0 (Nix) and 9.1 (Homebrew)         | any system               | joins the tiles and turns it, tried here        |
| an older ffmpeg that doesn't join the tiles | many Linux distributions | may give one 512×512 tile and call it a success |
| `sips`, part of macOS                       | macOS                    | always works                                    |
| Takumi, Node                                | any system               | no                                              |

So `ClipTools.photo` runs ffmpeg, and trusts the result only if it has the size the file's own header gives. Otherwise macOS uses `sips`. Elsewhere it fails with `missing-tool` and says how to get a JPEG. Slides and characters' pictures already go through `ClipTools.photo`, so they need only accept the file. `image import` uses it for HEIC alone: other photos are still copied without being encoded again.

The copy is a JPEG of at most 8192 px on its long side, which leaves even a panorama enough height.
