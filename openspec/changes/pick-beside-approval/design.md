# Design

## Context

`attempt pick` puts a beat in the world its image was made in. An approval counts for the worlds the script was approved with, so the move takes it back.

## Decisions

- **Refuse, rather than record them in a fixed order.** In one order the approval is lost at once, and in the other it covers a world the user didn't see. Only the page, shown again after the pick, lists the right one.
- **Ask `attempt pick`'s own rule whether the beat moves** (`worldOfPick`), so the page and the command can't disagree.

## Risks

- The user confirms twice in this rare case. The message says in which order.
