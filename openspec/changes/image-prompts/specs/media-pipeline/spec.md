## ADDED Requirements

### Requirement: Nano Banana 3 SHALL be the default image model

FAL SHALL offer `nano-banana-3`, which makes 9:16 images at 2K and takes up to 14 reference pictures. When neither `config.json`'s `image.model` nor `SHORTS_IMAGE_MODEL` names a model, images SHALL be made with `nano-banana-3`. A model either of them names SHALL still be used.

#### Scenario: No model configured

- **WHEN** `image generate --dry-run` runs with no `image.model` in `config.json` and no `SHORTS_IMAGE_MODEL`
- **THEN** it prices each image at `nano-banana-3`
- **AND** `models list` marks `nano-banana-3` as the image model in use

#### Scenario: A model the user chose

- **WHEN** `config.json` sets `image.model` to `flux-schnell`
- **THEN** images are still made with `flux-schnell`
