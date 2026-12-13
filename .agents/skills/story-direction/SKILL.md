---

name: story-direction
description: Direct a short video beat by beat - choose each beat's story moment (hook, setup, tension, twist, vulnerable, payoff, cta), override motion where the image calls for it, and write the hook title and image prompts so pacing, motion and captions serve the story. Use after `beat plan` and before `image generate`, or when a draft feels flat, rushed or monotonous.
compatibility: Any agent with the shorts-studio CLI or its MCP server.
---

# Story direction

How to direct a post's beats. The numbers each choice sets (beat lengths, motion speeds, caption limits) live in [story's numbers](https://github.com/guillempuche/shorts-studio/blob/main/packages/domain/src/story/numbers.ts) (beat lengths, motion by moment, caption limits, voice pace) and [render's](https://github.com/guillempuche/shorts-studio/blob/main/packages/domain/src/render/numbers.ts) (how motion and text are drawn); why, and how strong the evidence is, is in [docs/research](https://github.com/guillempuche/shorts-studio/blob/main/docs/research/README.md). Treat both as starting points: none of the evidence measured 60-second vertical videos.

## The steps

1. `beat plan --post <slug>` and read the transcript beat by beat.
2. Give every beat a **moment** (below), inline: `beat set --post <slug> --beats '[{"beat": 0, "moment": "hook"}, …]'` (over MCP, `beats` is the list itself), or from a file with `--from moments.json`. Name each beat once.
3. `beat plan --post <slug> --by-moment` re-cuts each stretch to its moment's beat length. Read the new beats. `post show` offers this step while beats have moments and no prompts. A plain `beat plan` afterwards keeps the re-cut; only `--force` plans again, which drops the moments' re-cut and any prompts.
4. Write one image prompt per new beat, adding a `motion` only where the default would fight the image (below), and pass them the same way: `beat set --post <slug> --beats '[{"beat": 0, "prompt": "…"}, …]'`, or `--from beats.json`. A blank prompt or a beat named twice is refused.
5. Put a hook title on the script, 3 to 7 words: `script set --post <slug> --text <script> --hook "…"`, or `--file script.md`. A new hook alone keeps the user's approval; `--hook ""` removes it.
6. After the user approves the script and images exist, `draft render`, then watch it.

## Choosing moments

| Moment       | Use it for                                                          | What it does to the draft  |
| ------------ | ------------------------------------------------------------------- | -------------------------- |
| `hook`       | The first 1–3 s: the claim, question or image that stops the scroll | Short beats, punch-in      |
| `setup`      | Context the viewer needs                                            | Longer beats, slow push    |
| `tension`    | Rising stakes, lists, escalation                                    | Beats shorten, faster push |
| `twist`      | The turn, reveal or surprise                                        | Punch-in, then hold        |
| `vulnerable` | Confession, emotion, the quiet line                                 | Long holds, barely moving  |
| `payoff`     | The lesson, resolution, punchline                                   | Pull back to reveal        |
| `cta`        | Follow, comment, save                                               | One long beat drifting up  |
- **Order:** a typical arc is hook → setup → tension → twist → payoff → cta, with at most one or two vulnerable stretches. Not every post needs every moment.
- **The hook carries the post.** The first frame is seen in a quarter of a second: make beat 0 a clear subject (a face or a person where it fits), and say the core idea by about 2.5 s.
- **Mark stretches, not single beats.** Consecutive beats with one moment form a stretch that `--by-moment` re-cuts as a unit; alternating moments every beat makes noise, not rhythm.
- **Keep fast stretches visually related.** Fast cuts help only between related images (same subject, new framing); a new subject needs a longer beat.

## Overriding motion

Each moment brings a motion; set `motion` on a beat only when the image asks for something else:

- `pan-right` / `pan-left`: a wide scene to explore. Right reads as forward and positive for left-to-right readers; left as setback or memory.
- `drift-up` / `drift-down`: hope or resolution / loss or defeat. Small effects; the image matters more.
- `pull-back`: a detail that should reveal its surroundings.
- `hold`: a strong image or a line that should land without movement. Stillness is what gives motion elsewhere its meaning, so a few holds per post help.

## Prompts that suit the direction

Image models' makers agree on how to write a prompt ([image prompting](https://github.com/guillempuche/shorts-studio/blob/main/docs/research/image-prompting.md)):

- One scene in English sentences, subject first: who or what, doing what, where, then light, lens and framing. Not a list of keywords, and in English whatever language the post is in.
- Say what the image shows: "an empty street", not "no people". Keep text, logos and watermarks out with the world's avoid list, which goes to each model the way it reads it; FLUX draws what a "no …" names, so `beat set` warns about it there.
- Name light, lens, film and palette concretely ("low winter sun, 35mm film"). Leave out quality tags such as "masterpiece" or "8k": `beat set` warns about them.
- Leave the look to the world and the likeness to the characters: the request adds the world's style and gives each picture its role.

- Leave room for motion: subjects centred with space around them; pans need a wide scene.
- Fast stretches: keep the same subject or palette across consecutive prompts.
- The twist: change scale, palette or composition sharply from the beat before.
- Captions sit in the lower middle of the frame and the hook title near the top: avoid key details there.
- A person, mascot or product that recurs: name it on each beat that shows it (`"characters": ["maria"]` in `beat set`; `character list` shows who has pictures). Its pictures then go with the request, so it stays recognisable. Name only who's in the picture, and describe them in the prompt by role and place ("maria at the door"), not their face: the pictures carry the likeness, and the request says which pictures show whom. Give each character its traits once, what never changes about it (`character add --name maria --traits "woman in her 60s, short grey hair, green raincoat"`): every beat that names it repeats them, which keeps it the same across images better than pictures alone. New traits keep the approval and the images already made. A beat with characters needs a model that takes pictures (`models list`), so tell the user which one and its price before `image generate`. Changing a beat's characters needs the user's approval again.

- A beat in another look, such as a dream or a memory: give it its own world (`"world": "dream"` in `beat set`; `world list` shows them, `""` goes back to the post's). Its style, model and pictures then go with that beat only. Keep the prompt about the scene: the world adds its look and its avoid list, so "no text" and style words don't belong in every prompt. Changing a beat's world needs the user's approval again. A world can also set how its beats move, look and cut in the draft (`world add --name dream --motion-speed 0.6 --grade faded --glow soft --cut crossfade`; grades are neutral, warm-film, cool, faded and mono, grain fine or heavy, glow soft or strong, cuts hard, crossfade or dip-white). Changing them makes the draft out of date, never the images. A crossfade covers the first 0.3 s of the beat it cuts into, so don't put a punch-in, or the hook's first words, behind one.

## Carrying on from the beat before

A beat can carry on from the one before (`"continues": true` in `beat set`, or `--beat N --continues true`; never beat 0): the image of the beat before goes with its request as one more picture, after its characters' and its world's, so the people, place and light carry over. The user approves the link, not the picture, and setting or clearing it needs their approval again. A storyteller post's `beat plan` turns it on for every beat after the first.

- Use it for one continuous scene told over several beats; leave it off where the story jumps to a new place or time.
- It stops by itself where the world changes, and where the beat before shows the user's own clip or an imported picture.
- It costs on rerolls: making a beat again makes every beat after it that carries on from it, one at a time. The dry run counts and names them; say so to the user before `--yes`.

## When a draft feels wrong

- **Monotonous:** too few moments, or every beat the same length. Mark the stretches more boldly and re-cut.
- **Rushed:** tension or hook stretches too long. Shorten them in the transcript's terms (fewer beats as hook).
- **Static or drifting:** check the motion overrides; remove most of them.
- Re-cutting drops prompts, so settle the moments before writing prompts.
