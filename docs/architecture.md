# Architecture

How shorts-studio is built, and why. [README.md](../README.md) says what it does. [openspec/specs](../openspec/specs) says how each part must behave. For commands and flags, see `shorts-studio --help` or MCP `tools/list`.

## System overview

```
 apps/cli ──────────▶ packages/usecases ◀────────── apps/mcp
 shorts-studio         one Operation per command:     mcp serve (stdio)
 (effect/cli)          params (p.*) → CLI flags       (effect/ai McpServer)
                         + MCP Schema
                       run(input, Context, RunMode)
                       ports: Transcriber, ImageMaker,
                         ClipMaker, MediaTools,
                         ClipTools, Renderer,
                         Downloader
                          │                  ▲
                          ▼                  │ implements
                 packages/domain     packages/providers
                 post, beats,        FAL, Together, ffmpeg,
                 moments, motion,    yt-dlp, Node (settings,
                 captions, errors    keychain, processes)

 SHORTS_DATA_DIR: config.json, brand.json, ledger.jsonl
 SHORTS_POSTS_DIR/mine/<date-slug>/: post.json, history.jsonl, audio/, images/, clips/, draft.mp4
```

The arrows are package dependencies, and they point inward. `domain` depends on nothing but Effect. `usecases` depends on `domain`. `providers` depends on both, because it implements the ports `usecases` declares. Only the apps see everything. Each package lists the packages it may import, so pnpm refuses an import that points the wrong way.

### One operation for both the CLI and MCP

Every command is an `Operation` in `packages/usecases/src/operations/`, listed in `operations/index.ts`. Its parameters are declared with `p.*` (`packages/usecases/src/operation.ts`). That one declaration gives both the CLI flag (kebab-case) and the MCP tool field (camelCase). `apps/cli` turns the list into `noun verb` commands, and `apps/mcp` turns it into `noun_verb` tools. Operations whose `surface` is `cli-only`, such as approving a script, are not offered over MCP. A test lists the MCP tools through Effect's in-memory client and checks that they match the list.

### Ports and providers

