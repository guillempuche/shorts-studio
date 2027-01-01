// Confirms a review-page batch the way the page does, through the real verification: a passkey
// enrolled and confirmed, a nonce from the server, the assertion over both. Or, with no passkey,
// a Mac whose owner answers.

import { join } from "node:path";
import type { OwnerAnswer, OwnerPrompt } from "@shorts-studio/kernel";
import { noOwnerPrompt } from "@shorts-studio/kernel/test";
import type { Context } from "@shorts-studio/manifest";
import type { Batch } from "@shorts-studio/review-contract";
import { Effect } from "effect";
import { reviewFolder, updatePasskeys } from "../review-page/passkeys.ts";
import {
	challengeOf,
	makeNonces,
	pageOrigin,
	type SignedBatch,
	verifyRegistration,
	verifySubmission,
} from "../review-page/signature.ts";
import { type FakeAuthenticator, fakeAuthenticator } from "./authenticator.ts";

export const PAGE_PORT = 4321;

export const passkeysFileOf = (ctx: Context): string => join(reviewFolder(ctx), "passkeys.json");

/** A passkey enrolled for the page on PAGE_PORT and confirmed, as `review passkey add` leaves it. */
export const enrolledKey = async (
	ctx: Context,
	/** False leaves it as `review passkey add` stopped before the terminal's question. */
	confirmed = true,
): Promise<FakeAuthenticator> => {
	const key = fakeAuthenticator();
	const passkey = await Effect.runPromise(
		verifyRegistration(ctx, PAGE_PORT, "c", key.register("c", pageOrigin(PAGE_PORT))),
	);
	await Effect.runPromise(
		updatePasskeys(ctx, "test", (all) => Effect.succeed([...all, { ...passkey, confirmed }])),
	);
	return key;
};

export const signedBy = async (ctx: Context, batch: Batch): Promise<SignedBatch> => {
	const key = await enrolledKey(ctx);
	const origin = pageOrigin(PAGE_PORT);
	const nonces = await Effect.runPromise(makeNonces(ctx));
	const nonce = await Effect.runPromise(nonces.issue);
	const text = JSON.stringify(batch);
	const assertion = key.assert(challengeOf(nonce, text), origin);
	return Effect.runPromise(
		verifySubmission(ctx, nonces, PAGE_PORT, { nonce, batch: text, assertion }),
	);
};

/**
 * A Mac whose owner answers every prompt with `answer`, noting the words of each in `asked`.
 * `whileOpen` runs while the prompt is open.
 */
export const macThatSays = (
	answer: OwnerAnswer | Effect.Effect<OwnerAnswer>,
	whileOpen: Effect.Effect<unknown> = Effect.void,
) => {
	const asked: Array<string> = [];
	let closed = 0;
	const ownerPrompt: OwnerPrompt = {
		...noOwnerPrompt,
		asksAs: "shorts-studio",
		available: Effect.succeed({ available: true }),
		ask: (words) =>
			Effect.suspend(() => {
				asked.push(words);
				return Effect.andThen(whileOpen, Effect.isEffect(answer) ? answer : Effect.succeed(answer));
			}),
		closeOpen: Effect.sync(() => {
			closed += 1;
			return true;
		}),
	};
	return { ownerPrompt, asked, closed: () => closed };
};
