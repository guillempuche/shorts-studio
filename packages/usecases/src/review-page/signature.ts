// Checks that a batch from the review page was signed by the user: a passkey enrolled and
// confirmed here, with user verification (a fingerprint, a face or a PIN), at the page's own
// origin, over the exact batch text and a one-time nonce from this server. Only then is the batch
// decoded, and what's decoded is exactly what was signed. `@passwordless-id/webauthn` checks the
// assertion itself: its signature, the rpId hash, the client data's type, origin and challenge,
// user presence and verification, and the counter.

import { createHash, randomBytes } from "node:crypto";
import { parsers, server } from "@passwordless-id/webauthn";
import { fail, issueLine } from "@shorts-studio/kernel";
import { Effect, Ref, Schema } from "effect";
import type { Context } from "../context.ts";
import { type Batch, BatchText, STRICT } from "./batch.ts";
import { findPasskey, type Passkey, readPasskeys, updatePasskeys } from "./passkeys.ts";

/** The relying party: the page is opened at `localhost`, whatever its port. */
export const RP_ID = "localhost";

/** How long a nonce, or an enrolment code, stays good. */
export const SIGN_WINDOW_MS = 5 * 60_000;

/** Nonces live at once: an old one is dropped for a new one past this. */
const MAX_NONCES = 32;

const base64url = (bytes: Uint8Array): string => Buffer.from(bytes).toString("base64url");

/** A fresh random token: nonces, enrolment codes. */
export const randomToken = (): string => base64url(randomBytes(32));

/**
 * The WebAuthn challenge for `batch` under `nonce`: SHA-256 of the two, as the page computes it.
 * A nonce is always 43 characters, so no other pair runs together into the same bytes.
 */
export const challengeOf = (nonce: string, batch: string): string =>
	base64url(createHash("sha256").update(nonce).update(batch).digest());

/** One server's nonces: each handed out once, taken back once, good for 5 minutes. */
export interface Nonces {
	readonly issue: Effect.Effect<string>;
	/** Takes `nonce` out before anything is checked, so it can't be tried twice. */
	readonly take: (nonce: string) => Effect.Effect<boolean>;
}

export const makeNonces = (ctx: Context): Effect.Effect<Nonces> =>
	Effect.map(Ref.make(new Map<string, number>()), (live) => ({
		issue: Effect.suspend(() => {
			const nonce = randomToken();
			const now = ctx.now().getTime();
			return Ref.update(live, (nonces) => {
				const kept = [...nonces].filter(([, expires]) => expires > now).slice(-(MAX_NONCES - 1));
				return new Map([...kept, [nonce, now + SIGN_WINDOW_MS]]);
			}).pipe(Effect.as(nonce));
		}),
		take: (nonce) =>
			Ref.modify(live, (nonces) => {
				const expires = nonces.get(nonce);
				const rest = new Map(nonces);
				rest.delete(nonce);
				return [expires !== undefined && expires > ctx.now().getTime(), rest] as const;
			}),
	}));

const Base64Url = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_-]+$/u));

/** A passkey's assertion as the page sends it (`AuthenticationResponseJSON`). */
const Assertion = Schema.Struct({
	id: Base64Url,
	rawId: Base64Url,
	type: Schema.Literal("public-key"),
	authenticatorAttachment: Schema.optionalKey(Schema.Literals(["platform", "cross-platform"])),
	clientExtensionResults: Schema.Struct({}),
	response: Schema.Struct({
		clientDataJSON: Base64Url,
		authenticatorData: Base64Url,
		signature: Base64Url,
		userHandle: Schema.optionalKey(Base64Url),
	}),
});

/** What the page posts to record a batch: the nonce, the batch's text, and the signature over both. */
export const Submission = Schema.Struct({
	nonce: Schema.NonEmptyString,
	batch: Schema.String.check(Schema.isMaxLength(256_000)),
	assertion: Assertion,
});
export type Submission = typeof Submission.Type;

/** A batch whose signature was verified here, and the passkey and id it's recorded with. */
export interface SignedBatch {
	readonly batch: Batch;
	readonly passkey: string;
	/** The batch's id: the start of its challenge, unique to its nonce and text. */
	readonly id: string;
}

const verified = new WeakSet<SignedBatch>();

/** Whether `signed` came from `verifySubmission`, not from anywhere else. */
export const isVerified = (signed: SignedBatch): boolean => verified.has(signed);

const refused = (why: string) =>
	fail(
		"needs-approval",
		`Nothing was recorded: ${why}`,
		"Confirm on the review page again, or decide in your own terminal with the commands it shows.",
	);

/** The origin the page must be opened at for a passkey to sign there. */
export const pageOrigin = (port: number): string => `http://${RP_ID}:${port}`;

/**
 * The batch `submission` carries, once its signature checks out. The nonce is taken first, so
 * a refused submission can't be tried again; the passkey's counter is kept under its file's lock.
 */
