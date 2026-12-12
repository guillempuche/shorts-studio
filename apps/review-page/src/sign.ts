// Confirming a batch with the user's passkey, as signed-review's page did: a one-time nonce from
// the server, the passkey's signature over that nonce and the batch's exact text, then the
// submission. The server checks all of it and records nothing otherwise.

import { send } from "./api.ts";
import { type BatchItem, bytesOf, textOf } from "./model.ts";

/** A batch ready to sign: its text, the nonce it goes with, and the challenge the passkey signs. */
export interface Frozen {
	readonly text: string;
	readonly items: ReadonlyArray<BatchItem>;
	readonly nonce: string;
	readonly challenge: Uint8Array<ArrayBuffer>;
	/** How long the nonce lasts, so the page can ask for a new one before it runs out. */
	readonly expiresInMs: number;
}

/** Asks for a nonce and works out the challenge now, so Confirm calls the passkey prompt at once. */
export const freeze = async (items: ReadonlyArray<BatchItem>): Promise<Frozen> => {
	const text = JSON.stringify({ items });
	const { nonce, expiresInMs } = await send<{ nonce: string; expiresInMs: number }>(
		"api/challenge",
		{},
	);
	const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(nonce + text));
	return { text, items, nonce, challenge: new Uint8Array(digest), expiresInMs };
};

/** What the server recorded, one line per decision or edit. */
export interface Receipt {
	readonly recorded: ReadonlyArray<{ readonly post: string; readonly what: string }>;
}

/** The passkey prompt was cancelled or timed out: nothing was sent. */
export class Cancelled extends Error {}

/** Signs `batch` with one of `passkeys` and submits it; the server's refusal is the error. */
export const signAndSubmit = async (
	batch: Frozen,
	passkeys: ReadonlyArray<string>,
): Promise<Receipt> => {
	let credential: Credential | null;
	try {
		credential = await navigator.credentials.get({
			publicKey: {
				challenge: batch.challenge,
				rpId: "localhost",
				allowCredentials: passkeys.map((id) => ({ type: "public-key", id: bytesOf(id) })),
				userVerification: "required",
				timeout: 120_000,
			},
		});
	} catch (error) {
		if (error instanceof DOMException && error.name === "NotAllowedError")
			throw new Cancelled("The passkey prompt was cancelled or timed out.");
		throw error;
	}
	if (!(credential instanceof PublicKeyCredential))
		throw new Cancelled("The passkey prompt gave no passkey.");
	const response = credential.response as AuthenticatorAssertionResponse;
	return send<Receipt>("api/submit", {
		nonce: batch.nonce,
		batch: batch.text,
		assertion: {
			id: credential.id,
			rawId: textOf(credential.rawId),
			type: "public-key",
			...(credential.authenticatorAttachment
				? { authenticatorAttachment: credential.authenticatorAttachment }
				: {}),
			clientExtensionResults: {},
			response: {
				clientDataJSON: textOf(response.clientDataJSON),
				authenticatorData: textOf(response.authenticatorData),
				signature: textOf(response.signature),
				...(response.userHandle ? { userHandle: textOf(response.userHandle) } : {}),
			},
		},
	});
};
