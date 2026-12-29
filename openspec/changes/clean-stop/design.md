# Design

## Context

`startPage` forks the page with `Effect.forkDetach`. `NodeRuntime.runMain` interrupts only the main fiber, then calls `process.exit`, so the page's fibers stop wherever they are. Inside `applyBatch`, the event is appended after the posts' locks are released.

## Decisions

- **One scope for the page, closed when the program ends.** `review-serve.ts` already keeps the page as module state, so its scope sits there too, and `main.ts` closes it with `Effect.ensuring`. Closing it stops the server, which gives open requests a second, interrupts the rest and waits for them. Rejected: passing a scope through every command, for one page per process.
- **From the first write to the event, a batch can't be interrupted.** Waiting for a post's lock still can: nothing is written yet. What is left to wait for is bounded: the events file's lock gives up after 10 s. Picking a clip could also wait for a render, so a batch may judge images only, all the page offers.
- **The page says when it can't know.** A stop gives an open request one second, so the answer to a recorded batch may not arrive. The page then says the choices may be recorded or not, instead of "Nothing was recorded".
- **The event is written before the posts' locks are released,** inside the part that puts everything back on a failure. The outbox stays outside: its sync never fails a command, and the next one catches up.

## Risks

- A second Ctrl-C doesn't hurry a stop. It usually takes up to a second, for the page's open event stream.
- Putting the posts back stops at its first failed write, as before: a full disk could fail both the event and that.
- A request sent only in part keeps an MCP server's process alive after its client closes. A browser doesn't send one.
