// A passkey signature made once with a throwaway key, kept here so `doctor` can verify it: the
// release binary then proves, on the user's machine, that the review page can check signatures.
// The key that made it was never kept, so it signs nothing else.

import { server } from "@passwordless-id/webauthn";
import type { Check } from "@shorts-studio/kernel";
import type { Context } from "@shorts-studio/manifest";
import { Effect } from "effect";
import { howToAsk, whyItCantAsk } from "./owner-reasons.ts";
import { RP_ID } from "./signature.ts";

const VECTOR = {
	publicKey:
		"MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEzms3PyTjcDioiHvapxWDFBsYG4yK1WzzSpepi-vUuyk023VDzbXcsLn0mQW62bVvZ6PeQH08OftrPb4L0g3sIQ",
	clientDataJSON:
		"eyJ0eXBlIjoid2ViYXV0aG4uZ2V0IiwiY2hhbGxlbmdlIjoiY3ZTLWlkYnJxeFNXNGg0NHZOZkl5Z3Bva29yekNCclgzX2gtZHk2elVNSSIsIm9yaWdpbiI6Imh0dHA6Ly9sb2NhbGhvc3Q6MSIsImNyb3NzT3JpZ2luIjpmYWxzZX0",
	authenticatorData: "SZYN5YgOjGh0NBcPZHZgW4_krrmihjLHmVzzuoMdl2MFAAAAAA",
	signature:
		"MEUCIQCuyblUcWUOkQEmcRwjSFg3T8cfm9-Ox09fkjuyuNgrsgIgSI_0US0mDDZI-zt6dX5mlQ9c6Mq3s-ASZfeF9lTMlZY",
	challenge: "cvS-idbrqxSW4h44vNfIygpokorzCBrX3_h-dy6zUMI",
	origin: "http://localhost:1",
} as const;

/** `doctor`'s row: whether a known-good passkey signature verifies here. */
export const passkeyCheck: Effect.Effect<Check> = Effect.tryPromise(() =>
	server.verifyAuthentication(
		{
			id: "doctor",
			rawId: "doctor",
			type: "public-key",
			clientExtensionResults: {},
			response: {
				clientDataJSON: VECTOR.clientDataJSON,
				authenticatorData: VECTOR.authenticatorData,
				signature: VECTOR.signature,
			},
		},
		{ id: "doctor", publicKey: VECTOR.publicKey, algorithm: "ES256", transports: [] },
		{ challenge: VECTOR.challenge, origin: VECTOR.origin, userVerified: true, domain: RP_ID },
	),
).pipe(
	Effect.match({
		onSuccess: (): Check => ({ name: "passkeys", status: "ok", detail: "signatures check out" }),
		onFailure: (error): Check => ({
			name: "passkeys",
			status: "fail",
			detail: `a known signature didn't verify (${String(error)}): the review page can't record decisions`,
			fix: "Decide in your own terminal meanwhile, and report this as a bug.",
		}),
	}),
);

/**
 * `doctor`'s row on a Mac: whether the review page can ask for Touch ID or the password, and under
 * which name. It starts the program that would ask, which shows nothing.
 */
export const ownerPromptCheck = (ctx: Context): Effect.Effect<ReadonlyArray<Check>> =>
	Effect.map(ctx.ownerPrompt.available, (check) => {
		const name = "Touch ID";
		const as = `(it asks as ${ctx.ownerPrompt.asksAs})`;
		if (check.available) {
			const detail = `the review page can ask for it or the Mac's password ${as}`;
			return [{ name, status: "ok", detail }];
		}
		if (check.reason === "not-a-mac") return [];
		const fix = howToAsk(check.reason);
		const detail = `${whyItCantAsk(check.reason)} ${as}`;
		return [
			fix === undefined ? { name, status: "ok", detail } : { name, status: "warn", detail, fix },
		];
	});
