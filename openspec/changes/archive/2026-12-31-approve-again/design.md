# Design

## Context

`script approve` records the hash of every picture, and each voice's id, beside the script. A run compares them with what's there before it pays. The page lists a script only while `isScriptApproved` is false, which reads `post.json` alone, in many places that must stay quick.

## Decisions

- **One comparison for the refusal and the page.** What changed since the approval is worked out by the same functions that refuse, so the page can't show nothing while a run refuses.
- **It's the script's own approval, shown again,** not a new kind of decision: the same batch item, version and checks. Its version already covers the pictures and the voices, so a change between the tick and the yes is refused.
- **Two ways to show it.** While a beat still needs an image that would use the changed pictures, or the voice-over is still to come, it's among the entries, which is what the notification, `waiting`, the cards' order and the count read. Otherwise it's apart from them, so none of those move, and a finished draft doesn't nag.
- **No editing there.** With the Mac's prompt, a changed image prompt on an approved script is refused, and the user came to look at a picture. The script is shown as text.
- **What approving can't fix isn't shown.** A voice that's gone from the library, or a world whose file is gone or broken, needs something else, and the run says what.
- **The page is named only when it can confirm.** Otherwise the agent would send the user to a page that sends them to a terminal.
- **The watcher looks at each file's size and change time,** never its bytes: it runs every second.
- **A pick beside the approval is checked against the post as approved,** so one that the approval would put out of date is refused before the Mac asks. Recording both would pay for another image in place of the one picked.
- **The approval needs script.md to be the saved text.** The page shows the file, the approval records the saved hash. Comparing them on the server covers a page that was already open.
- **`brand.json` is read again by a page started from a shell,** whose runs each read it when they start. Over MCP the page keeps the brand its server started with, as that server's runs do: reading it again would have the user approve a voice the next run doesn't use.

## Risks

- An approval again records every picture there is now, so finished images made with others go out of date. The card names those beats before the user ticks.
- With everything made, `review serve` says 0 decisions wait. The refusal's step says where on the card to look.
