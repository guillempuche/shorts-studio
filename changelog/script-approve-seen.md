### Fixed

- `script approve` records your approval only of what you were asked about. When the script, a prompt, the audio, a picture or a voice changes while the question is open, nothing is approved, and you're told what changed. Before, it approved the new version unseen, and paid images could be made from it.
- `script approve` refuses a script whose `script.md` isn't the saved text, and says how to save it. Before, you could read one text and approve another.
- `script approve` refuses what it can't approve before it asks you to confirm: a post with no script, or a beat that names a character without pictures.
- Pressing Ctrl-C at a question that confirms a decision also closes its dialog.
- `script set` saves the script and its record together, or neither. Before, a save that failed halfway left the new text under the approval of the old one.
