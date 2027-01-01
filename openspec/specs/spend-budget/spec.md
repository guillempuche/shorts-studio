# spend-budget Specification

## Purpose

Spend money only on what was approved, and never pay twice. This covers the script approval step, the spending ledger and its caps, dry runs, and resuming paid requests.

## Requirements

### Requirement: Paid calls SHALL reserve their cost within the caps

Each paid call SHALL reserve its estimated cost in the ledger before it is sent. Entries are only ever added to the ledger. Reserving SHALL happen under one lock that every process shares. The call SHALL fail with `over-budget` when it would pass the daily, monthly or per-post cap.

#### Scenario: Two calls at once

- **WHEN** two calls reserve at the same time
- **AND** each fits the cap on its own, but not both together
- **THEN** exactly one succeeds

### Requirement: A submitted request SHALL be resumed, not paid again

A command SHALL save the provider's request id and result URLs in `post.json` before it waits for the result. Sending a request and saving it SHALL finish together, even when the run is interrupted while sending. A later run SHALL check on that saved request instead of sending a new one, and no command SHALL drop it before it's fetched, unless the provider reports it ended or no longer keeps it. One run at a time SHALL make a post's images.

#### Scenario: Interrupted after sending

- **WHEN** a run is interrupted after it sends a request
- **AND** it runs again
- **THEN** the provider got one request
- **AND** the ledger holds one reservation

#### Scenario: Interrupted while sending

- **WHEN** a run is interrupted while the provider is still answering a request
- **THEN** the request is saved in `post.json` once the provider answers
- **AND** the next run resumes it instead of sending another

#### Scenario: Two runs on one post

- **WHEN** `image generate --yes` is making a post's images
- **AND** a second `image generate --yes` starts on the same post
- **THEN** the second sends nothing
- **AND** after waiting for the lock, it fails with `conflict`, naming the first run's process and command

#### Scenario: Saved requests come first

- **WHEN** beat 3 has a saved request and beats 0 to 2 have no image
- **AND** `image generate --yes` runs
- **THEN** beat 3's image is fetched before any new request is sent

### Requirement: A dry run SHALL spend nothing

With `--dry-run`, or without `--yes` on a CLI command that needs it (`yes` over MCP), a spending command SHALL report what it would make, the estimated cost, and whether the real run could go ahead: the keys it would call the provider with are set, and the estimate fits the caps, counting what a batch dry run planned for earlier posts. When it couldn't, it SHALL name what stops it. It SHALL change nothing. Transcription SHALL take a dry run, but SHALL NOT need `--yes` or `yes`.

#### Scenario: Without --yes

- **WHEN** `image generate` runs without `--yes`
- **AND** its estimate is above $0 and fits the caps
- **THEN** it prints the estimate
- **AND** it exits 3

#### Scenario: A transcription dry run

- **WHEN** `audio transcribe --dry-run` runs on 2 minutes of audio
- **THEN** it prints the price of 2 minutes
- **AND** nothing is reserved or sent

#### Scenario: A dry run that wouldn't fit

- **WHEN** `image generate --dry-run` estimates more than is left of today's cap
- **THEN** its result says the estimate doesn't fit
- **AND** it names `caps.dailyUsd`
- **AND** it exits 0

#### Scenario: A dry run without the key

- **WHEN** `FAL_KEY` isn't set
- **AND** `image generate --dry-run` would send or fetch a request
- **THEN** its result says the real run can't go ahead, stopped by `missing-key`
- **AND** it names `FAL_KEY`
- **AND** it exits 0

### Requirement: Spending SHALL be easy to see

`budget show` SHALL report today's spending against the daily cap, this month's against the monthly cap, and each post's total against the per-post cap. It SHALL say where each cap was set: its default, `config.json`, or a `SHORTS_*` variable. It SHALL list every setting that can't be used. Reservations that are not settled yet SHALL count at their estimate.

#### Scenario: After generating images

- **WHEN** a post's images were generated today
- **THEN** today's total and the post's total include their cost

#### Scenario: Caps that may be the defaults

- **WHEN** config.json isn't valid JSON
- **AND** `budget show --json` runs
- **THEN** its result lists the config.json problem
- **AND** it says each cap is the default

#### Scenario: A cap set by a variable

- **WHEN** `SHORTS_CAPS_DAILY_USD` is 1
- **AND** `budget show` runs
- **THEN** it says the daily cap of $1 comes from `SHORTS_CAPS_DAILY_USD`

