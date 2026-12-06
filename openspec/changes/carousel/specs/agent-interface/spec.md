## ADDED Requirements

### Requirement: Carousels SHALL be reviewed by the user

`carousel review --platform <p> --render <id> --decision approve|fix|reject` SHALL be CLI-only, and SHALL refuse with code `needs-approval`, recording nothing, when stdin isn't an interactive terminal or an agent's marker is set. It SHALL need rendered slides for that platform, and SHALL record a review only of the render named, while its slides and pictures are still the ones drawn. It SHALL take a note and notes per slide.

#### Scenario: An agent tries to approve

- **WHEN** `carousel review --decision approve` runs with stdin that isn't a terminal
- **THEN** the carousel stays unapproved
- **AND** the command exits 3

#### Scenario: Asking for fixes

- **WHEN** the user runs `carousel review --platform tiktok --render <id> --decision fix --slide-notes "3:too long"`
- **THEN** the TikTok carousel's status is `needs-fix`
- **AND** `post show` gives the agent slide 3's note with its title

#### Scenario: Nothing rendered yet

- **WHEN** `carousel review --platform tiktok` runs before any TikTok render
- **THEN** it exits 1 with `not-found` and names `carousel render --platform tiktok`

#### Scenario: Rendered again while the user looked

- **WHEN** the user reviews render A after the agent rendered B
- **THEN** it exits 1 with `stale`, records nothing, and names render B

### Requirement: The agent SHALL write, check and render carousels over the CLI and MCP

`carousel set`, `slide set`, `carousel check`, `carousel render` and `carousel remove` SHALL be operations on both the CLI and MCP; `carousel review` SHALL NOT be an MCP tool.

#### Scenario: Listing the tools

- **WHEN** an MCP client lists the tools
- **THEN** it finds `carousel_set`, `slide_set`, `carousel_check`, `carousel_render` and `carousel_remove`, and no `carousel_review`
