# Design

## The program's name goes in `userStep`

`userStep` adds `shorts-studio` to the command it's given, so no caller can forget it, and `typed()` does the same for the fixes' texts. Agents' steps stay without it: the server's instructions teach clients to read `noun verb --flag` as the tool `noun_verb`.

Rejected: the full path of the binary. It's right when the program isn't on the PATH, but it's long, differs per machine and means nothing to the person reading it.

## The MCP server makes pictures small

Operations name files in `pictures`, as before. One whose files are full size also says how small a copy goes back (`picturesLongSide`), and the server makes the copies with `ClipTools.photo` in a temporary folder, removed after the call. `draft_preview`'s pictures are drawn for this already and go as they are: a smaller sheet would make its labels hard to read.

Rejected: small copies kept beside the samples. They'd need their own names, cleaning up and archiving rules.

Each picture follows its operation's own label (`Picture.label`), since the server doesn't know what a world is. Without one, a copy that failed left the next look in its place, and the user could pick the wrong one.

One result's looks share a budget of characters (`LOOKS_MAX_CHARS`). Claude's guide to connectors gives about 150,000 characters for a tool result, and doesn't say whether pictures count or what happens past it, so the budget assumes they do. All copies shrink to one size, so looks are compared fairly. Samples are shown by scene, so when some don't fit, each world still shows its first scene before any shows its second.

Past 384 pixels a look says little, so a big comparison stops there and names the rest, to ask for one world at a time. That only helps if one world always fits, so up to three looks (a world's most scenes, an offer's most worlds) keep shrinking, to 128 pixels. Ordinary pictures never get there: only ones as busy as noise do.

## A sample is matched by its own seed

A kept sample shows a scene as its world is now when its inputs, hashed with the seed it was drawn with, give its hash. So a reroll's matches, one from an earlier style doesn't, and no list of past seeds is needed. The run reads the samples again after fetching and drawing, and returns the newest match per scene. A picture from an earlier style is fetched and kept, since it's paid for, but not returned: under the same name, the user could choose a look the world no longer has.

A sample whose file is gone counts as not drawn, so the dry run prices it instead of promising to show it. `image generate --try` treats its attempts the same way.

## Asking is the user's step, running is the agent's

A step marked `user` with a command sends someone who only chats to a terminal. For archiving a rejected post and dropping a rejected carousel the user's step is now only the question, and the agent's step, after it, says it's only for one answer. An agent that takes its own steps in order still meets the question first. The decisions with no tool (approving, reviewing, picking, rejecting) stay as they were.

A carousel in progress hides archiving from a finished video's steps, since nobody asked for it. It doesn't after a rejection: the user is asked whether to archive, so the step has to be there, and the question says the carousel stops too.

## Gender is a tag

`tags` already holds how a voice sounds, in the provider's words. A field of its own would be empty for Fish Audio, whose library puts gender in its tags.

## The instructions follow the operations

A test compares the tools the instructions name as running without `yes` with the operations that spend and have `needsYes: false`, so a new one can't be left out.
