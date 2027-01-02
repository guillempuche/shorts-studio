# A person's own photos keep their shape

Builds on: nothing

## Why

True stories come with photos, and a video treats them badly. A normal 4:3 photo is squeezed to less than half its width, so people look thin, and the answer tells the person to crop it themselves, which the chat has no tool for. An iPhone photo (HEIC) is refused in videos, slides and characters' pictures.

## What Changes

- **A photo of any shape fills the frame and keeps its proportions.** What doesn't fit is left out. The centre shows unless the person says otherwise.
- **The person says which part shows,** with the `focus` clips and slides already have: `image import --focus x,y` when it comes in, and a new `image crop` afterwards, as often as they like.
- **The answer says what is left out:** how much, from which sides, and the call that moves it. Nobody is told to crop a photo themselves.
- **An iPhone photo is taken** by `image import`, slides, and characters' and worlds' pictures. It becomes an upright JPEG without its place and personal details. Where this computer can't read one, the error says how to save it as a JPEG.
- **Previews, covers, slides from a beat, the CapCut export and AI clips use the same crop** as the video.
- **A photo that an earlier version stretched stays as it was** until someone crops it, so no approval is lost. `draft check` points it out.

Out of scope: moving the crop on the review page (it can change the same data later), finding faces, several photos in one call, and matching the colours of wide-gamut photos.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `media-pipeline`: how a photo fills the frame, `image crop`, iPhone photos, and what an AI clip is made from.

## Impact

- `post.json` gains an optional `focus` on a beat's image, and `history.jsonl` one on an imported image's line. An older version refuses to change a post that has it, as for any newer field.
- Code: `packages/domain/src/images` (the crop, HEIC headers), `packages/manifest/src/domain`, `packages/providers/src` (`ffmpeg-stills`, `ffmpeg-render`, `ffmpeg-clip`), `packages/usecases/src` (`image-import`, the new `image-crop`, covers, previews, slides, clips, `draft-problems`), the review page's board.
- No new dependency. Nothing costs money, and no decision moves.
