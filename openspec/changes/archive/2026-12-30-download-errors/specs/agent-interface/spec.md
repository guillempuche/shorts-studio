## RENAMED Requirements

- FROM: `### Requirement: A collection download SHALL fail when nothing can be downloaded`
- TO: `### Requirement: A download that brings nothing SHALL fail and say why`

## MODIFIED Requirements

### Requirement: A download that brings nothing SHALL fail and say why

`source download --collection` SHALL fail, before running yt-dlp, when urls.txt isn't a file or holds no URL. When yt-dlp fails and nothing new came down, `--collection` and `--url` SHALL fail with yt-dlp's last error lines, with no login and nothing after a `?` in their links. A `--url` download that finished without audio SHALL say that instead. `--url` without `--post`, or `--post` without `--url`, SHALL fail with `usage`, naming the one missing.

#### Scenario: An empty urls.txt

- **WHEN** `source download --collection <name>` runs and its urls.txt holds no URL
- **THEN** it fails without running yt-dlp
- **AND** the fix says to put one URL per line in urls.txt

#### Scenario: A URL without a post

- **WHEN** `source download --url <url>` runs without `--post`
- **THEN** it exits 2
- **AND** the message says `--url` needs `--post`

#### Scenario: A link that needs a login

- **WHEN** `source download --url <url> --post <slug>` runs and yt-dlp prints that a login is required
- **THEN** it fails with `provider`, and the message holds that line

#### Scenario: A signed link in the error

- **WHEN** yt-dlp's error line holds a media link with a signature after its `?`
- **THEN** the message keeps the reason and the link's address, without the signature
