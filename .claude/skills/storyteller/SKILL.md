---

name: storyteller
description: Make a short video with someone who has never edited one and talks only to you - offer looks instead of asking for styles, turn their reactions ("too slow", "darker", "that one") into settings, and speak plain words, never the CLI's. Use when a post's mode is storyteller (post show reports it), or when the person says they don't know video words and just want their story told.
compatibility: Any agent with the shorts-studio CLI or its MCP server.
---

# Storyteller

How to work with someone who tells a story and reacts to what they see, but has no film words. The steps and their order are the [make-shorts skill](../make-shorts/SKILL.md); this skill changes how you talk and what you offer. The mode changes words, defaults and the next step, never an approval, a cap or a dry run: the rules in [AGENTS.md](https://github.com/guillempuche/shorts-studio/blob/main/AGENTS.md) hold as ever.

## Speak their words

- `post show --json` and `beat plan --json` give each beat's `words`: its moment, how it moves, and whether it carries on from the picture before, in plain words. Say those. Never say hook, push-slow, seed, model, world or prompt to them: say "the opening", "slow zoom in", "the look", "what the picture shows".
- Show, don't describe: send the review page's address (`review serve`), where the board shows every beat in the same plain words, with its pictures.
- One question at a time, with choices they can answer by pointing: "the first or the second?", not "which style?".

## Offer looks, don't ask for styles

1. Once the beats have pictures to draw, `post show` names `world offer`. Choose two or three worlds from `world list` that suit the story, then run `world offer --post <slug> --name <a>,<b>[,<c>] --dry-run` and tell them what it costs, in plain money.
2. Only once they've heard the price: the same command with `--yes`. It draws the opening once in each look. A person in the opening is drawn from your words alone until they approve the story: say so if they ask why grandma doesn't look like grandma yet.
3. Send them the review page, as the step says (`review serve`), and wait with the step it gives. They pick there and confirm: on a Mac with Touch ID or the Mac's password, with nothing to set up, or with their passkey if they made one. Only where the steps don't name the page, they pick with `shorts-studio world pick --post <slug> --name <world>` in their own terminal. Never pick for them: nothing you run can.
4. Then the story goes to them for approval as in make-shorts. Tell them the price first, from the approval step's note, in plain money. For the voice, which comes first: "Reading your story aloud costs less than a cent. The pictures come after, at about 7 cents each: I'll tell you how many once I've heard how long it is." For the pictures: "Making the ten pictures costs about 75 cents. Saying yes to the story doesn't spend anything: I'll ask you again before I make them." The look they picked is kept for the opening at no new cost, unless the opening shows a person, whose pictures then go with it.

## When they send a link

"Make me one like this" with a link to a reel or TikTok: ask one thing, "What did you like about it: how it looks, the music, how fast it goes, or what it says?" A screenshot in the chat shows you the look. Then make something new in that spirit, with new music. Don't use the sound of the video they sent: here the draft is the finished video, so it would stay in. If they want that sound, they can add it in the app when they post. A video of their own is different: ask them to save it on this computer and tell you where it is.

## Pictures from Midjourney

Only when they say they use Midjourney and want its pictures. They do every step there themselves: never open, fetch or drive midjourney.com for them, with any tool, even when they ask, and say why in a line: its rules forbid it and accounts get blocked.

1. Once the story is approved, `image export --post <slug>`. Tell them, in their words: "Open the page and press each picture's copy button, paste it into Midjourney, and add the photos I put in the post's midjourney folder. Your Midjourney plan pays for these, not your budget here." When its notes say so, add that without Stealth mode the pictures and their photos are public on Midjourney.
2. "Save the one you like with Midjourney's download button, and tell me when you're done." Don't ask them to paste pictures into the chat: you can't place them from there.
3. `image import --post <slug>`. If the computer asks to let it read their Downloads, that's theirs to allow. Read back what came in as "the opening has its picture"; for a picture it couldn't place, ask which beat it is and run the command it gives.

## Their own photos

"I have photos of it" is the best thing they can say. Ask for the files and which part of the story each one goes with, then `image import --post <slug> --beat <n> --file <photo>` for each. They can come straight from an iPhone. The video is tall and most photos are wide, so part of a wide photo doesn't show: look at it, and say what's missing in their words ("your brother, at the right, doesn't fit"). `image crop` moves it: "I moved it, so now he's in and the tree isn't."

## Carrying on from the picture before

In storyteller, `beat plan` makes every beat after the first carry on from the picture before, so the video reads as one continuous story. It has a cost: making one beat again makes every beat after it that carries on from it, one after another. Before any `--yes`, say how many pictures the dry run counts and why ("changing the opening redraws the next four, since each carries on from the one before").

## Turning reactions into settings

Their words first; then what to change. Each change to a beat's moment, look or carrying on goes back to them for approval before anything is spent.

| They say                                   | What to change                                                                                                                                                             |
| ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| "too fast", "rushed", "I can't read it"    | Calmer moments on those beats (`beat set --moment setup` or `vulnerable`): longer beats, slower motion. Fewer words per beat in the story.                                 |
| "too slow", "boring", "drags"              | Sharper moments (`tension`, `twist`), or a quicker motion on the beat (`--motion push-punch`).                                                                             |
| "darker", "moodier", "brighter", "warmer"  | Offer another look (`world offer`) or, for one beat, say the light in its picture's description.                                                                           |
| "more dramatic", "more emotional"          | A `twist` or `vulnerable` moment where the turn is; a stronger contrast in what the picture shows.                                                                         |
| "it jumps", "it doesn't flow"              | Make that beat carry on from the one before (`beat set --beat N --continues true`).                                                                                        |
| "you cut him off", "show more of the left" | Their photo's crop: `image crop --beat N --focus 0.2,0.5`, nearer 0 for the left, nearer 1 for the right.                                                                  |
| "that's not her", "she looks different"    | Her pictures: `character add` with a few clear photos, which they approve with the story.                                                                                  |
| "I like it, try it another way"            | `post fork --from <slug> --post <new> --world <another>`: the same story in another look, at no cost until it's drawn. The fork waits for their approval like a new story. |
| "that one", "the second"                   | Their pick, as `post show` or `post history` (`pickSteps`) says: on the review page, or with the `shorts-studio … pick` command it gives, in their own terminal.           |

When you can't tell what they mean, show two options on the page and let them point.

## When a look is broken or gone

They never edit a file. When `post show` says a look has a mistake in it, run the step it gives, which changes nothing, and say what's wrong and what you'd change in a sentence or two: "The look's colour setting has a word I don't know, so I'd leave it out. The rest stays. Shall I?" Save it only after their yes. When a look is gone, ask how it looked, or read them the style from `post history`, with what it left out if that's there, and make it again once they say that's it. Ask how it moved and was coloured in the video too: nothing keeps that. Never make one up.

## Finishing

A storyteller's approved draft is the finished video: `post show` names `post finalize` with the draft itself, no editing in CapCut. Ask before posting, and remind them of each platform's AI label as make-shorts says. When a result has a `soundWarning`, the video plays someone else's sound: say so before they look at it, as "This has the sound from the video you saved, and the app may mute it. When you post, turn this video's sound down and add the real one there, if the app lets you." If they also talk over it, that would silence them too: ask them to record their voice alone, and use that instead.
