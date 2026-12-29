# agent-interface Delta

## MODIFIED Requirements

### Requirement: Downloads SHALL stay on the CLI

`source download` SHALL be CLI-only. It SHALL run the user's own yt-dlp. It SHALL use browser cookies only when `download.cookiesFromBrowser` is set in config.json. With `--url` it SHALL download one item, the first when the link has several.

#### Scenario: Downloading a collection again

- **WHEN** a collection is downloaded again
- **THEN** only the URLs not yet in `downloaded.txt` are downloaded

#### Scenario: A link to several videos

- **WHEN** `source download --url` gets a link to a list of videos
- **THEN** only the first is downloaded

### Requirement: A post with no audio SHALL offer a link's audio

The first step of a post with neither audio nor script SHALL be `source import`. For a link to a reel or TikTok, its note SHALL have the agent first ask what the person liked, and say how to get its very sound: a file they saved, or, for a storyteller, adding it in the app when posting. The note SHALL NOT name `source download`.

#### Scenario: Right after creating a post

- **WHEN** `post create --post demo` runs
- **THEN** its first step is the tool `source_import`
- **AND** that step's note says to first ask what they liked, and names no terminal command

### Requirement: A link given as a file SHALL be refused as a link

`source import`, `clip import`, `image import` and `post finalize`, given an `http` or `https` link as their file, SHALL refuse with `usage`, saying it's a link, and SHALL NOT look for it as a path. `source import`'s description SHALL say it takes a file, not a link.

#### Scenario: A reel's link over MCP

- **WHEN** a client calls `source_import` with `{ post: "demo", file: "https://example.com/reel/1/", origin: "others", kind: "speech" }`
- **THEN** it fails with `usage`
- **AND** its first step, by `user`, asks what they liked, and no step names `source download`

#### Scenario: A link where a video goes

- **WHEN** `clip import --file https://example.com/reel/1/` runs
- **THEN** it exits 2, saying it's a link and to save it as a file first

## ADDED Requirements

### Requirement: A pasted link SHALL start something new

When `source import` refuses a link, its first step SHALL be the user's: say what they liked, and whether the video is their own. The second SHALL be `script set`, for something new, or `post create` when the post has a script or audio. As another way, a third SHALL be `source import` of the file they saved, with the origin and kind given; for a storyteller, its note SHALL offer that only for their own video.

#### Scenario: A link for a post that has a script

- **WHEN** `source import` gets a link for a post with a script
- **THEN** its second step is the tool `post_create`, and no step sets a script

#### Scenario: A storyteller's post

- **WHEN** `source import` gets a link for a storyteller's post
- **THEN** the note of its `source_import` step says that someone else's sound would stay in the finished video

### Requirement: The download command for a pasted link SHALL be given only on the CLI

On the CLI, the last step for a refused link SHALL be the user's `source download` command, with that link, the post's full slug, and the origin and kind given. Over MCP neither the steps nor the fix SHALL name that command.

#### Scenario: A reel's link in a terminal

- **WHEN** `source import --post demo --file https://example.com/reel/1/ --origin others --kind speech` runs
- **THEN** its last step, by `user`, is `shorts-studio source download --url https://example.com/reel/1/ --post 2026-12-08-demo --origin others --kind speech`
