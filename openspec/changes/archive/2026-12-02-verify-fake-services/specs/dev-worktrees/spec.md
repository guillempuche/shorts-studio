## MODIFIED Requirements

### Requirement: The sandbox SHALL make every paid provider unreachable

In the sandbox, every paid provider's key SHALL have a fake, non-empty value, and its address SHALL be a local port that refuses connections, unless the sandbox folder names a local fake for that provider that is running. Only an address the sandbox folder itself holds, of the form `http://127.0.0.1:<port>`, whose listener answers the token stored beside it, SHALL be used; an address from the environment, any other address, or one whose listener doesn't answer that token SHALL be replaced by the refusing port. A Keychain lookup SHALL find nothing, even for a key the sandbox didn't list, so no command can use a real key or send a paid request to a real service. A provider added later SHALL be covered without editing the sandbox.

#### Scenario: A paid command in a worktree

- **WHEN** `image generate` runs in a worktree without `--dry-run`, and no fake was started
- **THEN** it fails before anything is sent, spends nothing, and the Keychain is never read

#### Scenario: A new provider

- **GIVEN** a new provider declared with its paid-service id and its key name
- **WHEN** a command runs in the sandbox
- **THEN** that provider's key is fake and its address is the dead port

#### Scenario: A key the sandbox didn't list

- **GIVEN** a key that is in the user's Keychain and that the sandbox set no fake value for
- **WHEN** a command looks it up in the sandbox
- **THEN** the lookup finds nothing

#### Scenario: A fake started in the sandbox

- **GIVEN** the verify skill started the fake transcription service and wrote its local address into the sandbox folder
- **WHEN** `audio transcribe --yes` runs in that sandbox
- **THEN** the request goes to the fake with the fake key, and the post gets a transcript whose words span its audio
- **AND** the sandbox's own ledger records the cost, and no request leaves the machine

#### Scenario: An address that isn't a sandbox fake

- **GIVEN** `SHORTS_TOGETHER_URL` set in the environment to any address, or the sandbox folder naming an address that isn't `http://127.0.0.1:<port>`
- **WHEN** a command runs in the sandbox
- **THEN** Together's address is the dead port

#### Scenario: Something else listens at the fake's address

- **GIVEN** the sandbox folder names `http://127.0.0.1:<port>` and a token, and the program listening there is not that fake (a local proxy, or another program that took the port after the fake exited)
- **WHEN** a command runs in the sandbox
- **THEN** the provider's address is the dead port
