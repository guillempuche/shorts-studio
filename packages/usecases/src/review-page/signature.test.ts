import type { Context } from "@shorts-studio/manifest";
import { NOW, testContext } from "@shorts-studio/manifest/test";
import type { Submission } from "@shorts-studio/review-contract";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { type FakeAuthenticator, FLAGS, fakeAuthenticator } from "../test/authenticator.ts";
import { runFailure } from "../test/fakes.ts";
import { readPasskeys, updatePasskeys } from "./passkeys.ts";
import {
	challengeOf,
	isVerified,
	makeNonces,
	type Nonces,
	pageOrigin,
	SIGN_WINDOW_MS,
	verifyRegistration,
	verifySubmission,
} from "./signature.ts";

const PORT = 4321;
const ORIGIN = pageOrigin(PORT);
const BATCH = JSON.stringify({ items: [{ kind: "approve-script", post: "demo", version: "v1" }] });

/** Enrols `key` as the user would: registered at the page, then confirmed in the terminal. */
const enrol = async (ctx: Context, key: FakeAuthenticator, confirmed = true) => {
	const passkey = await Effect.runPromise(
		verifyRegistration(ctx, PORT, "enrol-challenge", key.register("enrol-challenge", ORIGIN)),
	);
	await Effect.runPromise(
		updatePasskeys(ctx, "test", (all) => Effect.succeed([...all, { ...passkey, confirmed }])),
	);
};

/** A submission of `batch` signed by `key` under a fresh nonce. */
const signed = async (
	nonces: Nonces,
	key: FakeAuthenticator,
	options: {
		readonly batch?: string;
		readonly signedBatch?: string;
		readonly origin?: string;
		readonly flags?: number;
		readonly counter?: number;
	} = {},
): Promise<Submission> => {
	const nonce = await Effect.runPromise(nonces.issue);
	const batch = options.batch ?? BATCH;
	const challenge = challengeOf(nonce, options.signedBatch ?? batch);
	return {
		nonce,
		batch,
		assertion: key.assert(challenge, options.origin ?? ORIGIN, {
			...(options.flags === undefined ? {} : { flags: options.flags }),
			...(options.counter === undefined ? {} : { counter: options.counter }),
		}),
	};
};

const setup = async () => {
	const ctx = testContext();
	const key = fakeAuthenticator();
	await enrol(ctx, key);
	const nonces = await Effect.runPromise(makeNonces(ctx));
	return { ctx, key, nonces };
};

