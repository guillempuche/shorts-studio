## MODIFIED Requirements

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

## ADDED Requirements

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
