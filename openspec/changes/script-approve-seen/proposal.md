# Approve a script in the terminal only as the user was asked about it

Builds on: nothing

## Why

`script approve` asks the user to confirm, then approves whatever the post holds once they answer. An agent can change a prompt, the audio or a character's picture while the question is open. The user's yes then covers something they never saw, and paid images are made from it. The other decisions in the terminal already refuse this (`approve-what-you-saw`), and the review page does too.

The terminal also doesn't look at `script.md`. When the file was edited after it was saved, the user reads one text and approves another.

## What Changes

- **`script approve` compares before it records.** It reads the post before it asks. If anything the approval covers changed by the time they answer, nothing is recorded, and the refusal names what changed.
- **It takes the approval only for the saved text.** A `script.md` that isn't the saved one is refused before the question, and again before recording.
- **What can't be approved is refused before the question:** a post with no script, or a beat that names a character without pictures. Until now the user said yes first.
- **`script set` saves the text and its record together,** or neither. A save that failed halfway used to leave the new text under the old approval.
- **Several posts** are all read before their one question, as `post review` does.
- **Ctrl-C at a question also closes it:** the dialog, or the typed `yes`.

Not part of this change: a script changed before the command starts, since the question doesn't show the script; what the page shows or records; and what an approval doesn't cover today, on the page either: a world's style, a character's traits, and a library voice's model when its id stays the same.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `agent-interface`: what `script approve` is recorded on, and what it refuses before it asks.
- `post-manifest`: a script's file and its record are saved together.

## Impact

- Code: `script set` and `script approve` in `operations/script.ts`, which also takes `scriptVersionOf` from the review page; `operations/audio-voice.ts`, which shares the step that saves the script again; the kernel's question to the user, now an Effect; and the CLI's batch question.
- `post.json` doesn't change. Nothing costs more, and nothing lets an agent past the terminal check.
