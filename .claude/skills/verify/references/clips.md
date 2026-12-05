# The clips flow

Read this when `pnpm verify:flows` prints `clips`: a change to how a video goes on a beat, is converted, cropped, rendered or exported. Walk it in the sandbox's shell (SKILL.md step 2), with the sample media only. Nothing here spends, so the fakes aren't needed.

## 1. The test clips and a post with beats

1. `.agents/skills/verify/scripts/sample-media.sh clips` makes the clips its header lists in `$SANDBOX/media/clips` (about half a minute). `clips-4k` adds a 10-minute 4K file; make it only when the change touches long or large files.
2. `post create --post clips`, then `source import --post <slug> --file $SANDBOX/media/tone.wav --origin mine --kind music` and `beat plan --post <slug>`: four beats of 2 s, with no script to approve and no paid call. `post show --post <slug> --json` gives the slug and the beats.

## 2. Each clip on a beat

`clip import --post <slug> --beat <n> --file <clip> --origin mine --json`, four clips at a time, since there are four beats. Check `frames` (90 for a 3 s clip from 0), `reused` and `notes`:

| Clip                                    | What to see                                                                         |
| --------------------------------------- | ----------------------------------------------------------------------------------- |
| `portrait.mp4` with `--sound under`     | no notes                                                                            |
| `sixty.mp4`, `variable.mp4`             | no notes; `variable` (dropped and jittered frames) has a frame or so fewer          |
| `turned.mp4`                            | no notes: it's shown upright, not as the landscape it's stored as                   |
| `landscape.mp4` with `--focus 0.25,0.5` | keeps about 32 % of its width, enlarged 1.8×                                        |
| `small.mp4` with `--from 0.5`           | 75 frames, enlarged 1.5×                                                            |
| `hlg.mp4`, `pq.mp4`                     | the landscape notes, and "it's HDR, converted to SDR"                               |
| `short.mp4` with `--hold`               | 30 frames; the beat holds its last one                                              |
| the same file and `--from` again        | `reused: true`, nothing converted                                                   |
| a clip with `--origin others`           | `post show --json` lists its beat in `clipsFromOthers`, and the text output says it |

## 3. The errors

Each exits 2 with `usage`, and imports nothing:

- `silent.mp4 --sound under`: no sound to play under.
- `short.mp4` without `--hold`: names the beat's length, the clip's, and the fixes (`beat plan`, `--hold`).
- `$SANDBOX/media/image.png`: has no video, use `image import`.
- `portrait.mp4 --from 3.5`: past the end. `--focus 2,0`: not two fractions. `--beat 9`: no such beat.

## 4. The draft, frame by frame

After each round of four imports, `draft render --post <slug>`. Then:

1. `ffprobe -count_frames` on `draft.mp4`: 240 frames at 30 fps, `bt709`.
2. A frame from the middle of each beat (`-ss 1`, `3`, `5`, `7`), joined with `hstack` into one picture to look at. The test pattern's timer, top left, says which frame of the clip shows: 1 s into each clip from 0, 1.5 s for `small` from 0.5, and the held last frame (`0.967`) for `short` past 1 s. Check that `turned` is upright, the crop sits where `--focus` put it (`0.25` shows the left bars, `1,1` the right ones), nothing is squeezed, and no clip is cut short by a black or frozen frame.
3. HDR beats: compare a pixel of `hlg` and `pq` with `landscape` at the same spot (`crop=1:1:x:y,format=rgb24`, read with `xxd -p`). Write the values down. They should be the same colours, a little dimmer at most; a colour cast or a washed-out picture is a failure.
4. Sound: with `portrait --sound under` (yours) on one beat and a clip `--origin others --sound under` on another, `bandpass=f=330` then `volumedetect` per beat. Only the beat with your clip is louder in that band; the others' clip plays no sound.

## 5. Without zscale

`clips/no-zscale/ffmpeg` hides `zscale` from ffmpeg's filter list, as Homebrew's default build does. With `PATH="$SANDBOX/media/clips/no-zscale:$PATH"` in front:

1. `doctor` warns on `zscale`, naming the fix, and still exits 0.
2. `clip import` of `hlg.mp4` from a start not converted yet (a copy that's there is reused, and needs no zscale) fails with `missing-tool`, exit 1, naming the fix. The beat keeps the clip it had, and `clips/` has no new file.
3. An SDR clip still imports.

## 6. CapCut and MCP

1. `capcut export --post <slug>` refuses with `needs-approval` (exit 3): approving the draft is the user's. Ask the user to run `post review --post <slug> --decision approve` in their own terminal (with `SHORTS_SANDBOX=1 SHORTS_SANDBOX_DIR=<the run's folder>` in front), or mark the export `not walked: needs the user`. After their approval: `capcut export` writes one clip per beat in `capcut/clips/`; each clip beat's has exactly its beat's frames (60 here), and none has the others' clip's sound.
2. `tools/list` has `clip_import` and `clip_remove`, neither marked destructive. `tools/call clip_import` gives what the CLI's `--json` gives, and a too-short clip returns the same `usage` error with `isError: true`.
3. `clip remove --post <slug> --beat <n>`: the beat needs an image again (`draft render` fails with `not-found` naming it), and the copy stays in `clips/`.
