## ADDED Requirements

### Requirement: A provider's error SHALL be told in its own words

A failed provider call's message SHALL give the provider's decoded words, such as FAL's `msg` with the field it names or ElevenLabs' `message`, and its request id when it gives one. It SHALL leave out input the provider echoes back and any inline picture. A body that doesn't decode SHALL be shown as its first 300 characters. The use case SHALL keep the provider's fix and next steps, adding its own command after them.

#### Scenario: A FAL validation error

- **WHEN** FAL answers 422 with `detail` `[{loc: ["body", "prompt"], msg: "…", type: "content_policy_violation", input: "…"}]`
- **THEN** the message names `prompt`, the `msg` and the `type`
- **AND** it doesn't hold the input

#### Scenario: An ElevenLabs error

- **WHEN** ElevenLabs answers with `detail.message` and `detail.request_id`
- **THEN** the message holds both

#### Scenario: A provider's step survives the use case

- **WHEN** FAL answers 403 while `image generate` checks on a saved request
- **THEN** the error's fix holds the provider's sentence about the account, then the command that resumes the request
- **AND** its `nextSteps` hold the provider's step by `user`

### Requirement: A free provider call SHALL NOT speak of cost

`voice search` and `voice add` call the provider without paying. Their failures SHALL NOT say a cost was or wasn't counted. A refusal's fix SHALL follow the provider's error code as a paid call's does; an unknown outcome SHALL say to try again in a few minutes.

#### Scenario: A search with a key scoped without voices

- **WHEN** ElevenLabs answers `voice search` with `insufficient_permissions`
- **THEN** the fix names the Voices permission the key needs
- **AND** it says nothing about counted cost

### Requirement: Voice search SHALL accept the fields the library leaves empty

`voice search` SHALL list a library voice whatever optional field the provider leaves out or sends as null, as its API documents them.

#### Scenario: Shared voices with null fields

- **WHEN** the voice library answers with `verified_languages: null` and `is_added_by_user: null`
- **THEN** `voice search` lists the voice with the languages it has, and its owner to add it from