export const verifySubmission = Effect.fn("review.verifySubmission")(function* (
	ctx: Context,
	nonces: Nonces,
	port: number,
	submission: Submission,
) {
	if (!(yield* nonces.take(submission.nonce))) {
		return yield* refused("the confirmation expired or was already used.");
	}
	const passkey = yield* findPasskey(yield* readPasskeys(ctx), submission.assertion.id).pipe(
		Effect.flatMap((found) =>
			found.confirmed
				? Effect.succeed(found)
				: Effect.fail(refused("that passkey wasn't confirmed.")),
		),
		Effect.mapError((error) =>
			error.code === "not-found" ? refused("that passkey isn't enrolled here.") : error,
		),
	);
	const challenge = challengeOf(submission.nonce, submission.batch);
	const info = yield* Effect.tryPromise({
		try: () =>
			server.verifyAuthentication(
				submission.assertion,
				{
					id: passkey.id,
					publicKey: passkey.publicKey,
					algorithm: passkey.algorithm,
					transports: [],
				},
				{
					challenge,
					origin: pageOrigin(port),
					userVerified: true,
					counter: passkey.counter,
					domain: RP_ID,
				},
			),
		catch: (error) => refused(`the passkey's signature didn't check out (${String(error)}).`),
	});
	// A passkey that couldn't be synced when enrolled can't become one that is: another device.
	const flags = parsers.parseAuthenticator(submission.assertion.response.authenticatorData).flags;
	if (flags.backupEligibility !== passkey.backupEligible) {
		return yield* refused("the signature came from another kind of authenticator.");
	}
	if (info.counter > passkey.counter) yield* keepCounter(ctx, passkey, info.counter);
	const batch = yield* Schema.decodeUnknownEffect(
		BatchText,
		STRICT,
	)(submission.batch).pipe(
		Effect.mapError((error) =>
			fail(
				"usage",
				`The batch wasn't recorded: ${issueLine(error)}.`,
				"Reload the page, then confirm again.",
			),
		),
	);
	const signed: SignedBatch = { batch, passkey: passkey.id, id: challenge.slice(0, 16) };
	verified.add(signed);
	return signed;
});

/** Saves the passkey's new counter, so the same signature can't count twice. */
const keepCounter = (ctx: Context, passkey: Passkey, counter: number) =>
	updatePasskeys(ctx, "review page", (passkeys) =>
		Effect.succeed(
			passkeys.map((each) =>
				each.id === passkey.id ? { ...each, counter: Math.max(each.counter, counter) } : each,
			),
		),
	);

/** A new passkey's registration as the page sends it (`RegistrationJSON`). */
export const Registration = Schema.Struct({
	id: Base64Url,
	rawId: Base64Url,
	type: Schema.Literal("public-key"),
	authenticatorAttachment: Schema.optionalKey(Schema.Literals(["platform", "cross-platform"])),
	clientExtensionResults: Schema.Struct({}),
	response: Schema.Struct({
		attestationObject: Base64Url,
		authenticatorData: Base64Url,
		clientDataJSON: Base64Url,
		transports: Schema.Array(Schema.String),
		publicKey: Base64Url,
		// ES256 and RS256 as COSE numbers them: COSE_ALGORITHMS in passkeys.ts.
		publicKeyAlgorithm: Schema.Literals([-7, -257]),
	}),
});
export type Registration = typeof Registration.Type;

/** The user the page enrols passkeys for: one per machine, the same each time. */
export const ENROL_USER = {
	id: "shorts-studio",
	name: "shorts-studio",
	displayName: "shorts-studio",
};

/** A registration made at the page's origin with user verification, as a passkey not yet confirmed. */
export const verifyRegistration = Effect.fn("review.verifyRegistration")(function* (
	ctx: Context,
	port: number,
	challenge: string,
	registration: Registration,
) {
	const info = yield* Effect.tryPromise({
		try: () =>
			server.verifyRegistration(
				{
					...registration,
					response: { ...registration.response, transports: [] },
					user: ENROL_USER,
				},
				{ challenge, origin: pageOrigin(port), userVerified: true, domain: RP_ID },
			),
		catch: (error) =>
			fail(
				"needs-approval",
				`The passkey wasn't enrolled: ${String(error)}`,
				"Run shorts-studio review passkey add again in your own terminal.",
			),
	});
	const flags = parsers.parseAuthenticator(registration.response.authenticatorData).flags;
	if (info.credential.algorithm !== "ES256" && info.credential.algorithm !== "RS256") {
		return yield* fail(
			"usage",
			`The passkey uses ${info.credential.algorithm}, which the review page doesn't take.`,
			"Use another passkey, such as the computer's own or a security key.",
		);
	}
	return {
		id: info.credential.id,
		publicKey: info.credential.publicKey,
		algorithm: info.credential.algorithm,
		counter: info.authenticator.counter,
		aaguid: info.authenticator.aaguid,
		name: info.authenticator.name,
		backupEligible: flags.backupEligibility,
		createdAt: ctx.now().toISOString(),
		confirmed: false,
	} satisfies Passkey;
});
