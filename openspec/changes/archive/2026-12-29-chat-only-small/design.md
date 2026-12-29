# Design

## `--scene` takes what `--beat` takes

Whole numbers from 0, separated by commas, like `image generate --beat 0,3`. A scene's number is its place in the world's list, which the results, the picture labels, `samples.jsonl` and the ledger's notes already use, so nothing is renumbered. One list goes for every world in the run: comparing worlds means the same scene in each. Different scenes per world take two runs, each with its own dry run.

Rejected: naming a scene by its text. Texts are long, and a half-remembered one would need guessing right before money is spent.

People count from one and agents may copy them. `scene: "2"` for the second of two scenes is refused, but `"1"` for the first draws the second. The parameter's description says numbers start at 0, and the refusal gives each scene's text beside its number.

## A scene left out is left alone

A request already sent for a scene left out isn't fetched, though that's free: fetching waits for the provider, and its failure would stop a run that was about another scene. It stays in `pending.json` with its cost counted. FAL keeps a finished result for an hour, and until now any run on the world fetched it, so the dry run and the result say it's waiting and give the call that fetches it. That call has no `yes`: it fetches or stops, and can't charge.

## Every suggested command keeps `--scene`

A command to run again without it would draw, and charge for, the scenes the user left out. This goes for the next steps and for the texts of errors (no answer to a request, a model that can't take the world's pictures). So the texts are built from the same arguments as the steps, model and `--reroll` included. After a reroll, the command names only the scenes not redrawn yet, since repeating the whole reroll would pay for the others twice.

## The misspelt name is compared without its date

`closest` allows a distance of a third of the name. With the date's 11 characters in both names, two unrelated short names would pass, and a name given without its date never would. So names are compared without dates. A date in the name given only orders the posts with the closest name, by days and not by spelling. Names equally close all count (`tip-3` with `tip-1` and `tip-2`), three posts at most, so no guess hides another as likely.

## A name as people write it is a guess

"Grandmas Bakery" is what a person says, so it's the likeliest wrong name from a chat, and it used to be refused with no step. It's now turned into a slug, only to look for the closest names. Even an exact match stays a guess: the agent sees the post before it changes one. `post create` still says what a name may hold, since there the name is new.

## The step shows the post, whatever was asked

A misspelt world gets the same call back with the closest name. A post doesn't: the call may archive, publish or replace, an agent takes its steps in order, and a guess could be another real post. So the step is always `post_show`, which changes nothing, and its note says to check it's the post meant. For `post show` itself that is the corrected call.

`post list` comes second, since the guess can be wrong. A name that is a post's without its date isn't a guess, so its steps stay as they were.

## The instruction lives in the server's instructions only

No skill says it, and only the instructions reach every client: in the test conversations no agent read the storyteller skill.