An operation takes plain values in a `Context` (folders, settings, `secret()`, `now`, `log`) and asks for outside work through ports (`packages/usecases/src/ports.ts`): `Transcriber`, `ImageMaker`, `ClipMaker` (image to video), `MediaTools` (probing and converting audio), `ClipTools` (probing video and converting it into working copies), `Renderer` (drafts and CapCut clips), `Downloader` and `AttemptHistory` (each post's `history.jsonl`). Each port is an Effect service. Each provider in `packages/providers` is a layer that implements one or more ports, and says which API keys it needs and how `doctor` checks it.

Each paid provider ships its models as data (`FAL_MODELS`, `FAL_VIDEO_MODELS`, `TOGETHER_MODELS`): the endpoint, the unit it's billed by, the price of one, the day that price was checked, and fields sent with every request. A clip model also says the lengths it makes, the field that takes the image and how it writes a length (`clip`), since image-to-video models differ in all three. `modelsFor` (`packages/usecases/src/models.ts`) merges them with `config.json`'s `models`, and `chooseModel` picks one. The use case hands the whole model to the provider, so a model added in `config.json` needs no code. `costOf` prices a call from its model and its units.

`providersLayer` (`packages/providers/src/index.ts`) picks the provider for each job from `config.json` (`transcribe.provider`, `image.provider`, `clip.provider`). A fork adds a provider by writing its module and adding one line to the list for each job it does. No use case changes. Every paid provider (`Transcriber`, `ImageMaker`, `ClipMaker`), and the in-memory fake of it that the use-case tests use, runs the same contract suite for its port, so they can't drift apart.

Settings come in layers: built-in defaults, then `config.json` and `brand.json`, then `SHORTS_*` environment variables, then flags. Each value comes from the highest layer that sets it, and the result is checked against the same Schema that publishes `schemas/config.schema.json` and `schemas/brand.schema.json`. A variable names exactly one setting (`SHORTS_CAPTIONS_FONT_SIZE` is `captions.fontSize`), so setting one never hides the rest of the file; `models` are set in `config.json` only (`packages/providers/src/node.ts`). A variable that isn't valid is left out and the others still apply, also when `config.json` itself isn't valid; then its own values fall back to the defaults, and `doctor` names the problem. A key in either file, or a `SHORTS_*` variable, that names no setting is a problem too, named with the closest setting (`closest` in `packages/domain/src/closest.ts`); the file's other settings still apply. A second decode with `onExcessProperty: "error"` finds those keys. `SHORTS_DATA_DIR`, `SHORTS_POSTS_DIR`, a provider's `SHORTS_<P>_URL` and the installer's `SHORTS_INSTALL_DIR` and `SHORTS_VERSION` aren't settings. Each problem (`settingsIssues`) names its file or variable and what it puts at risk: the caps (`config.json` dropped, or a cap's key or variable), the brand's style, or one setting. `capsFrom` says where each cap was set: its default, `config.json`, or a variable. API keys come only from the environment or the macOS Keychain, as `Redacted` values, so a key printed by mistake shows `<redacted>`.

Tests sit next to the module they test (`beats.ts` and `beats.test.ts`). Use-case tests provide in-memory fake ports; provider tests run against a local fake of the service.

### Errors

Every command fails with one `ShortsError` (`packages/domain/src/errors.ts`). It always says what went wrong (`message`) and what to do next (`fix`). A step that throws instead of failing still ends as one, with code `failed` (`defineOperation`), so `--json` and MCP keep their error shape whatever broke; its trace goes to stderr for the bug report. Its `reason` is a tagged error (`NotFound`, `Usage`, `OverBudget`, `MissingKey`, `ProviderFailed`, `Refused`, `RequestEnded`…), so code handles one kind with `Effect.catchReason`. The reason sets the stable `code` that scripts and agents match on, and the exit code.

When the fix names a step, the error also holds `nextSteps`, in the shape results use (see [Agent interface](#agent-interface)): a post not found gives `post_show` for each post that's its slug with a date in front, else `post_list`; a setting that can't be used gives `config_check`, then the user's fix. A step only the user can take, such as an approval, setting an API key or a CLI-only download, is `by: user`, and its fix starts "Ask the user to …". `fix` stays text, the same on both surfaces. The step builders live in `packages/usecases/src/steps.ts`, apart from `operations/post.ts`, so the post store, the inputs and the ledger can build steps too.

## Data flow

### Import

`source import` uses ffmpeg to convert any audio or video to `audio/audio.m4a`. It records the duration, hash, origin (`mine`, `others`, `ai`) and kind (`speech`, `music`). Before that it refuses, with `usage` and naming the file given, a folder, a file ffprobe can't read, one with no audio track, and audio whose loudest point is at or below −60 dBFS (`SILENT_DB` in `packages/usecases/src/operations/source.ts`): speech and music peak far above it, and digital silence reads about −91, so a silent post would otherwise be paid for at transcription. `image import` takes a file only by its first bytes, JPEG, PNG or WebP, and names the copy by what it holds.

`clip import` puts a video on a beat, in place of its image (`packages/usecases/src/operations/clip.ts`). Every clip source fills this one slot (`BeatClip` in `packages/domain/src/clip.ts`): the user's footage now, AI clips later. ffprobe says what the video is, as shown: a file with no video stream, cover art in an audio file or a still image is refused with `usage`. The clip is converted once (`packages/providers/src/ffmpeg-clip.ts`) into a working copy in `clips/`: from `--from`, at most 60 s, upright, 30 fps at a steady rate, SDR BT.709, scaled so a 1080×1920 crop fits whole (`workingSize`). HDR (HLG, PQ, and Dolby Vision through its HLG or HDR10 base layer) is tone-mapped with ffmpeg's `zscale`; without it, or for colours that can't be converted safely (Dolby Vision profile 5, wide gamut with no transfer tag), the import fails with `missing-tool`, and `doctor` warns ahead of time. The copy is named by the original's hash, the start frame and the converter's version (`ClipTools.convertVersion`), so the same clip from the same start is converted once, and a new way of converting never reuses an old copy. Every new start makes another copy, and `clips/` isn't cleaned up. Converting holds the post's render lock and a render slot, like a render. A clip must cover its beat, counted in the working copy's frames, unless `--hold` keeps its last frame; the import checks before converting, from the probe, and again after, from the copy. `clip remove` takes it off and keeps the copy.

### Transcribe

`audio transcribe` sends the audio to the transcription provider (Together's Whisper large-v3 by default). It writes `transcript.json` with every word's start and end. Like every paid call, it reserves its price first, for the audio's minutes, but it needs no `--yes`.

### Beats and prompts

`beat plan` (`packages/domain/src/beats.ts`) groups words into phrases of 1.5–3 s. It cuts at pauses of at least 0.25 s or at sentence ends, and lays the beats back to back from 0 to the end of the audio. Long silences are split. Audio without words gets beats of equal length.

Next, the agent marks each beat's story moment with `beat set`. Then `beat plan --by-moment` cuts each stretch of one moment again, to fit that moment's length range. Last, the agent writes one image prompt per beat; a beat with a clip needs none, and takes no motion.

Cutting the beats again, by moment or from scratch, keeps a clip on the new beat that starts on the same frame as its old beat (`carryClips`), worked out under post.json's lock so a clip imported meanwhile counts. A clip with no such beat is dropped only with `--force`, as prompts are, and the result names it; its working copy stays in `clips/`.

Moments, length ranges and motions are defined in `packages/domain/src/direction.ts`. The research behind them is in [docs/research](research/README.md).

### Images

`image generate` (`packages/usecases/src/operations/image.ts`) needs the approved script. `script approve` records the script, the audio and every beat's image prompt, so a change to any of them needs approving again. It works on each beat whose image is missing or out of date, leaving out beats with a clip unless `--beat` names them, since the draft shows the clip. For each one, it:

1. reserves the estimated cost in the ledger;
2. sends the request to FAL's queue;
3. saves the request in `post.json`;
4. checks back until the image is ready;
5. downloads it;
6. settles the reservation.

It works on three beats at a time. One real run at a time makes a post's images: it holds `images.lock` in the post's folder for the whole run, and `image import` and `beat plan` hold it for their write. It's taken before `post.json`'s or the ledger's lock, never while holding them, so they can't deadlock. A second run waits for it as for any lock, then fails with `conflict`, naming the first run's process and command. Under the lock, the run reads `post.json` again and fetches every chosen beat's saved request, in a pass of its own, before it reserves a new one, so a cap that stops a new request can't leave a paid one behind. It does so whatever the plan: a request sent for an earlier prompt, seed, model or style is fetched and settled too, and the beat gets a new request only if that image no longer fits (`fetchesSaved` in a dry run's plan). A saved request held by another image provider can't be fetched, so the run refuses that beat with `conflict`. Before anything changes, the run refuses on a setting that can't be used only when it would pay for something, and on a missing key only when it would send or fetch; so a run that only fetches saved requests goes ahead next to a broken setting.

Steps 1 to 3 run in a fiber that Ctrl-C doesn't stop. The run says on stderr that it waits up to 60 s for the provider's answer, saves the request, then stops, and the next run resumes it. No command drops a saved request before it's fetched: `--reroll` and `image import` refuse a beat that has one, and `beat plan` refuses while any beat has one, with `conflict`. They name `image generate --post <slug> --beat <n> --model <m>`, with the model that sent it, which fetches it at no cost; when the beat changed since its request, they say that run also pays for a new image. A reroll saves its new seed in the same write as its new request, so a reroll stopped before sending keeps the old seed. When a cap stops a run part-way, the `over-budget` error also names the beats it saved and the ones paid for but not fetched, with that free fetch.

### Attempts

Every image a beat gets is an attempt, kept in a file of its own that never moves (`images/beat-03-<id>.jpg`), with a line in the post's `history.jsonl` (see [history.jsonl](#historyjsonl)); `post.json` names the beat's current attempt (`image.attempt`). A run records every image it fetches, also a saved request its plan no longer needs, so nothing paid for is dropped. A generated attempt's id comes from its reservation's ledger id, so fetching a request again after a cut-off write gives the same file and line. `image import` records its copy the same way, at no cost.

`image generate --try` makes one image per model in `--model a,b`, from the beat's prompt and seed (its next seed with `--reroll`, which stays unsaved), beside the beat's image (`image-try.ts`). A model whose image for that prompt and seed is the beat's, or is in the history with its file, is skipped at no cost. A try is a paid request like any other, saved in `beat.pending` with `tried`, but it changes neither the beat's image nor its seed, so a beat's tries run one after another. A later run fetches a saved try first and keeps it beside the beat's image, unless that run planned exactly its image, which it then makes current instead of paying again; fixes and next steps fetch a saved try with `--try` and its model. `--try` refuses a beat whose own request is saved and not fetched.

`attempt pick` and `attempt reject` record the user's verdicts, so they're CLI-only, like `post review`. Pick makes an attempt the beat's image again, with its seed, under `images.lock`, and marks it `picked`: `image generate` keeps a picked image as it keeps an imported one, unless the beat is rerolled or its prompt changes. It refuses an attempt from another prompt than the beat's (that image would need approving again), a beat with a saved request and a file that's gone. `post history` lists the attempts and `attempt report --by model` counts them; an attempt counts as kept when the user picked it, or when it's the current image of a post whose draft the user approved, finished or published.

### Draft

`draft render` groups the transcript's words into captions within reading limits (`packages/domain/src/captions.ts`) and writes `captions.srt`. It hands the `Renderer` the beats, the audio, and the text to draw: the caption groups, their style and the optional hook title. The ffmpeg renderer runs one ffmpeg command (`packages/providers/src/ffmpeg-render.ts`) that:

- upscales each image and moves it for exactly its beat's frames, with the motion its moment calls for (or its override);
- or, for a beat with a clip, cuts its working copy to exactly the beat's frames and crops it to 1080×1920 at its focus, with no zoom or pan; a held clip repeats its last frame;
- joins the beats in order;
- draws the captions and hook over them, unless there are none (see below);
- adds the audio, with the own sound of each clip set to `under` mixed beneath it at `CLIP.underDb` (never sound from origin `others`), through a limiter;
- encodes H.264 at 1080×1920 and 30 fps.

Each clip beat is its own input and its own piece of the filter graph, joined by the same `concat` as image beats, so a post without clips renders with exactly the arguments it had before clips. `draft render` refuses a clip whose working copy is gone (`not-found`) or that its beat outgrew after a re-cut (`conflict`), naming `clip import` with an earlier `--from` or `--hold`.

`render.text` chooses what draws the text. With `ass` (the default), the renderer writes `captions.ass` beside the post and libass burns it in. With `takumi`, the `TextLayers` service (`packages/providers/src/takumi.ts`) draws each distinct text state once with Takumi, from the `bold-outline` layout (`takumi-layout.ts`), as raw RGBA pictures of the text band: the rows the hook and captions can reach. They stream into the same ffmpeg run's stdin (`piped.ts`), one per frame, and are blended in the video's own 4:2:0 format over that band only. ffmpeg runs as a scoped resource: whether the render ends, fails or is cancelled, it is stopped and waited for before the render slot frees. Takumi's fonts are the files in `captions.fontsDir` (`fonts.ts`), `captions.font` first, then its built-in Latin font; sizes follow libass's, from each font's own metrics. A video with no text, such as a CapCut clip, never loads Takumi.

Every renderer takes its timing from the domain, in whole frames, so changing renderer never moves a beat or a caption: `motionAt` (`direction.ts`) gives a beat's zoom and view on each frame, and ffmpeg's zoompan expressions are built from the same numbers; `textAt` (`text-timeline.ts`) gives the caption, the words highlighted so far and the hook on each frame, from frame round(t·30). ASS times are written one centisecond before their frame, because ffmpeg hands libass each frame's time cut down to whole milliseconds. Takumi's pop-in and hook slide-in (`TEXT_MOTION` in `direction.ts`) start on those same frames.

`draft render` and `capcut export` hold the post's `render.lock` for the whole run, so a second render of the post waits instead of writing the same files, then finds the draft up to date. Under it they hold one render slot (`render.slots`), so the machine never runs more renders than its memory allows (`packages/usecases/src/slots.ts`).

### After the draft

The user runs `post review` (CLI-only) to approve, ask for a fix (with notes per beat) or reject. The review stores the draft's hash, so a new render needs a new review.

`capcut export` (`packages/usecases/src/operations/capcut.ts`) renders one clip per beat, with its motion, or its cropped video and own sound, and exactly its frames from the draft. It also writes the audio (left out when it's someone else's), `captions.srt` and a clean draft. `--mute` also leaves out every clip's own sound. When Takumi drew the draft's text and the look is still the one the draft recorded, it adds `text-overlay.mov`: the same text alone, in ProRes 4444 with transparency, in the same render slot. `post show` and the export's README name each beat whose clip is someone else's video.

`post finalize`, `post publish` and `post archive` record what happens after CapCut.

`capcut export`, `post finalize` and `post publish` refuse a draft whose current review doesn't approve it, by who acts next (`refuseUnapproved` in `packages/usecases/src/operations/post.ts`): while it waits for the user's review, `needs-approval`, naming `post review --decision <decision>`; when the user rejected it, `needs-approval`, asking them whether to rework the post or archive it; when the user asked for fixes, `conflict`, naming each note and `draft render`, since the fixes are the agent's. `post finalize` and `post publish` check again under the post's lock, so a post archived or reviewed again meanwhile records nothing. `capcut export` works whenever the current review approves the draft, also after the final video. `post publish` takes an approved draft, a final video or a post already published (to add another platform); `post finalize` refuses a post that's already published (`conflict`, naming its platforms).

An archived post no longer changes. Every command that changes a post or spends on it refuses an archived one with `conflict` right after its first read, before it reserves or writes anything (`refuseArchived` in `post-store.ts`); `post show`, `post history` and `post archive` still work, and archiving again keeps the first time. Archiving deletes the files of the attempts not kept and shown by no beat (an image, or an AI clip's video), under `images.lock`, and keeps `history.jsonl`; it refuses while a beat's image or clip request is paid for and not fetched, since an archived post can't fetch it. There's no command to take a post out of the archive. A CLI run that selects posts by `--day` or `--in-stage` leaves archived posts out, unless it selects stage `archived`.

### AI clips

The user marks beats for AI video when they review a draft (`post review --animate 0,7`). A mark records the beat's first and last frame in `post.json` (`marks`), apart from the review, so it counts across later renders and reviews while the beat keeps those frames, and never for a beat cut differently that took its number. `clip animate` (`packages/usecases/src/operations/clip-animate.ts`) refuses any other beat with `needs-approval`.

It asks the clip model for the shortest of its lengths that covers the beat and one frame more, and refuses before spending when none does, naming the longest. It reserves the cost of that length, since that's what's billed, then sends a 1080×1920 JPEG of the beat's image (`ClipTools.still`) inline with the motion prompt. Like an image, the request is sent in a fiber nothing interrupts and saved on the beat (`clipRequest`) before waiting; it stays there until the clip is on the beat, so a run cut short at any point is finished later at no cost, and `beat plan`, `clip import`, `image import`, `attempt pick` and `post archive` refuse while it's there. The video is streamed into `clips/ai-beat-NN-<id>.mp4`, recorded as a `clip` attempt and settled under `images.lock`, in one request slot of the provider (FAL's, shared with its images). Then, with `images.lock` released, it's converted like an imported clip under the post's render lock and a render slot, so the two post locks are never held together. It goes in the beat's clip slot with origin `ai`, muted, its `ai` record naming the model, motion, image hash, length and attempt; a clip up to `CLIP.aiShortSec` (0.5 s) short holds its last frame, and a shorter one stays an attempt only.

An AI clip whose beat shows another image since (`image generate --reroll`, `image import`, `attempt pick`) is out of date (`image-changed` in `freshnessOf`): next steps name `clip animate` again or `clip remove`, and `draft render` refuses it. `attempt pick` puts an earlier clip back, converted again, only while the beat shows the image it was made from (`clip-pick.ts`).

### Saved collections

`source download --collection` runs the user's own yt-dlp on the URLs in `<posts>/saved/<name>/urls.txt`. It keeps a download archive and pauses between downloads. It refuses a urls.txt with no URL before running yt-dlp, and fails with `provider`, with yt-dlp's error lines, when nothing new came down. `source transcribe --collection` writes transcripts with word times next to the audio. Its result lists each failed file with its error's code and fix (`failures`), and after a dry run or failed files it gives `next` and `nextSteps`.

## Data model

### post.json

The Schema lives in `packages/domain/src/post.ts`. `pnpm schemas` writes it to `schemas/post.schema.json`, and `schema show` prints it along with each command's schemas.

Only `updatePost` (`packages/usecases/src/post-store.ts`) writes the file, always to the folder it read it from, and only while the file's `slug` names that folder, so a copied folder can't write over the original. It takes the post's lock file, reads the file again, makes the change, replaces the file in one step, and adds 1 to `revision`. Long operations don't hold the lock the whole time. Instead, they save each finished piece with a short update.

Every generated output stores an `inputHash`. It covers the output's inputs, the hashes of the earlier outputs it was built from, and the version of the code that made it (`PLANNER_VERSION`, `RENDERER_VERSION`). An output is up to date only while that hash matches. So an edited prompt or a re-cut beat also makes everything built from it out of date.

The draft keeps two apart. Its `inputHash` covers the post's own inputs (audio, transcript, beats, images, clips, hook) and the video renderer's version; `capcut export` checks only that, because the clips must match the approved draft. Its `look` records how the text was drawn: the text renderer, its version, and one hash of the caption style and the layout and timing numbers. A new look renders a draft again while it waits for the user's review, and after a fix request, since the look may be the fix. An approved or rejected draft is left alone: next steps don't render it, and `draft render` keeps it unless `--force`, since rendering would need a new review. Drafts from before the split have no `look`, and their `inputHash` is checked with the formula of that time (`legacyDraftInputHash`), so their approvals still export, until a beat gets a clip, which that formula can't see.

Three outputs also record what they were made from, so later steps can tell when the post's own inputs changed: a transcript its audio's hash (`transcript.audioHash`), a beat plan the hash it was cut from before any re-cut by moment (`beats.sourceHash`), and a generated image its beat's prompt without the brand's style (`image.prompt`). Next steps and the commands that use an output (`beat plan`, `draft render`) ask `freshnessOf` (`packages/usecases/src/freshness.ts`), which counts an output out of date only when the post's own inputs changed: the audio for a transcript, the transcript (or the audio, for music) for beats, a beat's prompt or seed for its image, or an image request in flight or a file that's gone. A new provider, model or brand style doesn't count, so nothing already paid for is sent back to be made again; `image generate` keeps its own hash rule when it runs. The draft follows `draft render`'s own rule, since rendering again is free. Posts made before these fields existed are judged by recomputing their hashes, and each output records its inputs the next time it's made.

`stageOf` works out the stage from `post.json`. The stage itself is never stored.

### history.jsonl

Each post's `history.jsonl` (`packages/domain/src/attempts.ts`, written by the `AttemptHistory` port's file layer in `packages/providers/src/history.ts`) is only ever added to, like the ledger: an `attempt` line per image (job, beat, provider, model, prompt, seed, the brand's style, cost, file, experiment, `tried`) and a `verdict` line per pick or rejection, the latest of which counts. Lines are written only under the post's lock, in the same `updatePost` as the change to `post.json` they go with. A reader without the lock leaves out an unended last line, since a writer may be halfway through it; under the lock it fails as the ledger does. A line repeated by a line-by-line merge counts once. An AI clip's line has job `clip`, the hash of the image it was made from (`image`) and the length asked for (`seconds`); voices and music will add their own `job`, so lines already written keep reading. A build older than a line's `job` can't read that history, so every machine that shares the data folder needs the same version.

Posts from before the history keep their images without an attempt id. The first time such an image is replaced, the same write records it with `before: true` and its cost unknown, so it can still be picked back.

### Ledger

`<data>/ledger.jsonl` (`packages/usecases/src/ledger.ts`) is only ever added to. Each paid call adds a `reserve` entry before it starts, then a `settle` entry at the reserved amount or a `release` entry. Each entry records the units and the price of one. Reservations are checked against `caps.dailyUsd`, `caps.monthlyUsd` and `caps.postUsd` under one lock that every process shares, with days and months in the machine's time zone (`packages/usecases/src/days.ts`). Times are written in one form (`toISOString`), so they compare as strings; a line in another form, or with a negative amount, makes the read fail. What to do with such a line is the user's decision, since the caps are checked against it. The exception is an unfinished last line from a write that was cut off, which is safe to remove: a reservation's line is written before its request is sent, and a cut-off settle or release leaves its reservation counted in full.

A reservation is freed only when the failure proves nothing was billed (`nothingBilled`): a refusal (`Refused`, an HTTP 4xx on a submit), a job the provider reported failed (`RequestEnded`), a request that never left the machine (`NotSent`: a refused connection, a name that didn't resolve, a failed TLS handshake), or a call that stopped before sending, such as on a missing key. Anything else stays counted: a 5xx, a timeout, a connection reset that may have come after the request was written, or any failure while checking on a request the provider already took. `providerFailure` and `readFailure` (`packages/providers/src/env.ts`) sort each HTTP failure into these reasons, and each fix starts by saying whether the cost was counted.

## Agent interface

Results go to stdout. Progress and log messages go to stderr. With `--json`, stdout holds exactly one object, even when a command is given a flag or value it doesn't take, or is interrupted: `{ ok: true, outputVersion, command, result }` or `{ ok: false, outputVersion, command, error: { code, message, fix, nextSteps? } }`, and `--version` prints `{ ok: true, outputVersion, command: "version", result: { version } }`. With `--json`, `--wizard` isn't offered, and a `--json=` value that's neither a yes nor a no word is a usage error. A usage error names the flag meant for the known mix-ups: `--in-stage` for a batch command given `--stage`, `--stage` for `post list` given `--in-stage`, and `--post a,b` for `--post` given twice (`usageHint` in `apps/cli/src/cli.ts`). A run that selects more than one post (`--post a,b`, or `--day` or `--in-stage` matching several) holds `results`, one per post, in place of `result`. Posts go by `--post`, or by `--day` and `--in-stage`, never both. When posts fail, the batch fails with the code they share, else `over-budget`, else `needs-approval`, else `failed` (`batchCode`), so its exit code says when the posts wait on the user; its fix names the failed posts, and for any other code the same command on just those posts. A post whose post.json can't be read fails as its own result in a batch by `--day`, and is left out of one by `--in-stage`, named on stderr; `post list` lists it apart, under `unreadable`. An interrupted run fails with `interrupted` (exit 130), printed from `Effect.onInterrupt` in `leaf` (`apps/cli/src/cli.ts`); its fix names the command to run again, and for `image generate` says saved requests are fetched without paying again and to leave out `--reroll`. A failed MCP call returns the same error object with `isError: true`. Arguments that don't match a tool's Schema, including a field the tool doesn't take (a misspelt `dry_run`), get the MCP library's own error instead, naming the field and the fields the tool takes: a JSON-RPC error on 2025-06-18, and a result with `isError: true` on 2025-11-25 and 2026-07-28. Every tool's input, as `tools/list` and `schema show` publish it, says `additionalProperties: false` (the tools are marked `Tool.Strict`), and so does each object inside it, such as an item of `beat_set`'s `beats`.

Content an agent writes goes inline, so an agent with only the MCP tools reaches the user's approval: `script_set` takes the script as `text` or from `file`, and `beat_set` takes a `beats` list (`p.json` in `operation.ts`: the Schema itself over MCP, JSON text on the CLI), a JSON file (`from`), or one beat's settings. Each takes exactly one of its forms. A relative path is read from the folder shorts-studio runs in, which for MCP is where the server started, and an error about the file names its full path. Input that can't be right fails with `usage` before anything is saved, reserved or sent: a blank prompt or a beat named twice, an empty script or a hook outside 3–7 words (`HOOK_LAYOUT`), a `--beat` that isn't a beat of the post, a post name that's empty, too long or starts with a date that doesn't exist, and a published URL without an `http`/`https` scheme and a host.

Every result that moves a post on holds `next`, the command as text, and `nextSteps`, the same steps as data (`nextStepsOf` in `packages/usecases/src/operations/post.ts`). The steps follow what's out of date, not only what's missing, through `freshnessOf` (see [post.json](#postjson)): a transcript of other audio sends the post back to transcription, beats cut from an earlier transcript to `beat plan --force` (saying how many prompts it drops), an image that no longer matches its beat's prompt and seed, has a request in flight or lost its file to an images dry run for just those beats, and a draft that `draft render` would render again before the user's review or the export. Music skips transcription. When beats have story moments and no prompts, the re-cut by moment is offered first. At `needs-fix` the user's notes come first, one step each. A finished or published post gets only its publishing steps, and an archived one none. Each step says whether it's the agent's or the user's (`by`). An agent's step has its MCP tool and arguments (`tool`, `args`) and its CLI command (`cli`); a user's step, such as an approval, has no tool. A placeholder the agent fills in first, such as `<final.mp4>`, `<script>` or `<beats>`, is listed in the step's `fill`; the script and beats steps pass them inline (`script_set { text }`, `beat_set { beats }`), and the beats step's note names the beats to fill and the item shape. A spending step is its dry run first, and that dry run's next step is the real run when it could go ahead (`nextAfterDryRun`). When it couldn't, the steps start with the user's for what stops it: setting the key it names, deciding about the cap, or fixing the setting, followed by the agent's `config_check`. When some chosen beats have requests already paid for, a later step fetches them at no cost (`image_generate` with just those beats, no `--yes` in its `cli`), unless a missing key stops that too.

`mcp serve` speaks MCP 2026-07-28, where each request carries its own version, and 2025-11-25 and 2025-06-18 for clients that start with `initialize` (`MCP_PROTOCOLS` in `apps/mcp/src/mcp.ts`).

A dry run's result holds `budget`: what's left today, this month and on the post, and whether the real run could go ahead. It checks, in order, the settings (when there's something to pay for), the keys the real run would call the provider with (by presence, and even at $0, since fetching needs them), then the caps. When it couldn't go ahead, `stoppedBy` names what stops it (`settings`, `missing-key`, or the cap), and `why` and `fix` are the real run's message and fix. A batch dry run counts what it planned for earlier posts. When a spending command runs without `--yes`, the CLI runs its dry run first and reads that `budget` (`attempt` in `apps/cli/src/cli.ts`). When the run could go ahead, the one object holds both the estimate (`result`) and the request for confirmation (`error`, `needs-confirmation`). When it couldn't, the error is what the real run would fail with: `over-budget` past a cap, `missing-key` without a key, `failed` on a setting. When its estimate is $0, such as fetching requests already paid for, it runs for real, since `--yes` confirms spending and there's none; that run, being unconfirmed, still refuses anything that turned out to cost money. In a batch, each post gets its own outcome. While a setting in `config.json`, `brand.json` or a `SHORTS_*` variable can't be used, or names no setting, a paid call fails before it reserves anything, saying what's at risk: caps that may be the defaults, images without the brand's style, or one setting at its default. Other CLI commands name the setting on stderr, and `budget show` and `models list` list them in their result (`settingsIssues`), since an MCP client sees no stderr. An MCP server reads the settings and its environment when it starts, so it needs a restart after they're fixed; a key added to the macOS Keychain is read on every call. `config check` (`doctor`) also checks the data and posts folders and the ledger, and gives each row that isn't ok the code a command would fail with because of it (`code`: `failed`, `missing-key` or `missing-tool`), printed beside each blocking problem. `doctor` itself still fails with `missing-tool`.

Spending commands take `--dry-run` and need `--yes` on the CLI when they'd spend money, except transcription, which costs under a cent a post and runs before there is a script to approve. Every spending step in `nextSteps` is its dry run first, transcription included, as the MCP server's instructions ask. Over MCP they take `dryRun` instead, and the client's approval prompt does the job of `--yes`. `script approve` and `post review` refuse to run unless stdin is a terminal, and in a shell where an agent's marker is set (`CLAUDECODE`), so an agent can't record the user's decisions.

### Exit codes

| Code | Meaning                              | Error codes                                                                                                    |
| ---- | ------------------------------------ | -------------------------------------------------------------------------------------------------------------- |
| 0    | Success, including `--dry-run`       |                                                                                                                |
| 1    | Failed                               | `failed`, `not-found`, `conflict`, `stale`, `missing-tool`, `missing-key`, `provider`                          |
| 2    | Usage error                          | `usage`, and unknown flags or commands                                                                         |
| 3    | Needs `--yes` or the user's approval | `needs-confirmation` (the run could go ahead: check the estimate, then `--yes`), `needs-approval` (the user's) |
| 4    | A spending cap would be passed       | `over-budget`                                                                                                  |
| 130  | Interrupted (Ctrl-C or `kill`)       | `interrupted`                                                                                                  |

## Key decisions

**Why one list of operations for the CLI and MCP, not two codebases:** an agent and a person must see the same commands with the same parameters. Building both from one declaration keeps them from drifting apart, and the parity test proves it.

**Why ports as Effect services, and plain values in `Context`:** the outside services are what a fork swaps, so each is a port with its own layer, chosen from the settings. Folders, settings and the clock never change shape, so they stay plain values that a test builds directly.

**Why a workspace of packages, not folders in one package:** package dependencies make the layers a rule, not a habit. The domain can't import a provider, because pnpm doesn't link one into it.

**Why `spawn` with `stopWhenAborted`, not Effect's process spawner:** on macOS and Linux, Effect's spawner starts each program in its own process group. When the run is interrupted, it stops that whole group. But if Node dies before it can, as when the terminal closes, the program keeps running, while one started with plain `spawn` is in the terminal's process group and gets its signal too. Effect's spawner also waits without limit for a program to exit after SIGKILL; `attempt` waits at most 10 s. The CLI provides a stub in its place (`apps/cli/src/platform.ts`), since `effect/cli` asks for one but never starts a program.

**Why models as data, not code:** models change often, and the same job is worth trying with several. A new model from a family a provider already handles is a `config.json` entry, and old ledger lines keep the price they were made with.

**Why keep a reservation when the outcome is unknown:** a gateway can answer 5xx after the provider took the job on, and a dropped connection says nothing either way. Freeing those would let the caps count less than was billed.

**Why reserve before sending, not record after:** if five posts generate at once, each would pass a check made after the fact. Reserving under one lock makes the cap hold.

**Why slots are lock files in the cache folder, not an in-process semaphore:** the user runs one agent session per story, each its own process, so only files count every run on the machine. A pool of N slots is N lock files (`render-0.lock`, `provider-fal-2.lock`, …) under `<cache>/slots/`, taken with the same stale rules as every lock. The cache folder is the machine's own, because the data folder may be synced: a slot naming another host is left over, while a post's or the ledger's lock naming another host waits out its bound, then fails `conflict` naming that host. Locks are always taken in one order, a post's render or images lock, then a slot, then `post.json`'s or the ledger's, so they can't deadlock. Over MCP a wait for a post's render or a render slot gives up after 60 s with `conflict`, since clients give up too; on the CLI it waits until free, for at most 30 minutes.

**Why an append-only history beside post.json, not attempts inside it:** post.json changes on every write, so two machines would conflict when merging it, while lines only added merge line by line (`merge=union`). The history also keeps the cost and prompt of attempts the post no longer shows, without making `post.json` grow with every reroll. Files never move, so a line's `file` stays true and picking an attempt is only pointing the beat at it.

**Why save the provider's request before waiting, not retry the call:** sending a request again can bill twice. Checking on the saved request after a crash can't.

**Why images 25% larger than the frame:** otherwise motion (zooms up to 15%, pans and drifts) would show the image's edges or have to upscale it. Also, ffmpeg's `zoompan` jitters on frames it hasn't upscaled.

**Why motion by story moment, not the same zoom on every beat:** the same movement all the time gets tiring. Moving in, pulling back and holding still each do a different job in a story ([docs/research/motion.md](research/motion.md)).

**Why approve the script, not only the draft:** rejecting a script costs nothing. Rejecting a finished draft wastes every image in it.

**Why Takumi for styled text, not a browser or more ASS:** ASS can colour and fade text, but not pop it in, put a shape behind it or lay out a slide, and it can't draw colour emoji. A headless browser drew the same frames but tripled the render time and needed Chrome and gigabytes of memory. Takumi lays out HTML-like trees in Rust in-process: a 66 s draft took 26.9 s against 23.2 s with ffmpeg alone, with identical frames on every run. It's young, so it's pinned to one version, which is part of every draft's look, and ASS stays the default until it has passed more languages ([measurements](research/text-rendering.md)).

**Why local FFmpeg, not a render API:** there are no per-minute fees, it works offline and behind a VPN, and the beat timing stays exact.
