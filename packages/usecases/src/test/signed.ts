// Signs a review-page batch the way the page does, through the real verification: a passkey
// enrolled and confirmed, a nonce from the server, the assertion over both.

import { Effect } from "effect";
import type { Context } from "../context.ts";
import type { Batch } from "../review-page/batch.ts";
import { updatePasskeys } from "../review-page/passkeys.ts";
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

/** A passkey enrolled for the page on PAGE_PORT and confirmed, as `review passkey add` leaves it. */
export const enrolledKey = async (ctx: Context): Promise<FakeAuthenticator> => {
	const key = fakeAuthenticator();
	const passkey = await Effect.runPromise(
		verifyRegistration(ctx, PAGE_PORT, "c", key.register("c", pageOrigin(PAGE_PORT))),
	);
	await Effect.runPromise(
		updatePasskeys(ctx, "test", (all) => Effect.succeed([...all, { ...passkey, confirmed: true }])),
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
