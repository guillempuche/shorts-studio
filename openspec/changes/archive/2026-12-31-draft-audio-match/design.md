# Design

## Context

A render reads the audio's path and hash from `post.json`, then waits for a slot: up to a minute over MCP, half an hour on the CLI. Images, clips, world hints and fonts can't change under it: each has a file of its own, or is read into memory first. Audio could, and so could `transcript.json`.

Tried by hand with ffmpeg 9.0.2: renaming another file over its input while it reads is safe. Rewriting the input in place gives garbled sound, and ffmpeg still exits 0.

## Decisions

- **Names from the content, not a check after the wait.** Comparing the post once in the slot and starting again would always end in a refusal, since new audio needs its transcript and beats first. It would also leave the gap between the check and ffmpeg opening the file, and the transcription's. With a name of its own per file there is nothing to check or retry.
- **The hash names the file, not a number or a time,** so the same audio again is the same file: no new render, and the review stays. If the file on disk was damaged, the good one takes its place.
- **What must be replaced in place is replaced with its record.** `updatePost` takes the finished files and `replaceTogether` renames them just before it writes `post.json`, under the same lock. A failure puts back what was there, from a copy: one that takes no space where the disk can clone.
- **A voice-over's or music's attempt keeps the id of its request,** since "already made" compares that id. So one id can have two files, and the latest by time counts, as verdicts do. Images keep the first: theirs is one per paid request.
- **Archiving goes by file.** Two attempts that came out the same share one, so a file goes only when nothing that stays uses it.
- **Replaced audio stays on disk.** Deleting it is what could break a waiting render.

## Risks

- A crash in the instant between two renames can still split a file from its record. Before, that window was a whole render.
- Someone who opens `audio/audio.m4a` by hand finds an older sound, or none. `source import` returns the path, and the CapCut export keeps the name `audio.m4a`.
- Not tried on Windows. No file a render has open is replaced there; `draft.mp4` open in a player is retried for a few seconds, as before.
