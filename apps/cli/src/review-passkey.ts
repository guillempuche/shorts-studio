// `review passkey add|list|remove`: the passkeys that sign decisions on the review page. Enrolling
// is the one step an agent can never take for the user: it needs their own terminal, and the new
// passkey counts only once they confirm it in the same dialog their decisions use. The address
// with the one-time code goes straight to the browser, and is printed only when no browser opens.

import { fail, type ShortsError } from "@shorts-studio/domain/errors";
import { runProcess } from "@shorts-studio/providers/process";
import type { Ports } from "@shorts-studio/usecases/app-ports";
import type { Context } from "@shorts-studio/usecases/context";
import { requireUser } from "@shorts-studio/usecases/manifest/user-decisions";
import { p } from "@shorts-studio/usecases/operation";
import {
	findPasskey,
	type Passkey,
	passkeyStatusLayer,
	readPasskeys,
	updatePasskeys,
} from "@shorts-studio/usecases/review-page/passkeys";
import { randomToken, SIGN_WINDOW_MS } from "@shorts-studio/usecases/review-page/signature";
import { Console, Deferred, Duration, Effect, type Layer, Ref } from "effect";
import { Command } from "effect/cli";
import { textError } from "./cli.ts";
import { startPage } from "./review-serve.ts";

/** The program that opens an address in the default browser, by system. */
const OPENERS: Partial<Record<NodeJS.Platform, (url: string) => [string, ReadonlyArray<string>]>> =
	{
		darwin: (url) => ["open", [url]],
		linux: (url) => ["xdg-open", [url]],
		win32: (url) => ["rundll32", ["url.dll,FileProtocolHandler", url]],
	};

/** Opens `url` in the browser; false when no browser could be asked. */
const openBrowser = (url: string): Effect.Effect<boolean> => {
	const opener = OPENERS[process.platform];
	if (opener === undefined) return Effect.succeed(false);
	const [file, args] = opener(url);
	return Effect.promise(() =>
		runProcess(file, args).then(
			(result) => result.code === 0,
			() => false,
		),
	);
};

const describe = (passkey: Passkey): string =>
	`${passkey.name === "Unknown" ? "a passkey" : passkey.name} (${passkey.id.slice(0, 12)}…), made ${passkey.createdAt}`;

const add = (ctx: Context, ports: Layer.Layer<Ports>) =>
	Effect.gen(function* () {
		const command = "review passkey add";
		yield* requireUser(ctx, command, "enrols the passkey that confirms your decisions", {
			ask: false,
		});
		const page = yield* startPage(ctx, ports, Effect.succeed([]), 0);
		const code = randomToken();
		const done = yield* Deferred.make<Passkey, ShortsError>();
		yield* Ref.set(page.enrolment, {
			code,
			challenge: randomToken(),
			expires: ctx.now().getTime() + SIGN_WINDOW_MS,
			done,
		});
		const url = `${page.address}enrol#code=${code}`;
		if (yield* openBrowser(url)) {
			yield* Console.log(
				"Your browser opened the enrolment page: create the passkey there. It waits 5 minutes.",
			);
		} else {
			yield* Console.log(
				`Open this address in your browser, within 5 minutes, and create the passkey there:\n${url}`,
			);
		}
		const made = yield* Deferred.await(done).pipe(
			Effect.timeoutOrElse({
				duration: Duration.millis(SIGN_WINDOW_MS),
				orElse: () =>
					Effect.fail(
						fail(
							"needs-approval",
							"No passkey was enrolled: 5 minutes went by.",
							`Run ${command} again.`,
						),
					),
			}),
		);
		const answer = yield* Effect.promise(() =>
			ctx.confirmDecision(
				`${command}\n\nKeep ${describe(made)}?\n\nIt will confirm your decisions on the review page. Keep it only if you just created it yourself.`,
				{ alone: true },
			),
		);
		if (answer !== "yes") {
			return yield* fail(
				"needs-approval",
				"The passkey wasn't kept: you didn't confirm it.",
				`Run ${command} again to enrol one.`,
			);
		}
		yield* updatePasskeys(ctx, command, (all) =>
			Effect.succeed([...all.filter((key) => key.id !== made.id), { ...made, confirmed: true }]),
		);
		yield* Console.log(
			`Enrolled ${describe(made)}. The review page now takes your decisions with it.`,
		);
	});

const list = (ctx: Context) =>
	Effect.gen(function* () {
		const passkeys = yield* readPasskeys(ctx);
		yield* Console.log(
			passkeys.length === 0
				? "No passkey is enrolled: run review passkey add in your own terminal."
				: passkeys
						.map(
							(key) =>
								`${key.id}  ${key.name}  ${key.createdAt}${key.confirmed ? "" : "  (not confirmed: signs nothing)"}`,
						)
						.join("\n"),
		);
	});

const remove = (ctx: Context, id: string) =>
	Effect.gen(function* () {
		const command = `review passkey remove --id ${id}`;
		yield* requireUser(ctx, command, "removes a passkey that confirms your decisions", {
			ask: false,
		});
		const found = yield* findPasskey(yield* readPasskeys(ctx), id);
		yield* updatePasskeys(ctx, command, (all) =>
			Effect.succeed(all.filter((key) => key.id !== found.id)),
		);
		yield* Console.log(`Removed ${describe(found)}.`);
	});

const reported = <A>(effect: Effect.Effect<A, ShortsError>) =>
	effect.pipe(Effect.tapError((error) => Console.error(textError(error))));

/** `review passkey`, under the `review` noun. */
export const passkeyCommand = (ctx: Context, ports: Layer.Layer<Ports>) =>
	Command.make("passkey").pipe(
		Command.withDescription(
			"The passkeys that confirm your decisions on the review page, enrolled in your own terminal",
		),
		Command.withSubcommands([
			Command.make("add", {}, () =>
				reported(add(ctx, ports).pipe(Effect.provide(passkeyStatusLayer))),
			).pipe(
				Command.withDescription(
					"Enrol a passkey (Touch ID, Windows Hello, a PIN or a security key) in your browser. CLI only, in your own terminal: no agent can enrol one for you.",
				),
			),
			Command.make("list", {}, () => reported(list(ctx))).pipe(
				Command.withDescription("The passkeys enrolled on this machine"),
			),
			Command.make(
				"remove",
				{ id: p.string("The passkey's id, as review passkey list shows it").flag("id") },
				({ id }) => reported(remove(ctx, id).pipe(Effect.provide(passkeyStatusLayer))),
			).pipe(
				Command.withDescription("Remove an enrolled passkey. CLI only, in your own terminal."),
			),
		]),
	);
