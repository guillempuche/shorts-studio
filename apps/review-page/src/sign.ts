// Confirming a batch: a one-time nonce from the server, then either the passkey's signature over
// that nonce and the batch's exact text, or the batch alone for the Mac to ask its owner about. The
// server checks all of it and records nothing otherwise.

import type { Batch, BatchItem, Receipt } from "@shorts-studio/review-contract";
import { PAGE_CLOSED, send } from "./api.ts";
import { bytesOf, textOf } from "./model.ts";

/** A batch ready to sign: its text, the nonce it goes with, and the challenge the passkey signs. */
export interface Frozen {
	readonly text: string;
	readonly items: ReadonlyArray<BatchItem>;
	readonly nonce: string;
	readonly challenge: Uint8Array<ArrayBuffer>;
	/** How long the nonce lasts, so the page can ask for a new one before it runs out. */
	readonly expiresInMs: number;
}

/** The batch's exact text: what a passkey signs, and what the server decodes. */
const batchText = (items: Batch["items"]): string => JSON.stringify({ items } satisfies Batch);

/** Asks for a nonce and works out the challenge now, so Confirm calls the passkey prompt at once. */
export const freeze = async (items: ReadonlyArray<BatchItem>): Promise<Frozen> => {
	const text = batchText(items);
	const { nonce, expiresInMs } = await send("POST /api/challenge", {});
	const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(nonce + text));
	return { text, items, nonce, challenge: new Uint8Array(digest), expiresInMs };
};

/** The user stopped it before it was confirmed: a passkey prompt cancelled, or the dialog closed. */
export class Cancelled extends Error {}

/**
 * Sends `items` for the Mac to confirm, and waits for its owner's answer. Aborting `signal` closes
 * the Mac's prompt.
 */
export const askTheMac = async (
	items: ReadonlyArray<BatchItem>,
	signal: AbortSignal,
): Promise<Receipt> => {
	const { nonce } = await send("POST /api/challenge", {}, { signal }).catch(() => {
		if (signal.aborted) throw new Cancelled();
		throw new Error(PAGE_CLOSED);
	});
	return send("POST /api/confirm", { nonce, batch: batchText(items) }, { signal }).catch(
		(error: unknown) => {
			throw signal.aborted ? new Cancelled() : error;
		},
	);
};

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
	return send("POST /api/submit", {
		nonce: batch.nonce,
		batch: batch.text,
		assertion: {
			id: credential.id,
			rawId: textOf(credential.rawId),
			type: "public-key",
			...(credential.authenticatorAttachment
				? {
						authenticatorAttachment: credential.authenticatorAttachment as AuthenticatorAttachment,
					}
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
