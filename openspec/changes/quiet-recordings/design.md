# Design

Measured on speech made by a computer's own voice, with noise added. The table is in [docs/research/sound.md](../../../docs/research/sound.md).

## Decisions

### When it comes in, not when the draft is made

`source import` already makes a file of its own (`audio/audio-<hash>.m4a`) and leaves the person's file alone. Raising the sound there gives one file that transcription, the draft and the CapCut export all use, so they agree.

Raising it in the render would need the same step in the draft, in CapCut's clean draft and in its separate `audio.m4a`. It would also change `RENDERER_VERSION`, which puts every earlier approval out of date.

**Approved drafts** stay as they are, since nothing touches a post's audio until something is imported. Importing the same quiet recording again after this change gives other audio, even when it's only to correct whose it is. That's how a person raises an older one.

### All speech, and nothing else

| Sound                          | What it gets | Why                                                                                                                          |
| ------------------------------ | ------------ | ---------------------------------------------------------------------------------------------------------------------------- |
| Speech, the person's own       | raised       | The problem here                                                                                                             |
| Speech, AI's or someone else's | raised       | It must be heard too, and correcting only the origin keeps the same file, as the spec promises, so the draft and review stay |
| Music                          | as it came   | Its quiet parts are meant, and a track from elsewhere is already finished                                                    |
| A clip's own sound             | as it came   | It's under the voice on purpose (`CLIP.underDb`), and that is measured from full scale, not from the voice                   |
| Music under a voice            | as it came   | It's set 12 LU under −14 when it's made, and only a voice-over made here can have it                                         |

### One raise for the whole recording, then a peak limit

The same gain everywhere keeps the speaker's own loud and soft, and keeps the noise as far under the voice as it was. Peaks that would pass −1 dBTP are held by a limiter that runs at 192 kHz, so it sees the peaks between samples.

`loudnorm` in one pass, as voice-overs use, changes its gain as it goes. On a recording that starts with six seconds of silence it ended at −29 LUFS and moved the sound by 25 ms. AI voices have no such start, so they keep it.

The limiter looks 5 ms ahead and delays the sound by as much, so that much is cut from the start again. Its own `latency` option does this, but older ffmpegs that Linux distributions still ship don't have it. Words stay where they were: 0 ms of shift in every test.

### The voice's level, not the whole recording's

One knock, or a one-second laugh, can be 30 LU over a soft voice. The whole recording then reads as loud enough, and a voice at −45 LUFS would stay there. So the recording is also measured in 50 ms pieces. Pieces more than 9 LU over the voice's middle level are held down to that, and when that changes the loudness by more than 2 LU, it's the voice's level that counts. In ordinary speech no piece is more than about 7 over.

When more than 15 % of the pieces are that loud, someone is speaking louder, and the whole recording's loudness counts as usual.

After the raise, the limiter holds the knock or the laugh at −1 dBTP. The voice then ends 1 to 3 LU under the target, since the pieces read a little louder than the usual measure. That is easily heard, and aiming exactly would take measuring again.

### The background stops the raise

The raise stops when the background would be 15 LU under the target (−29 LUFS). The same 15 is used for ambience under speech in the research note, and classrooms aim for the same 15 dB. A recording whose background is further down than that arrives at −14.

There's no other limit. Clean speech at −58 LUFS arrives at −14 with its noise far below, and a phone's AAC at 64 kbit/s keeps soft speech as well as loud: the error stays 20 to 22 dB under the voice from −20 to −58 LUFS.

**The background** is the level of the quietest twentieth of the pieces, weighted as loudness is. Silence before the first sound and after the last is left out. It counts only when the recording stays near that level for 200 ms or more, most of the times it gets there. In test recordings with noise near the voice, 81 to 100 % of the quiet pieces did. In clean speech that was fast or had its pauses cut out, 0 to 45 % did, and without this rule it was taken for a noisy room. The price is that real noise goes unnoticed in a recording with no pauses. With under a second nothing is said about it.

**Loud enough** means within 1 LU of the target, or above it. Then the file is converted with the same ffmpeg arguments as before, so it is the same file.

**Loud recordings aren't turned down.** They are heard well, and what was clipped stays clipped.

### The warning

It shows when the background is less than 15 LU under the voice, or when nothing is loud enough to measure. Only for the person's own speech: nobody can record someone else's again, and AI's may come with its own music.

It names what is wrong and what to do in words without units, and says the recording can be used as it is. It may be wrong when the person put music under their voice themselves, so it says that too.

The first of `nextSteps` is the user's: record again or go on. The steps that follow are the usual ones. It's a step, and not only a field, because agents follow the steps, and the next one costs money. It never changes the exit code.

## Risks

- Real rooms and phones weren't tried: the test sounds are a computer's voice with even noise. Steady noise is measured well. Noise that comes and goes, such as a passing car, isn't noticed.
- Speech over music made by someone else is raised only as far as the music allows, as with noise.
