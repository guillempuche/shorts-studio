# Design

## Where the block is drawn

effect/cli 4.1.2 draws help in fixed sections (description, usage, flags, subcommands, examples) and has no free-form one. The CLI already presents effect/cli's events itself (`cliOutput` in `apps/cli/src/cli.ts`), so the block is added there: after the default help, when the event is `Help` and its command path is the root alone. Both presenters, plain and `--json`, do it, since `--help --json` prints text help. A usage error is another event (`InvalidInvocation`), so it never shows the block.

The heading is bold when the terminal takes colours, as effect/cli's own headings are (`TerminalCapabilities.canColor`).

## Alternative

`Command.withExamples` on the root draws an `EXAMPLES` section in the same place. Its heading can't be changed and each entry must be a command, so the agent line and the doc's address don't fit.

## Wording

One exported constant holds the block's lines; tests read it. The doc is a full GitHub address, since the released binary has no repository beside it.
