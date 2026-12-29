# Contributing

Thanks for helping. People and AI agents follow the same rules, and they live in [AGENTS.md](AGENTS.md). This page only covers how to get a change in.

## Before you start

- Behaviour changes start as an OpenSpec change (see [How to work](AGENTS.md#how-to-work)). Small fixes don't need one.
- For anything bigger than a fix, open an issue first so we can agree on the approach.

## Making the change

1. Run `nix develop` (or direnv), then `pnpm install`. Details are in [docs/getting-started.md](docs/getting-started.md).
2. Write tests with the change ([how tests are written](AGENTS.md#how-to-work)).
3. Before pushing, run `pnpm check && pnpm check-types && pnpm test && pnpm check-links`. The git hooks run part of this, and CI runs all of it.
4. Commit messages follow [Conventional Commits](https://www.conventionalcommits.org/) (`feat:`, `fix:`, `docs:`…).
5. For anything a user would notice, add a file named after the change to [changelog/](changelog/README.md). Leave [CHANGELOG.md](CHANGELOG.md) to the release.

## Releasing (maintainers)

Release from the main checkout with `pnpm release` ([release-it](.release-it.json)). The [release skill](.agents/skills/release/SKILL.md) holds the steps: the checks before, the dry run, the release, and the checks on the published release. The version is the day the release is cut, such as `2026.12.8-0` ([why that form](scripts/release-calver.ts)). A release moves the entries in `changelog/`, and any under CHANGELOG.md's `[Unreleased]`, into its version's section, deletes the files, and pushes the tag `v<version>`.

The tag starts the release workflow, which compiles the binaries with Bun, straight from the TypeScript. Bun is a different engine from the Node the tests run on, so [binaries.yml](.github/workflows/binaries.yml) builds each binary on a machine of its own kind and runs it through `scripts/smoke-binary.ts`, on every pull request and again for the release, which publishes only the files that passed. CI also runs the installers in Linux containers and on Windows. The GitHub Release's notes are that version's CHANGELOG.md section.

By contributing, you agree that your work is licensed under the [Apache-2.0](LICENSE) licence.
