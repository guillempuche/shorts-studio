// The passkeys enrolled on this machine for the review page: `review/passkeys.json` in the data
// folder. It holds public keys and ids only, never anything that can sign. A passkey counts once
// the user confirmed it in the terminal that enrolled it.

import { lstatSync } from "node:fs";
import { join } from "node:path";
import {
	ensureDir,
	fail,
	lockBusy,
	readJsonFile,
	type ShortsError,
	withLock,
	writeJsonFile,
} from "@shorts-studio/kernel";
import type { Context } from "@shorts-studio/manifest";
import { PasskeyStatus } from "@shorts-studio/manifest";
import { Effect, Layer, Schema } from "effect";

/** The algorithms enrolment offers, as WebAuthn names them and as the browser numbers them. */
export const PasskeyAlgorithm = Schema.Literals(["ES256", "RS256"]);
export type PasskeyAlgorithm = typeof PasskeyAlgorithm.Type;
export const COSE_ALGORITHMS: Readonly<Record<PasskeyAlgorithm, number>> = {
	ES256: -7,
	RS256: -257,
};

export const Passkey = Schema.Struct({
	/** The credential id the browser gave, base64url. */
	id: Schema.NonEmptyString,
	/** The public key, SPKI DER in base64url, as the browser's `getPublicKey()` gives it. */
	publicKey: Schema.NonEmptyString,
	algorithm: PasskeyAlgorithm,
	/** The highest signature counter seen; many passkeys always send 0. */
	counter: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
	/** The authenticator's model id, and its name when it's a known one. */
	aaguid: Schema.String,
	name: Schema.String,
	/** Whether the passkey may be synced to other devices: fixed at enrolment. */
	backupEligible: Schema.Boolean,
	createdAt: Schema.String,
	/** The user confirmed it in the terminal that enrolled it; until then it signs nothing. */
	confirmed: Schema.Boolean,
});
export type Passkey = typeof Passkey.Type;

const PasskeysFile = Schema.Struct({ passkeys: Schema.Array(Passkey) });

export const reviewFolder = (ctx: Context): string => join(ctx.paths.data, "review");
const passkeysFile = (ctx: Context): string => join(reviewFolder(ctx), "passkeys.json");

const FIX =
	"Remove the passkeys file's broken entry, or the file, then enrol again: shorts-studio review passkey add";

/**
 * Whether the passkeys file is there. Only the system's own "not found" says it isn't: a folder that
 * can't be read must not pass for no passkey, which would let the Mac's prompt confirm instead.
 */
const passkeysFileExists = (ctx: Context): boolean => {
	try {
		lstatSync(passkeysFile(ctx));
		return true;
	} catch (error) {
		return !(error instanceof Error && "code" in error && error.code === "ENOENT");
	}
};

/** The enrolled passkeys, confirmed or not; none when the file isn't there yet. */
export const readPasskeys = (ctx: Context): Effect.Effect<ReadonlyArray<Passkey>, ShortsError> =>
	Effect.suspend(() =>
		passkeysFileExists(ctx)
			? Effect.map(readJsonFile(passkeysFile(ctx), PasskeysFile, FIX), (file) => file.passkeys)
			: Effect.succeed([]),
	);

/** Whether a confirmed passkey exists, so the page's route is worth naming. */
export const hasConfirmedPasskey = (ctx: Context): Effect.Effect<boolean> =>
	readPasskeys(ctx).pipe(
		Effect.map((passkeys) => passkeys.some((passkey) => passkey.confirmed)),
		Effect.orElseSucceed(() => false),
	);

/**
 * Applies `change` to the passkeys under the file's lock, so two review servers sharing the data
 * folder can't lose each other's counters or enrolments.
 */
export const updatePasskeys = <E>(
	ctx: Context,
	command: string,
	change: (passkeys: ReadonlyArray<Passkey>) => Effect.Effect<ReadonlyArray<Passkey>, E>,
): Effect.Effect<ReadonlyArray<Passkey>, E | ShortsError> =>
	ensureDir(reviewFolder(ctx)).pipe(
		Effect.andThen(
			withLock(
				join(reviewFolder(ctx), "passkeys.lock"),
				command,
				lockBusy("The passkeys file"),
				Effect.gen(function* () {
					const next = yield* change(yield* readPasskeys(ctx));
					yield* writeJsonFile(passkeysFile(ctx), PasskeysFile, { passkeys: next });
					return next;
				}),
				{ processStartedAt: ctx.processStartedAt, machine: ctx.machineId() },
			),
		),
	);

/** The passkey `id` names, or a refusal that records nothing. */
export const findPasskey = (
	passkeys: ReadonlyArray<Passkey>,
	id: string,
): Effect.Effect<Passkey, ShortsError> => {
	const found = passkeys.find((passkey) => passkey.id === id);
	return found === undefined
		? Effect.fail(
				fail(
					"not-found",
					"No passkey with that id is enrolled here.",
					"See them with shorts-studio review passkey list.",
				),
			)
		: Effect.succeed(found);
};

/** Review's answer to PasskeyStatus, which the decision gate asks. */
export const passkeyStatusLayer = Layer.succeed(
	PasskeyStatus,
	PasskeyStatus.of({ confirmed: hasConfirmedPasskey }),
);