describe("verifySubmission", () => {
	it("should give back the batch a confirmed passkey signed, with user verification", async () => {
		// GIVEN a confirmed passkey and a batch it signed under a fresh nonce
		const { ctx, key, nonces } = await setup();
		const submission = await signed(nonces, key);

		// WHEN the page submits it
		const result = await Effect.runPromise(verifySubmission(ctx, nonces, PORT, submission));

		// THEN the batch comes back decoded, with the passkey that signed it, as verified here
		expect(result.batch.items).toEqual([{ kind: "approve-script", post: "demo", version: "v1" }]);
		expect(result.passkey).toBe(key.id);
		expect(isVerified(result)).toBe(true);
	});

	it("should refuse the same signature twice", async () => {
		// GIVEN a submission that was accepted once
		const { ctx, key, nonces } = await setup();
		const submission = await signed(nonces, key);
		await Effect.runPromise(verifySubmission(ctx, nonces, PORT, submission));

		// WHEN it's sent again
		const error = await runFailure(verifySubmission(ctx, nonces, PORT, submission));

		// THEN it's refused as used
		expect(error.code).toBe("needs-approval");
		expect(error.message).toContain("expired or was already used");
	});

	it("should refuse a batch other than the one signed", async () => {
		// GIVEN a signature over one batch, sent with another
		const { ctx, key, nonces } = await setup();
		const other = JSON.stringify({
			items: [{ kind: "approve-script", post: "other", version: "v1" }],
		});
		const submission = await signed(nonces, key, { batch: other, signedBatch: BATCH });

		// WHEN it's submitted
		const error = await runFailure(verifySubmission(ctx, nonces, PORT, submission));

		// THEN nothing is accepted
		expect(error.code).toBe("needs-approval");
		expect(error.message).toContain("didn't check out");
	});

	it("should refuse a nonce older than five minutes", async () => {
		// GIVEN a nonce handed out, then five minutes passing
		const { ctx, key } = await setup();
		let now = NOW.getTime();
		const timed: Context = { ...ctx, now: () => new Date(now) };
		const nonces = await Effect.runPromise(makeNonces(timed));
		const submission = await signed(nonces, key);
		now += SIGN_WINDOW_MS + 1;

		// WHEN the signature arrives
		const error = await runFailure(verifySubmission(timed, nonces, PORT, submission));

		// THEN it's refused as expired
		expect(error.message).toContain("expired");
	});

	it("should refuse a passkey that isn't enrolled, or isn't confirmed", async () => {
		// GIVEN a stranger's key, and one registered but never confirmed in the terminal
		const { ctx, nonces } = await setup();
		const stranger = fakeAuthenticator();
		const unconfirmed = fakeAuthenticator();
		await enrol(ctx, unconfirmed, false);

		// WHEN each signs a batch
		const strangerError = await runFailure(
			verifySubmission(ctx, nonces, PORT, await signed(nonces, stranger)),
		);
		const unconfirmedError = await runFailure(
			verifySubmission(ctx, nonces, PORT, await signed(nonces, unconfirmed)),
		);

		// THEN both are refused
		expect(strangerError.message).toContain("isn't enrolled");
		expect(unconfirmedError.message).toContain("wasn't confirmed");
	});

	it("should refuse a signature without user verification", async () => {
		// GIVEN a touch with no fingerprint or PIN behind it
		const { ctx, key, nonces } = await setup();
		const submission = await signed(nonces, key, { flags: FLAGS.up });

		// WHEN it's submitted
		const error = await runFailure(verifySubmission(ctx, nonces, PORT, submission));

		// THEN it's refused
		expect(error.message).toContain("didn't check out");
	});

	it("should refuse a signature made on another localhost port", async () => {
		// GIVEN a page on another port, such as one an agent serves, asking the same passkey
		const { ctx, key, nonces } = await setup();
		const submission = await signed(nonces, key, { origin: pageOrigin(PORT + 1) });

		// WHEN it's submitted here
		const error = await runFailure(verifySubmission(ctx, nonces, PORT, submission));

		// THEN its origin doesn't match
		expect(error.message).toContain("origin");
	});

	it("should refuse a counter that doesn't go up, and keep one that does", async () => {
		// GIVEN a passkey that counts its signatures, last seen at 5
		const { ctx, key, nonces } = await setup();
		await Effect.runPromise(
			verifySubmission(ctx, nonces, PORT, await signed(nonces, key, { counter: 5 })),
		);

		// WHEN a signature arrives at 5 again
		const error = await runFailure(
			verifySubmission(ctx, nonces, PORT, await signed(nonces, key, { counter: 5 })),
		);

		// THEN it's refused, and the counter kept is 5
		expect(error.message).toContain("counter");
		const [passkey] = await Effect.runPromise(readPasskeys(ctx));
		expect(passkey?.counter).toBe(5);
	});

	it("should refuse a signature from an authenticator of another kind", async () => {
		// GIVEN a passkey enrolled as one that can't be synced, then a signature saying it can
		const { ctx, key, nonces } = await setup();
		const submission = await signed(nonces, key, { flags: FLAGS.up | FLAGS.uv | FLAGS.be });

		// WHEN it's submitted
		const error = await runFailure(verifySubmission(ctx, nonces, PORT, submission));

		// THEN it's refused
		expect(error.message).toContain("another kind of authenticator");
	});

	it("should refuse a batch with a key it doesn't know, though it was signed", async () => {
		// GIVEN a signed batch whose item carries an extra key
		const { ctx, key, nonces } = await setup();
		const batch = JSON.stringify({
			items: [{ kind: "approve-script", post: "demo", version: "v1", force: true }],
		});

		// WHEN it's submitted
		const error = await runFailure(
			verifySubmission(ctx, nonces, PORT, await signed(nonces, key, { batch })),
		);

		// THEN it's refused as a malformed batch
		expect(error.code).toBe("usage");
	});
});

describe("verifyRegistration", () => {
	it("should enrol a passkey made at the page's origin, unconfirmed", async () => {
		// GIVEN a registration for the enrolment's challenge
		const ctx = testContext();
		const key = fakeAuthenticator();

		// WHEN it's verified
		const passkey = await Effect.runPromise(
			verifyRegistration(ctx, PORT, "c1", key.register("c1", ORIGIN)),
		);

		// THEN it's kept as an ES256 public key that can't sign until the user confirms it
		expect(passkey).toMatchObject({ id: key.id, algorithm: "ES256", confirmed: false });
	});

	it("should refuse a registration for another challenge", async () => {
		// GIVEN a registration made for an earlier code's challenge
		const ctx = testContext();
		const key = fakeAuthenticator();

		// WHEN it's verified against this one
		const error = await runFailure(verifyRegistration(ctx, PORT, "c2", key.register("c1", ORIGIN)));

		// THEN nothing is enrolled
		expect(error.code).toBe("needs-approval");
	});
});
