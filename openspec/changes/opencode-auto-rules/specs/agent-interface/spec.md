## ADDED Requirements

### Requirement: Everyday calls SHALL run without a question

On OpenCode 2.x, an agent's everyday calls SHALL run without asking, also when the client asks before every call, and a call that is hard to undo SHALL ask. Paid steps and releases SHALL still ask, and the user's decisions SHALL still be refused. A model that looks again SHALL only add questions, and nothing SHALL be sent to it without a login of the user's.

#### Scenario: Everyday work in T3 Code's Auto

- **WHEN** an agent runs `pnpm test` in T3 Code's Auto
- **THEN** it runs, and nobody is asked

#### Scenario: Hard to undo

- **WHEN** an agent runs `git push origin main`
- **THEN** the user is asked before it runs

#### Scenario: A paid step written another way

- **WHEN** an agent runs `bin/shorts-studio image  generate` in T3 Code's Auto
- **THEN** the user is asked before it runs

#### Scenario: One of the user's decisions

- **WHEN** an agent runs `shorts-studio script approve` in T3 Code's Auto
- **THEN** OpenCode refuses the call, and nobody is asked
