### Added

- You see what a post will cost before you approve its script. `post show`, `script set`, `beat set`, `post fork` and `review wait` say it with the approval step: the images, the AI voice or music, and whether it fits your caps. While the audio isn't there yet, they give the price of one image. When a cap, a key or a voice you haven't saved is in the way, they say how to clear it before you approve. `image generate`, `audio voice` and `audio music` with `--dry-run` price a post you haven't approved too. Approving still spends nothing, and nothing is paid for without your approval.

### Fixed

- A prompt changed while `image generate` was making the picture before it could be sent and paid for without your approval, when its beat carries on from that picture. The run now stops and asks for your approval, and keeps what it made.
