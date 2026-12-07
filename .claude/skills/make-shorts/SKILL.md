---

name: make-shorts
description: Run the daily short-video loop with shorts-studio - from audio or a brief to a reviewable draft per post, with the user approving each script and its image prompts before anything is spent on images. Use when asked to make, continue or batch short videos, reels or TikToks, or to prepare today's posts.
compatibility: Any agent with the shorts-studio CLI or its MCP server; the CLI needs Node 26 and an FFmpeg with libass (shorts-studio doctor checks them).
---

# Make shorts

The order of the steps. The rules behind them are in [AGENTS.md](https://github.com/guillempuche/shorts-studio/blob/main/AGENTS.md); commands and their flags come from `shorts-studio --help` or the MCP tool list.

## Before you start

1. `doctor`: everything must be ✓. Stop and tell the user about any ✗.
2. `post list`: continue posts already in progress before starting new ones. `post show --post <slug>` names the next step every time.
3. A result with `lengthWarnings` runs longer than a platform takes: past 3 minutes YouTube no longer counts it as a Short, and Instagram stops showing it to new audiences. Take a warning's `fix` yourself only when it's `by: agent`: a shorter script before the user approves it, or shorter music on a dry run. Otherwise tell the user once, with the seconds over, and carry on. A longer post is still valid, and never remake paid audio shorter unasked.

## Flow A: original audio (a reel, a recording, a track)

1. `post create --post <slug> --title "…"`
2. `source import --post <slug> --file <audio-or-video> --origin mine|others|ai --kind speech|music`. Use `others` for someone else's reel: it's a guide track, and the post must be published with the platform's in-app sound.
3. `audio transcribe --post <slug> --dry-run`, then the real run its next step names. It costs a little, counted toward the caps. Add `--language es` only when the auto-detected language is wrong. Music skips this step: `post show` goes straight to `beat plan`.
4. `beat plan --post <slug>`, then direct the beats with the [story-direction skill](../story-direction/SKILL.md): mark each beat's moment, re-cut with `--by-moment`, then write one image prompt per beat.
5. Write the story (hook in the first 3 s, the turn, the CTA): concrete subjects, one idea per image, the brand style is added for you.
6. `script set --post <slug> --text <script> --hook "3 to 7 words"` (or `--file script.md`), after the prompts are set with `beat set --post <slug> --beats <beats>` (or `--from beats.json`). Over MCP both go inline, as `post show`'s next steps write them.
7. **Stop.** Ask the user to read the script and the prompts, and run `script approve --post <slug>` in their own terminal. Never approve it: it refuses without a terminal anyway. Changing a prompt or the audio afterwards needs approving again.
8. `image generate --post <slug> --dry-run`, show the estimate, then run it for real (the CLI needs `--yes` when it costs money; over MCP the user's approval prompt is the gate). When beats name characters (a recurring person or product, set up once with `character add --name <name> --file <pictures>`), use a model that takes their pictures (`--model`, from `models list`) and show the user what the pictures add to the estimate; `post show` lists the pictures each character sends, which the user sees before `script approve`.
9. Look before you render: `draft preview --post <slug> --sheet` (every beat, labelled with its number and start) and `draft preview --post <slug> --at <time>` for a moment you doubt; each takes about a second and comes back as a picture over MCP. Then `draft check --post <slug>`: it lists every problem as data, captions named by their words and start time (`words 41–44 (0:12.4)`). Fix only what it names: `caption fix --word N --text "<word>"` for a spelling, `--drop` for a filler word, `caption break --after-word N` to end a caption there (`--join` to take a break away), `image import` or `image generate --beat N` for a beat with nothing; when `post show` says the safety checker flagged the beat, write a new prompt with `beat set` (the user approves it again) or reroll it with `image generate --beat N --reroll --dry-run`, since the same request is skipped. Check again until it passes, then `draft render --post <slug>` and give the user the path to `draft.mp4` for the evening check. Judge the pictures yourself; tell the user what you changed.
10. **Stop.** The user reviews it with `post review --post <slug> --decision approve|fix|reject` (CLI only). To watch it, they can run `post watch --day today` in their own terminal and open the address it prints in any browser or the Claude app's browser pane: it shows the beat on screen, the strip of beats, slides and covers, reloads when you render again, and saves notes tied to a moment. Never start it yourself, and never post notes to it: notes are the user's. For `fix`, `post show` lists one step per note, naming its beat: change what it names (`beat set`, `image generate --beat N --reroll --dry-run`, `image import`), follow the next steps, and render again. A new prompt needs the user's `script approve` before its image.
    - A note about a word or a caption break is `caption fix` or `caption break`, then `draft check` and `draft render`. Once the user approved a draft its captions are theirs: caption edits refuse, and the user reopens it with `post review --decision fix`.
    - When the user marked beats with `--animate` (usually the hook), `clip animate --post <slug> --beat N --prompt "<how the shot moves>" --dry-run`, show the estimate, then the real run; then `draft render` and hand the draft back for review. Only marked beats can be animated, and a beat cut differently since needs marking again.
11. Once approved: `capcut export --post <slug>`; the user polishes in CapCut desktop (steps in `capcut/README.txt`). Write each platform's copy with `copy set --post <slug> --copy '{"instagram":{…},"tiktok":{…},"youtube":{"title":"…"}}'`: a cover hook, description, hashtags and call to action per platform. It saves copy over a platform's limits but warns, so fix what it names. The user pastes from the post's `copy.md`. Draw each platform's cover with `cover render --post <slug> --platform <p> --at <time>` (or `--beat <n>` for a beat's picture as it is): the cover hook over a picture without captions, in `covers/<platform>.png`. Look at it, and at the `grid` part Instagram's and TikTok's profiles show; the user uploads it as the cover. Then `post finalize --post <slug> --file <final.mp4>`, then `post publish` once per platform. When `post show` lists parts made by AI, remind the user before they upload to turn on each platform's AI label if those parts look real. After they've posted, **ask** them whether they turned it on, and pass their answer as `--ai-label on|off`. Never guess it: the label is the user's act in each app, and shorts-studio only records it. Then `note export --post <slug>` when the user keeps notes (`notes.dir`), and `post archive` when it's done. A day or more later, once a platform's insights show numbers, record what the user reads out (or a screenshot shows) with `post stats --post <slug> --platform <p> --views <n>`, adding any of `--likes`, `--comments`, `--shares`, `--saves`, `--follows`, `--avg-watch-sec`, `--completed-pct` (watched to the end) and `--stayed-pct` (didn't swipe away; on Instagram, 100 minus its skip rate). Record them again on a later day to see how the post grows; the same day replaces, and `--read-on <YYYY-MM-DD>` dates numbers read earlier. Never fetch them from a platform. Then `note export --post <slug>` again, since the day's batch leaves archived posts out. A rejected draft is the user's call: ask whether to rework the post or archive it.
12. An archived post no longer changes: every command that would change it or spend on it refuses, but for `post stats`, and it can't be taken out of the archive. Start a new post for new work.

## Flow B: AI voice or music from a brief

1. `post create`, then write the script with its header: `voice: <name>` (a voice from brand.json's library), `language: <code>` when the voice speaks several, and `music: <what it sounds like>` for music under the voice. Mark lines with `[moment: hook]` (the pace follows it), `[voice: <name>]` for another speaker, `[pause 0.6]`, and the provider's emotion tags such as `[whispers]`. A post with only music has `music:` and no `voice:`.
2. No voice in the library yet: `voice search --language <code> --query <words>`, have the user listen (`voice preview --url <sample>`, CLI only), then `voice add --name <name> --voice-id <id> --languages <codes>` (with `--owner` for a shared ElevenLabs voice; it takes one of the account's voice slots).
3. `script set`, then **stop**: the user approves the script, voices included, with `script approve`. A voice changed in the library afterwards needs approving again.
4. `audio voice --post <slug> --dry-run`, show the estimate, then the real run. Pieces already made are reused at no cost. For music only: `audio music --post <slug> --seconds <n> --dry-run`, then the real run; beat plan then cuts on its beat.
5. Continue from Flow A step 3 (`audio transcribe`, `beat plan`, prompts). With `music:` and a voice, `audio music --post <slug> --under --dry-run` puts the bed under it before the draft; `post show` offers it.
6. The prompts need the user's approval again before images, as in Flow A step 7: the voice-over itself doesn't, since it's the approved script read aloud.

## Flow C: a carousel (5–10 slides people swipe through)

A carousel tells the post's story with its own pictures: a beat's image, an image from `post history`, a frame of a beat's clip, or the user's own photos for a post that's only a carousel. Nothing new is generated for it.

1. Pick 5–10 moments of the story. The first slide's role is `hook`, the last's `cta`; the ones between are `point` or `proof`. Write each as one line of title (at most 8 words, 60 characters) and, only where it helps, a body (25 words, 180 characters). Choose each slide's picture and where its crop sits (`focus`, 0 to 1). `layout list` shows the slide layouts; without one, a slide with an image gets `photo-bottom` and one without gets `text-only`.
2. `carousel set --post <slug> --slides '[…]'` (or `--from slides.json`; `--platforms tiktok` for one platform only). It names every slide that breaks a rule and saves nothing until all pass. Over MCP the slides go inline.
3. `carousel check --post <slug> --platform tiktok` (Instagram also needs `--aspect 4:5` or `--aspect 3:4`): fix each problem it lists with `slide set --post <slug> --slide N …`, then check again. Its warnings don't stop anything: text that can reach under the app's own buttons is the brand's choice, so mention it to the user rather than moving the text unasked.
4. `carousel render --post <slug> --platform tiktok` (and Instagram with its aspect). Look at every `slide-NN.png` it lists before handing it on.
5. **Stop.** The user looks at `carousel/<platform>/` and runs the `carousel review … --render <id>` that `post show` names, in their own terminal. Never review it: it refuses without a terminal anyway. For `fix`, `post show` lists each slide's note: change that slide with `slide set`, then check and render again.

## Five a day

- Morning: take each post to step 7 and hand the user all five scripts at once.
- After approval: steps 8–9 for each approved post; evening: steps 10–11.
- `budget show` before generating, so the day's spend stays visible.
- At the end of the day, `note export --day today` writes every post's note, and `post report --day today` (or `--since`, `--experiment`, `--format csv`) shows how the day went. To compare how posts did, `post report --sort views` (archived posts included), or `--sort completedPct --platform tiktok` for a rate; each platform's numbers say how many days after publishing they were read, so compare posts read at a similar age.
- Re-running any step is safe: finished work is skipped, an interrupted image request resumes without paying again.
- **One agent session per story.** For several stories at once, run one session per post, each naming its post in every command. Sessions share the machine safely: a post renders once at a time, renders wait for a free render slot, and each provider gets a limited number of requests at once, so a command may wait and say who it's waiting for. Over MCP a render that waits too long returns `conflict` naming the holder: wait for it, then `post show`.
- In one shell instead, steps that never ask the user can run on several posts at once: `draft render --day today --parallel 3`, or `image generate --day today --parallel 3 --yes` after the user has seen the dry run, which always goes one post at a time.

## When something fails

Every error has a `fix`: do what it says. `over-budget` means stop and ask the user; never raise caps yourself. `needs-approval` means the step is the user's: stop and ask them. `missing-key` means stop and ask the user to set the key it names. `needs-confirmation` means the run could go ahead: show the user the estimate, then run the same command with `--yes`. A `failed` error that names a setting means stop and tell the user: their caps may not apply until `doctor` passes.

Without `--yes`, a run that can't go ahead fails as the real run would (`over-budget`, `missing-key`, or `failed` for a setting), not with `needs-confirmation`. A run that spends nothing, such as fetching images already paid for, runs without `--yes`.

A dry run never fails for these: its `budget` says whether the real run could go ahead, and if not, `stoppedBy` says what stops it (`settings`, `missing-key`, or a cap such as `caps.dailyUsd`). Its `nextSteps` then start with the user's step for that. When some beats' images are already paid for, a later step fetches them at no cost (`image generate --post <slug> --beat <n,…>`, without `--yes`): run it.

An error's `nextSteps` work like a result's: its first step is what to do about it, and a step whose `by` is `user` means stop and ask the user, as its fix says. A batch fails with its posts' code: `needs-approval` (exit 3) or `over-budget` (exit 4) when they wait on the user, else the code they share, and its fix names the failed posts and the command on just those.

`nextSteps` in every result says what comes next as data, and follows what's out of date, not only what's missing: run a step whose `by` is `agent` (its `tool` and `args` over MCP, its `cli` in a shell), and hand the user each step whose `by` is `user`.
