## Purpose

How the repository's packages may depend on one another, so each business area (bounded context) keeps one owner and one public face, and how `pnpm check` holds the code to those rules.

## ADDED Requirements

### Requirement: Packages SHALL depend only downward and never in a cycle

The repository's packages SHALL form layers: `kernel` at the bottom, then `manifest`, then the context packages, then the apps. A package SHALL depend only on packages below it or, for contexts, on contexts the map in `docs/architecture.md` places before it, and no set of packages SHALL depend on one another in a cycle. `pnpm check` SHALL fail on any dependency that breaks this, naming both packages.

#### Scenario: A cycle between two contexts

- **WHEN** a change makes `render` import `review` while `review` already imports `render`
- **THEN** `pnpm check` fails, naming both packages and one import that closes the cycle

#### Scenario: The kernel reaching up

- **WHEN** a file in `kernel` imports from `manifest` or any context
- **THEN** `pnpm check` fails, naming the file and the package it imported

### Requirement: A context SHALL be used only through its public face

Code outside a context package SHALL import it only through the entry point the package declares, never a file inside it. A package SHALL import only the packages it declares as dependencies.

#### Scenario: Reaching into another context

- **WHEN** a file in `review` imports a file inside `render` other than its entry point
- **THEN** the import fails to resolve, and the check names the entry point to use

#### Scenario: An undeclared dependency

- **WHEN** a file in `story` imports `images` without `story` declaring it
- **THEN** the build and `pnpm check` fail, naming the missing dependency

### Requirement: The browser page SHALL run none of the workspace's code

The review page's bundle SHALL hold only the page's own files and third-party packages it may ship, such as React and its UI kit. From the workspace's packages it SHALL take only types, and only from `review-contract`. The build SHALL fail when the page runs code from any of them.

#### Scenario: The page imports a use case

- **WHEN** a file in the review page imports a value from a workspace package, the contract included
- **THEN** the page's build fails, naming the file and the import
