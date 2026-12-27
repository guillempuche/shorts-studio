# Design

## Context

- `world add` starts from the saved file, so it refuses a broken one: it can't keep what it can't read.
- A world's file is read strictly (`decodeWorld`), and `worldOf` already names a misspelt key with the field it most likely meant.
- An image's record in `history.jsonl` holds its world and the styles added to its prompt, the world's then the brand's, joined. `post history` returns neither.
- A world's style never makes an image out of date: only its pictures and the beat's own inputs do. Its draft hints are part of a draft's hash.

## Decisions

### An option of `world add`, not a tool of its own

`repair` takes `show` or `save`. The flags of `world add` work with both, so the style the user gives, or a field they want back, goes in the same call.

_Alternative:_ a `world repair` command. Rejected: one more tool in every client's list, repeating `world add`'s flags.

_Alternative:_ `world add` repairs by itself when the file is broken. Rejected: the user wouldn't be asked, and an agent changing one field would rewrite the others unseen.

### `show` first, and its result names the save

The post's step runs `show`, which writes nothing. Only `show`'s result gives the step that saves, with a note to ask the user first. So the yes is asked for where the changes are listed, and an agent that runs a post's steps one after another never saves unasked.

### `save` saves only what was shown

`show` returns `repairHash`, already filled in the step that saves. It covers the file's bytes, the fields that would be saved and the bytes of any picture added, so `save` refuses without it and when any of them is another by then: the user said yes to something else. The error gives the `show` call again with the same flags. A file that's fine by then, such as after the same `save` twice, is left alone and isn't an error.

While a style is missing, or the provider doesn't offer the model, `show` gives no hash. Its step is `show` again with what's missing to fill in, so the user always sees the whole world before it's saved.

_Alternative:_ a hash of the file alone. Rejected: a flag added at `save` would be written unseen.

### What it means elsewhere

`show` and `save` say it (`effects`), since the user is asked to agree. It follows from the code that decides each, and tests hold it against that code:

| What           | Judged by                                                                | After a repair                                                 |
| -------------- | ------------------------------------------------------------------------ | -------------------------------------------------------------- |
| Images         | Prompt, seed, approved pictures and the world's name (`imageWhy`)        | Stay                                                           |
| Approvals      | The world's name and pictures (`isScriptApproved`, `checkWorldPictures`) | Hold, unless `--refs` adds a picture                           |
| Drafts, covers | The world's draft hints (`draftInputHash`, `coverStaleness`)             | Out of date only if the hints aren't those they were made with |

With `--refs`, or for a deleted world whose pictures are gone too, the script needs approval again, and its images may then be made again: the approved pictures are part of each request.

### What a repair keeps

A pure function, `repairWorldText` in `domain/src/world-repair.ts`, takes the file's text:

| What's wrong                                        | Repair                                                                    |
| --------------------------------------------------- | ------------------------------------------------------------------------- |
| A misspelt field, such as `stile`                   | Renamed to the closest field, if the file has no valid value for that one |
| An unknown field, or a value its field doesn't take | Dropped                                                                   |
| A list with some bad items, or too many scenes      | The good items stay, the first three scenes                               |
| Draft hints                                         | The same, hint by hint                                                    |
| No valid style                                      | Nothing is saved until one is given                                       |
| Not JSON, or not fields                             | Nothing can be kept: its text is returned for the agent to read           |
| Not UTF-8                                           | The same: its text marks each character that couldn't be read             |
| A byte order mark at its start                      | Not a mistake: every reader skips it                                      |

Each change is a line naming the field and its whole old value, since an agent with only MCP can't read the rest in the file. Fields are checked with the World schema's own, so a repaired world always reads back.

A model the provider doesn't offer isn't dropped, since the list changes with the provider: `show` names it and asks for another before the user's yes. An empty `--model` clears it.

_Alternative:_ fix JSON syntax too (a trailing comma, a comment). Rejected: guessing where a cut-off string ends can change the words without anyone noticing. An agent reads the text and the user sees the result.

### The broken file is kept

`save` first writes the file's exact bytes to `worlds/<name>.broken-<first 8 of its hash>.json`, then replaces the file. The dot keeps the copy from being a world's name. The hash means a second, different mistake never overwrites the first copy.

### Making a deleted world again

Its step comes after the user's (restoring the file) and before `beat set`, since it costs least: images already made stay. The note says where the old style, avoid list and model are recorded, that draft hints and test scenes aren't, and never to invent one. The avoid list is recorded only when the model was sent it, so its absence proves nothing. The recorded style ends with the brand's, so the user confirms what is the world's.

_Alternative:_ take the brand's style off the record. Rejected: the brand's style may have changed since, and then the wrong words would go.

## Risks / Trade-offs

- [An agent saves without asking] → The notes, the tool's description and the skills say to ask, and the broken file is kept, so it can be undone.
- [The closest field is the wrong guess] → `show` names the rename before anything is saved.
- [Copies pile up in `worlds/`] → One small file per distinct mistake, which the user can delete.
- [A world saved in another encoding worked until now, with broken characters in its prompts] → It's now named as broken, and repaired like the rest.
- [A file with the same key twice] → JSON keeps the last one, and only the copy has both. Rare, so not looked for.