### Requirement: Images SHALL be made only from what the user approved

`script approve` SHALL record the script's hash, the audio's hash and every beat's image prompt. `image generate` SHALL refuse with code `needs-approval` while any of them differs from what was approved, and SHALL send nothing; only a dry run the caller asked for SHALL go ahead, to give the price. The only paid calls allowed before approval SHALL be transcription and the looks of `world offer` and `world sample`.

#### Scenario: Script edited after approval

- **WHEN** images are generated
- **THEN** nothing is sent to the provider
- **AND** the fix names `script approve`

#### Scenario: A prompt rewritten after approval

- **WHEN** a beat's prompt changes after the script was approved
- **AND** images are generated
- **THEN** nothing is sent to the provider
- **AND** `next` names `script approve`

#### Scenario: New audio after approval

- **WHEN** new audio is imported after the script was approved
- **THEN** the post is no longer approved

### Requirement: A model's fields SHALL NOT change what a call is billed for

The fields a model sends with every request SHALL NOT change the size or number of images a request makes, its seed or its prompt. The provider SHALL send the ones the estimate was made for.

#### Scenario: A config.json model asks for four images

- **WHEN** a model in `config.json` sets `num_images: 4` in its options
- **AND** a beat's image is generated
- **THEN** the provider is asked for one image
- **AND** one image is reserved

### Requirement: Every paid call SHALL be priced by its units

A paid call's estimate SHALL be its units (megapixels, images, seconds, characters or minutes, rounded the way the provider bills) times the model's price per unit. Its ledger line SHALL record the units and the price per unit used. Transcription SHALL be reserved like any other paid call, but SHALL NOT need `--yes`.

#### Scenario: Transcribing a post

- **WHEN** `audio transcribe` runs on 2 minutes of audio, without `--yes`
- **THEN** the model's price for 2 minutes is reserved
- **AND** the transcript is written

#### Scenario: Transcription over the cap

- **WHEN** transcribing would pass the daily cap
- **THEN** it fails with `over-budget`
- **AND** nothing is sent to the provider

#### Scenario: An image billed by whole megapixels

- **WHEN** a 1344×2400 image is made with a model priced at $0.003 per megapixel, rounded up
- **THEN** $0.012 is reserved, for 4 megapixels

#### Scenario: A price changes

- **WHEN** a model's price is changed in `config.json`
- **THEN** earlier ledger lines keep the price they were made with
- **AND** `budget show` reports the same totals as before for those lines

#### Scenario: A request resumed after a price change

- **WHEN** a request sent at one price is resumed after the model's price changed
- **THEN** it settles at the price it was sent at

### Requirement: A reservation SHALL be freed only when nothing was billed

