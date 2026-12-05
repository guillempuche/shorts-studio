# CapCut project files

Builds on: nothing

## Why

`capcut export` hands CapCut plain media: one clip per beat, the audio, the captions as SRT and a README with the steps. The user still drags the clips onto the timeline and imports the captions by hand. A CapCut project file would open with everything in place.

## What Changes

- An experiment, off by default and turned on by a flag, that writes a CapCut desktop project next to the plain export.
- The project format is unofficial and may break with any CapCut update. The plain export stays the default and is always written, so a broken project file never blocks a post.
- The verify skill marks the experiment `not walked`: it can only be checked by opening the project in CapCut desktop, by hand.

Not part of this change: CapCut mobile, uploading to CapCut's cloud, keeping project files in step with later edits.
