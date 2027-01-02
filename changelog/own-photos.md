### Added

- **Your own photos in a video, in their own shape.** A photo that isn't 9:16 used to be squeezed to fit, so people looked thin. Now it fills the frame and keeps its proportions. What doesn't fit is left out, and the answer says how much and from which side.
- `image crop` chooses which part of a photo shows, as often as you like, and `image import` takes `--focus` to choose it at once. Previews, covers, the CapCut export, AI clips and slides made from that beat show the same part.
- iPhone photos (HEIC) are taken by `image import`, slides, characters and worlds. They become upright JPEGs without the place or other personal details. macOS reads them all; Linux and Windows need a recent FFmpeg, and without one the answer says how to save the photo as a JPEG.

### Changed

- A photo that an earlier version stretched stays as it was, and so does your approval of its draft. `draft check` names it, and `image crop` fixes it.
- `clip animate` sends the part of a photo that shows, where it used to send its centre.
