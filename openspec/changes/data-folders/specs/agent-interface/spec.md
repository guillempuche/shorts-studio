## ADDED Requirements

### Requirement: The data folder SHALL default to `shorts-studio` in the home folder

Without `SHORTS_DATA_DIR`, the data folder SHALL be `shorts-studio` in the user's home folder on macOS, Linux and Windows, and posts SHALL be in its `posts/` unless `SHORTS_POSTS_DIR` is set. The cache SHALL stay in the OS's per-user cache folder. A folder variable set to an empty value SHALL count as unset.

#### Scenario: Default on macOS

- **WHEN** no folder variable is set on macOS
- **THEN** `config show` names `~/shorts-studio` as the data folder and `~/shorts-studio/posts` as the posts folder

#### Scenario: Default on Windows

- **WHEN** no folder variable is set on Windows
- **THEN** the data folder is `%USERPROFILE%\shorts-studio`

#### Scenario: An empty variable

- **WHEN** `SHORTS_DATA_DIR` or `LOCALAPPDATA` is set to an empty value
- **THEN** the default folder is used, never a relative path

#### Scenario: The folder a user chose

- **WHEN** `SHORTS_DATA_DIR` names a folder
- **THEN** that folder is used, as before