A reservation SHALL be freed only when nothing was billed: the provider refused the request (a 4xx when sending), reported the job failed on its side (FAL: its model's own 5xx), or the call stopped before sending, such as on a missing key. When the outcome is unknown, or the provider may bill a job it took on, the reservation SHALL stay counted at its estimate. A paid result SHALL be kept even when its ledger line can't be closed.

#### Scenario: The connection drops while sending

- **WHEN** the connection drops before the provider answers a request
- **THEN** the reservation still counts toward the caps

#### Scenario: A server error while sending

- **WHEN** the provider answers a request with a 502
- **THEN** the reservation still counts toward the caps

#### Scenario: The provider refuses

- **WHEN** the provider answers that the key is wrong
- **THEN** the reservation is freed

#### Scenario: A FAL request that failed on FAL's side

- **WHEN** FAL reports a saved request `COMPLETED` with an `error`, and its result answers 500 with `error_type` `runner_disconnected`
- **THEN** the reservation is freed
- **AND** the request is removed from `post.json`
- **AND** the run fails with code `provider`, and its fix says running it again sends a new request

#### Scenario: A FAL result answering an error after a clean finish

- **WHEN** FAL reports a saved request `COMPLETED` without an `error`, and its result answers 503 with a plain `detail`
- **THEN** the reservation still counts toward the caps
- **AND** the request stays saved, so the next run checks on it again

#### Scenario: FAL's model rejects the input

- **WHEN** a saved FAL request's result answers 422 with `content_policy_violation` on `prompt`
- **THEN** the request is removed from `post.json`
- **AND** the reservation still counts toward the caps
- **AND** the message gives the model's own words without the input it echoed, and the fix says to rewrite the prompt before sending a new request

#### Scenario: A FAL request cancelled elsewhere

- **WHEN** a saved FAL request's result answers 499
- **THEN** the request is removed from `post.json`
- **AND** the reservation still counts toward the caps

#### Scenario: A FAL result without media

- **WHEN** a saved FAL request's result answers 200 without an image
- **THEN** the request is removed from `post.json`
- **AND** the reservation still counts toward the caps

#### Scenario: A 4xx about a job already taken

- **WHEN** the provider answers 401 while an accepted request's result is being collected
- **THEN** the reservation still counts toward the caps
- **AND** the request stays saved

#### Scenario: The ledger can't be closed

- **WHEN** a paid call succeeds but its ledger line can't be written
- **THEN** its result is kept
- **AND** its reservation counts in full

#### Scenario: The provider can't be reached

- **WHEN** the connection to the provider is refused, its name doesn't resolve, or its TLS handshake fails, so the request is never sent
- **AND** `audio transcribe` runs three times
- **THEN** each run fails with code `provider`
- **AND** today's total is what it was before the first run

### Requirement: Spending SHALL have a monthly cap

A paid call SHALL fail with `over-budget` when it would pass `caps.monthlyUsd`, as it does for the daily and per-post caps. `budget show` SHALL report this month's total against it. Days and months SHALL follow the machine's time zone.

#### Scenario: Near the end of the month

- **WHEN** this month's spending plus a call would pass the monthly cap
- **THEN** the call fails with `over-budget`
- **AND** the fix names `caps.monthlyUsd`

#### Scenario: Just after midnight

- **WHEN** a call is made at 00:30 local time
- **THEN** it counts toward the new day, even while UTC is still on the day before

#### Scenario: A post made just after midnight

- **WHEN** a post is created at 00:30 local time
- **THEN** its slug starts with the new day's date
- **AND** `--day today` picks it

### Requirement: A total that lands on a cap SHALL fit it

A total exactly on a cap SHALL fit it, whatever floating-point sums make of it. A call priced below zero SHALL be refused, with nothing written.

#### Scenario: The 50th image on a $2 post

- **WHEN** 49 images at $0.04 were reserved for a post with a $2 cap
- **AND** a 50th is reserved
- **THEN** it goes through

### Requirement: The error SHALL name the cap that waiting fixes last

When a call would pass several caps, the error SHALL name the post's cap first, then the month's, then the day's, and where that cap was set. It SHALL tell the user to wait only for a day's or a month's cap above $0, and SHALL say that raising a cap is the user's decision, not tell the reader to raise it.

#### Scenario: Every cap would be passed

- **WHEN** a call would pass the daily, monthly and per-post caps
- **THEN** it fails with `over-budget`
- **AND** the fix names `caps.postUsd` and doesn't say to wait
- **AND** the fix says raising it is the user's decision

#### Scenario: A cap set by a variable

- **WHEN** `SHORTS_CAPS_DAILY_USD` sets the daily cap
- **AND** a call would pass it
- **THEN** the fix names `SHORTS_CAPS_DAILY_USD`
- **AND** it doesn't name config.json

### Requirement: The ledger SHALL be read strictly

A ledger line whose time isn't written as commands write it, or whose amount is below zero, SHALL make the read fail, naming the line and the form to use. The fix SHALL leave changing the ledger to the user, since the caps are checked against it, except for an unfinished last line left by a write that was cut off, which it SHALL say to remove.

#### Scenario: A hand-edited time

- **WHEN** a ledger line's time is written as `2026-11-03T20:00:00-05:00`
- **THEN** reading the ledger fails, naming that line
- **AND** the fix says what to do with that line is the user's decision

#### Scenario: An unfinished last line

- **WHEN** the ledger's last line stops mid-way and has no line end
- **THEN** reading the ledger fails, naming that line
- **AND** the fix says to remove that line

### Requirement: Days SHALL come from one clock reading in a known zone

A command SHALL read the clock once, so a day and its total come from the same instant. TZ SHALL be read in its POSIX forms too (`:Europe/Madrid`, `:/etc/localtime`). When it names no time zone, days and months SHALL follow UTC, and `doctor` SHALL warn about TZ without failing.

#### Scenario: TZ names no zone

- **WHEN** TZ is `Mars/Base`
- **THEN** days and months follow UTC
- **AND** `doctor` warns, naming TZ and what it was set to, and still passes

### Requirement: Waiting on a provider SHALL have a limit

Each check on a sent request SHALL give up after 30 seconds, and a download after 2 minutes for an image or 5 for a clip. Waiting for a FAL request to finish SHALL give up after 15 minutes for an image and 30 for a clip, in total. Each SHALL fail with code `provider`, the request staying saved, so the next run resumes it without paying again; a FAL fix SHALL say to do so within the hour. The log SHALL give a queued FAL request's place when it changes.

#### Scenario: A connection that stalls

- **WHEN** the provider stops answering while an image's status is checked
- **THEN** the run fails with code `provider` within about 30 seconds
- **AND** the next run checks on the same request

#### Scenario: A request that stays queued

- **WHEN** FAL still reports an image request `IN_QUEUE` after 15 minutes
- **THEN** the run fails with code `provider`, its message giving the last queue position
- **AND** the reservation still counts toward the caps
- **AND** the fix says running it again within the hour keeps waiting for the same request without paying again

### Requirement: Spending SHALL stop while the settings aren't valid

When `config.json`, `brand.json` or a `SHORTS_*` variable can't be used, or names a setting that doesn't exist, a paid call SHALL fail before it reserves or sends anything, and a dry run SHALL say its estimate doesn't fit. The message SHALL say what that puts at risk: caps that may be the defaults, images without the brand's style, or one setting back at its default. Other commands SHALL still run, with a warning on stderr that names the problem.

#### Scenario: A bad setting next to lowered caps

- **WHEN** config.json sets `caps.dailyUsd` to 0.5 and `captions.fontSize` to `"big"`
- **AND** `audio transcribe` runs
- **THEN** nothing is reserved or sent
- **AND** the fix names `doctor`

#### Scenario: A command that spends nothing

- **WHEN** `budget show` runs with the same config.json
- **THEN** it runs
- **AND** stderr names config.json and the problem

#### Scenario: A misspelt cap

- **WHEN** config.json sets `caps.daily` to 0.5
- **AND** `audio transcribe` runs
- **THEN** nothing is reserved or sent
- **AND** the message names `caps.daily` and `caps.dailyUsd`, and says the caps may be the defaults

#### Scenario: A broken brand.json

- **WHEN** brand.json isn't valid
- **AND** `image generate --yes` runs
- **THEN** nothing is reserved or sent
- **AND** the message says images would be made without the brand's style
- **AND** it doesn't say the caps may be the defaults

### Requirement: A reroll SHALL keep the old seed until its request is saved

`image generate --reroll` SHALL refuse, with `conflict`, a beat whose paid request is saved but not fetched, and say to run it without `--reroll` first. It SHALL save a beat's new seed in the same write as its new request, so a reroll stopped before sending, by a cap, a setting, a refusal or Ctrl-C, leaves the seed as it was.

#### Scenario: A reroll over a saved request

- **WHEN** beat 1 has a saved request
- **AND** `image generate --beat 1 --reroll --yes` runs
- **THEN** it fails with `conflict` and sends nothing
- **AND** beat 1's saved request is still there
- **AND** the fix names `image generate --post <slug> --beat 1 --model <the model that sent it>` without `--reroll`

#### Scenario: A reroll over the cap

- **WHEN** rerolling beat 0 would pass today's cap
- **AND** `image generate --beat 0 --reroll --yes` runs
- **THEN** it fails with `over-budget`
- **AND** beat 0's seed is what it was before

### Requirement: A run stopped by a cap SHALL say what's already paid for

When a cap stops `image generate` part-way, its error SHALL keep the code `over-budget` and name the beats whose images it saved and the beats whose requests are saved but not fetched. When there are any of the latter, its fix SHALL offer fetching them with the model that sent them, which costs nothing. A beat whose old request it fetched, but whose new image the cap stopped, SHALL NOT be named as saved.

#### Scenario: A saved request left behind

- **WHEN** beat 4 has a saved request
- **AND** a new request for beat 1 would pass the per-post cap while beat 4 isn't fetched yet
- **THEN** `image generate --yes` fails with `over-budget`
- **AND** the message names beat 4 as paid for but not fetched
- **AND** the fix names `image generate --post <slug> --beat 4 --model <the model that sent it>`

#### Scenario: An old request fetched, its new image stopped

- **WHEN** beat 0 has a saved request, and its prompt changed since
- **AND** beat 0's new request would pass the per-post cap
- **THEN** `image generate --beat 0 --yes` fetches the old request, then fails with `over-budget`
- **AND** the message doesn't name beat 0 as saved

### Requirement: Planning beats again SHALL keep paid requests

`beat plan`, with or without `--force` or `--by-moment`, SHALL refuse with `conflict` while a beat has a request saved but not fetched, and keep the plan as it was. Its fix SHALL name the fetch, as `image import`'s does. It SHALL wait while `image generate` runs on the post, as `image import` does.

#### Scenario: Planning again over a saved request

- **WHEN** beat 1 has a saved request
- **AND** `beat plan --force` runs
- **THEN** it fails with `conflict`
- **AND** the plan and beat 1's saved request are as they were
- **AND** the fix names `image generate --post <slug> --beat 1 --model <the model that sent it>`

### Requirement: A dry run that can't go ahead SHALL say who clears the way

When a dry run says the real run can't go ahead, its next steps SHALL start with the user's step for what stops it: setting the key it names, deciding about the cap, or fixing the setting it names, followed by the agent's `config_check`. When some chosen beats have requests saved but not fetched and the post is approved, the steps SHALL also offer fetching them, which costs nothing.

#### Scenario: Stopped by a setting

- **WHEN** `image generate --dry-run` can't go ahead because config.json isn't valid
- **THEN** its first step is the user's, naming config.json and the problem
- **AND** a later step is the tool `config_check`, by `agent`

#### Scenario: Stopped by a missing key

- **WHEN** `image generate --dry-run` can't go ahead because `FAL_KEY` isn't set
- **THEN** its first step is the user's, naming `FAL_KEY`, with no tool

#### Scenario: Stopped by a cap, with images already paid for

- **WHEN** beat 2 has a saved request and the new requests would pass today's cap
- **AND** `image generate --dry-run` runs
- **THEN** its first step is the user's, naming `caps.dailyUsd`
- **AND** a later step is the tool `image_generate` with `{ post: <slug>, beat: "2" }`, by `agent`

### Requirement: The CLI SHALL ask for --yes only when the run could go ahead

Without `--yes` on the CLI, or `yes` over MCP, a spending command that needs it SHALL fail with `needs-confirmation` only when its dry run could go ahead. When it couldn't, it SHALL fail as the real run would: `over-budget` past a cap, `missing-key` without a key, `failed` on a setting. A run whose estimate is $0, such as one that only fetches saved requests, SHALL NOT need `--yes`, and SHALL run for real.

#### Scenario: Without --yes, over a cap

- **WHEN** `image generate` runs without `--yes`
- **AND** its estimate would pass today's cap
- **THEN** it fails with `over-budget` and exits 4
- **AND** nothing is reserved or sent

#### Scenario: Only saved requests to fetch

- **WHEN** every beat without an image has a saved request
- **AND** `image generate` runs without `--yes`
- **THEN** the images are fetched and saved
- **AND** no new request is sent
- **AND** it exits 0

### Requirement: A failed paid call SHALL say whether it was counted

A failed paid call's fix SHALL say whether its cost was counted and what running it again does. When nothing was billed, it SHALL say so and, after a refusal, what to change first, by the provider's error code. When the outcome is unknown, it SHALL say the cost stays counted and what running again does: resume a saved request or pay anew. When nothing was sent, it SHALL say the provider can't be reached and to tell the user. A change only the user can make SHALL be a `nextSteps` step by `user`.

#### Scenario: The provider can't be reached

- **WHEN** `audio transcribe` fails because the connection is refused
- **THEN** the fix says nothing was counted
- **AND** it says the provider can't be reached and to tell the user

#### Scenario: A wrong key

- **WHEN** the provider answers 401 to an image request
- **THEN** the fix says nothing was counted
- **AND** it names `FAL_KEY` as what to change before running it again

#### Scenario: A server error

- **WHEN** the provider answers 502 to a transcription request
- **THEN** the fix says its cost stays counted
- **AND** it says running it again pays for a new request

#### Scenario: A FAL key that can't use the model

- **WHEN** FAL answers 403 to an image request
- **THEN** the fix says nothing was counted
- **AND** it names a locked account, a spending limit and the key's model access as what the user checks

#### Scenario: An ElevenLabs key scoped without the endpoint

- **WHEN** ElevenLabs answers `audio voice` with `insufficient_permissions`
- **THEN** the fix says nothing was counted, that the key itself works, and which permission the key needs (Text to Speech)
- **AND** its first step is by `user`

#### Scenario: ElevenLabs credits run out

- **WHEN** ElevenLabs answers 402 `insufficient_credits`
- **THEN** the fix says nothing was counted and that the user adds credits or changes plan

#### Scenario: ElevenLabs limits differ by code

- **WHEN** ElevenLabs answers 429 with `rate_limit_exceeded`, `concurrent_limit_exceeded`, `system_busy` or `daily_generation_limit_reached`
- **THEN** each fix says nothing was counted
- **AND** says to wait a minute, to lower `providers.elevenlabs.parallel` or wait for the other requests, to try again in a few minutes, or to wait 24 hours, in that order

#### Scenario: A music prompt ElevenLabs refuses

- **WHEN** ElevenLabs answers `audio music` with `bad_prompt` and a `prompt_suggestion`
- **THEN** the fix says nothing was counted, to rewrite the prompt without artist, band or song names, and gives the suggestion

#### Scenario: A voice the account doesn't have

- **WHEN** ElevenLabs answers `audio voice` with `voice_not_found`
- **THEN** the fix says nothing was counted and points to `voice search`, then `voice add`

### Requirement: Amounts SHALL be shown so they can be told apart

A dollar amount above $0 SHALL never be shown as $0.00, and an amount below the cap it's compared with SHALL never be shown as equal to it. Dollar amounts in JSON results SHALL be rounded to millionths of a dollar.

#### Scenario: A sub-cent cap

- **WHEN** `caps.dailyUsd` is 0.004 and $0.003 was spent today
- **AND** `budget show` runs
- **THEN** it shows the two amounts as different numbers, neither as $0.00

#### Scenario: A transcription estimate

- **WHEN** `audio transcribe --dry-run` estimates $0.0003
- **THEN** it shows ~$0.0003, not ~$0.000

#### Scenario: A total in JSON

- **WHEN** three reservations of $0.02405 were made today
- **AND** `budget show --json` runs
- **THEN** `todayUsd` is 0.07215

### Requirement: A fetched image SHALL never be dropped

Every saved request a run fetches SHALL be kept as an attempt, whatever the run planned for its beat: it's paid for.

#### Scenario: A request for an earlier prompt

- **WHEN** a run fetches beat 3's saved request and beat 3's image already fits the plan
- **THEN** the fetched image is kept as an attempt beside it

### Requirement: A try SHALL be resumed, not paid again

A request sent by `image generate --try` SHALL be saved like any other, with its model, seed and experiment, and SHALL change neither the beat's image nor its seed. The next run SHALL fetch it first at no cost. It SHALL become the beat's image only when a run without `--try` planned exactly its image (the same prompt, model and seed); otherwise it stays beside the beat's image.

#### Scenario: A try cut short

- **WHEN** `image generate --beat 3 --model flux-dev --try` is stopped after its request was sent, and runs again
- **THEN** the saved request is fetched at no cost and recorded as a try
- **AND** beat 3's image and seed are unchanged

#### Scenario: A plain run asks for the tried image

- **WHEN** a try of the default model on beat 3, which has no image, is cut short, and `image generate --beat 3` runs
- **THEN** the saved request becomes beat 3's image, and nothing new is sent

### Requirement: Fetching a saved try SHALL keep it a try

Every fix and next step that fetches a saved try SHALL name `--try` with its model, and `--reroll` when it was sent with the beat's next seed. `--try` SHALL refuse a beat whose own request, not a try's, is paid for and not fetched, naming that request's free fetch.

#### Scenario: Rerolling a beat with a saved try

- **WHEN** `image generate --beat 3 --reroll` runs while a flux-dev try of beat 3 is saved and not fetched
- **THEN** it fails with `conflict`, naming `image generate --beat 3 --model flux-dev --try`

#### Scenario: A cap reached during tries

- **WHEN** a cap stops a `--try` run part-way
- **THEN** the tries already sent finish and are saved
- **AND** the `over-budget` error names each saved try by beat and model

### Requirement: Animation SHALL be limited to beats chosen in review

`clip animate` SHALL only animate beats the user marked in `post review`. A mark SHALL record its beat's first and last frame and count while the beat keeps them, across later renders. It SHALL reserve the cost of the length it asks the model for, then resume and settle it the same way image generation does.

#### Scenario: An unmarked beat

- **WHEN** `clip animate` is asked for a beat not marked in review
- **THEN** it refuses with code `needs-approval`

#### Scenario: Marks after a new render

- **WHEN** beats 0 and 7 were marked, beat 0 was animated and the draft rendered again
- **THEN** `clip animate --beat 7` still runs

#### Scenario: A beat cut differently

- **WHEN** beat 7 was marked and a re-cut changes beat 7's frames
- **THEN** `clip animate --beat 7` refuses with code `needs-approval`

### Requirement: An AI clip SHALL never be paid for twice

`clip animate` SHALL save its request on the beat before waiting, and keep it there until the clip is on the beat. A later run SHALL fetch or convert it at no cost, and commands that would drop it SHALL refuse with `conflict`, naming that run.

#### Scenario: Interrupted while waiting

- **WHEN** `clip animate --beat 0` is interrupted after its request was sent
- **THEN** running it again fetches that request without a new reservation

#### Scenario: Planning again over a paid clip

- **WHEN** beat 0 has a clip request not on the beat yet and `beat plan` runs
- **THEN** it refuses with `conflict`, naming `clip animate --post <slug> --beat 0`

### Requirement: Voice and music SHALL reserve their cost

`audio voice` and `audio music` SHALL reserve their estimated cost before each call, priced by the voice's characters or the music's length, and settle it when the audio arrives. A dry run SHALL show the estimate for the whole script or track.

#### Scenario: A dry run of the voice-over

- **WHEN** `audio voice` runs without `--yes` on a 900-character script
- **THEN** it prints the estimate for 900 characters with each line's voice
- **AND** nothing is sent or reserved

### Requirement: A request the provider no longer keeps SHALL be dropped and stay counted

When the provider answers, in its own documented shape, that a saved request's result doesn't exist (FAL keeps one 1 hour, 6 minutes once it's 10 KB or more), and no media was saved from it, the command SHALL remove the request from `post.json`, keep its cost counted, and fail with code `provider`, its fix saying a new run pays again. Any other 404 SHALL leave the request saved.

#### Scenario: A FAL image fetched too late

- **WHEN** beat 2's saved FAL request answers 404 to its result
- **THEN** beat 2 has no saved request
- **AND** the reservation still counts toward the caps
- **AND** the next plain run's dry run prices a new image for beat 2

#### Scenario: A FAL clip fetched too late

- **WHEN** a saved clip request answers FAL's `NOT_FOUND` to its status, and 404 to its result
- **THEN** the beat's clip request is removed and its cost stays counted

#### Scenario: A 404 that isn't FAL's

- **WHEN** a saved FAL request's status answers 404 with a body that isn't FAL's
- **THEN** the request stays saved and its cost stays counted

### Requirement: Paid audio SHALL be saved only when it is audio

A voice or music reply that is empty, or whose content type is JSON or text, SHALL fail with code `provider` without writing a file, its cost staying counted, so a later run never reuses it as audio.

#### Scenario: JSON with status 200

- **WHEN** ElevenLabs answers a voice-over piece with 200 and `application/json`
- **THEN** no part file is written
- **AND** the reservation still counts toward the caps
- **AND** running `audio voice` again sends that piece again

#### Scenario: An empty reply

- **WHEN** ElevenLabs answers a music request with 200 and no bytes
- **THEN** no music file is written
- **AND** the reservation still counts toward the caps

### Requirement: A paid result's media SHALL be fetched from where it was saved

Once a FAL request's result has been read, the address of its media SHALL be saved with the request in `post.json`, with the safety flag for an image, before the media is downloaded. A later run SHALL download the media from that address without asking FAL's queue again, so a result that expired from the queue isn't paid for twice. Only when that download fails as gone SHALL the request be removed, its cost staying counted.

#### Scenario: A download that failed, resumed after the result expired

- **WHEN** beat 2's result was read but its image download failed
- **AND** a run more than an hour later fetches beat 2
- **THEN** the image is downloaded from the saved address
- **AND** nothing new is sent or reserved

#### Scenario: Saved media that's gone too

- **WHEN** a saved media address answers 404
- **THEN** the request is removed from `post.json` and its cost stays counted

### Requirement: A dry run SHALL price a post before its approval

`image generate`, `audio voice` and `audio music` with `--dry-run` SHALL price a post whose script the user hasn't approved, or that changed since, as it is now. The result SHALL say the real run waits for the approval, and its next steps SHALL lead to it, never to the paid run. The dry run SHALL send nothing, reserve nothing and change nothing in the post.

#### Scenario: Images before the approval

- **WHEN** `image generate --dry-run` runs on a post with 10 beats and an unapproved script
- **THEN** it gives the price of 10 images and exits 0
- **AND** it says the real run waits for the approval
- **AND** the first step is `review_serve` with the post, by `agent`, where the page can confirm, and then `shorts-studio script approve --post <slug>`, by `user`
- **AND** the post and the ledger are as they were

#### Scenario: A voice-over before the approval

- **WHEN** `audio voice --dry-run` runs on an unapproved script that names a voice
- **THEN** it gives the price of each piece
- **AND** its first step is the user's approval

#### Scenario: A voice changed after the approval

- **WHEN** the script's voice was changed in the brand after the approval and `audio voice --dry-run` runs
- **THEN** it gives the price with the voice as it is now
- **AND** its first step leads to the approval again, on the review page where that can confirm, not to the paid run

#### Scenario: A cap in the way

- **WHEN** the script isn't approved and the estimate is more than is left of today's cap
- **THEN** the dry run gives the price and says it doesn't fit
- **AND** its first step is the user's, naming `caps.dailyUsd`, and the approval comes after it

### Requirement: Only a dry run asked for SHALL go ahead without the approval

Without the approval, a paid run SHALL fail with `needs-approval`, with or without `--yes` (`yes` over MCP). A dry run that only stands in for a missing `--yes` SHALL fail the same way, never with `needs-confirmation`. Nothing SHALL be sent, reserved or written to the post, and images already paid for SHALL NOT be fetched.

#### Scenario: No yes and no approval

- **WHEN** a client calls `image_generate` with `{ post: <slug> }` on an unapproved post
- **THEN** it fails with `needs-approval`, and its steps ask for the user's approval, on the review page first where that can confirm

#### Scenario: A yes without the approval

- **WHEN** a client calls `image_generate` with `{ post: <slug>, yes: true }` on an unapproved post
- **THEN** it fails with `needs-approval` and nothing is sent or reserved

#### Scenario: A prompt changed while the beat before is made

- **WHEN** `beat set` changes the prompt of beat 1, which continues from beat 0, while `image generate` makes beat 0
- **THEN** the run keeps beat 0's image and fails with `needs-approval`
- **AND** nothing is sent or reserved for beat 1

#### Scenario: The refusal asks for the price first

- **WHEN** a paid run is refused because the script isn't approved
- **THEN** its fix and its step say to tell the user the price first, with the same command and `--dry-run`

### Requirement: An estimate from before the approval SHALL NOT count as a yes

After the approval, the next step of a paid command SHALL be its dry run again. Over MCP, the `yes` field of `image_generate`, `audio_voice` and `audio_music` SHALL say that an estimate from before the user approved the script doesn't count. The tools that need no approval, such as `world_offer`, SHALL NOT say it. The step that asks for the approval SHALL say that approving spends nothing.

#### Scenario: Approved after hearing the price

- **WHEN** the user approves a script after a dry run gave its price
- **THEN** the next step is the tool `image_generate` with `dryRun: true`, not `yes: true`

#### Scenario: Looks offered before the approval

- **WHEN** the user has seen the estimate of a `world_offer` on an unapproved post
- **THEN** its `yes` field asks for that estimate only, and doesn't mention the approval

### Requirement: A price before the approval SHALL count what approving would send

A dry run on an unapproved post SHALL count the reference pictures that approving it now would let go with each image, and SHALL count a beat whose prompt isn't written yet as one image, with the picture it carries on from. With beats missing altogether, it SHALL fail with `not-found`, giving the price of one image and the post's next step.

#### Scenario: A character with pictures

- **WHEN** a beat of an unapproved post names a character with 3 pictures and its model bills $0.005 per picture
- **THEN** the dry run adds $0.015 to that beat's price
- **AND** the dry run after the approval gives the same total

#### Scenario: Prompts not written yet

- **WHEN** a post has 10 beats, 4 of them with a prompt
- **THEN** the dry run gives the price of 10 images
- **AND** it says 6 beats have no prompt yet, and its next step writes them

#### Scenario: A look not picked yet

- **WHEN** a storyteller post has its prompts, no look picked, and no image on its opening beat, and isn't a fork
- **THEN** the dry run gives the price as the post is now and says the look may change it

#### Scenario: A story not recorded yet

- **WHEN** `image generate --dry-run` runs on a post whose voice-over isn't made
- **THEN** it fails with `not-found`, naming the price of one image
