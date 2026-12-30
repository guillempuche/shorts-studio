// `review passkey add|list|remove`: the passkeys that sign decisions on the review page, where the
// computer can't ask its owner itself, or for someone who prefers one. Enrolling is the one step an
// agent can never take for the user: it needs their own terminal, and the new passkey counts only
// once they confirm it in the same dialog their decisions use. The address with the one-time code
// goes straight to the browser, and is printed only when no browser opens.

import { fail, runProcess, type ShortsError } from "@shorts-studio/kernel";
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
import { Console, Deferred, Duration, Effect, Exit, type Layer, Ref } from "effect";
import { Command } from "effect/cli";
import { textError } from "./cli.ts";
import { type Enrolment, worksWithoutPasskey } from "./review-page/decide-routes.ts";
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
		if (yield* worksWithoutPasskey(ctx)) {
			yield* Console.log(
				"You don't need a passkey here: the review page already asks for Touch ID or your Mac's password. Once you keep one, only the passkey confirms your decisions there. To stop, press Ctrl-C.",
			);
		}
		const page = yield* startPage(ctx, ports, Effect.succeed([]), 0, { computerConfirms: false });
		const code = randomToken();
		const done = yield* Deferred.make<Passkey, ShortsError>();
		const kept = yield* Deferred.make<boolean>();
		yield* Ref.set(page.enrolment, {
			code,
			challenge: randomToken(),
			expires: ctx.now().getTime() + SIGN_WINDOW_MS,
			used: false,
			done,
			kept,
		});
		const url = `${page.address}enrol#code=${code}`;
		if (yield* openBrowser(url)) {
			yield* Console.log(
				`Your browser opened the page. 1. Create the passkey there, within 5 minutes. 2. ${KEEP_STEP}`,
			);
		} else {
			yield* Console.log(
				`1. Open this address in your browser, within 5 minutes, and create the passkey there:\n${url}\n2. ${KEEP_STEP}`,
			);
		}
		yield* keepAsked(ctx, command, done).pipe(
			// The page waits to say how it ended, whatever ended it.
			Effect.onExit((exit) => Deferred.succeed(kept, Exit.isSuccess(exit))),
		);
	});

const KEEP_STEP = "Come back here, or to the window that opens, and say whether to keep it.";

/** Waits for the passkey made in the browser, asks the user whether to keep it, and enrols it. */
const keepAsked = (ctx: Context, command: string, done: Enrolment["done"]) =>
	Effect.gen(function* () {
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
				? "No passkey is enrolled: run shorts-studio review passkey add in your own terminal."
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
