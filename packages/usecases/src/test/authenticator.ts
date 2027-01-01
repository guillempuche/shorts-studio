// A passkey for tests: a P-256 key that registers and signs as a browser's authenticator would.
// Its bytes are built here from the WebAuthn spec's layout, not with the verifying library, so a
// mistake in one can't hide in the other.

import { createHash, generateKeyPairSync, type KeyObject, sign } from "node:crypto";
import type { Submission } from "@shorts-studio/review-contract";
import type { Registration } from "../review-page/signature.ts";

const b64u = (bytes: Uint8Array | string): string => Buffer.from(bytes).toString("base64url");
const sha256 = (data: Uint8Array | string): Buffer => createHash("sha256").update(data).digest();

/** Authenticator data flags (WebAuthn §6.1). */
export const FLAGS = { up: 0x01, uv: 0x04, be: 0x08, bs: 0x10, at: 0x40 } as const;

export interface FakeAuthenticatorOptions {
	/** The credential id, base64url. */
	readonly id?: string;
	/** Flags every signature carries; user presence and verification by default. */
	readonly flags?: number;
	/** The relying party it signs for. */
	readonly rpId?: string;
}

export interface FakeAuthenticator {
	readonly id: string;
	/** The registration the page would send for `challenge`, at `origin`. */
	readonly register: (challenge: string, origin: string) => Registration;
	/** The assertion over `challenge` at `origin`, with its counter and flags. */
	readonly assert: (
		challenge: string,
		origin: string,
		options?: { readonly counter?: number; readonly flags?: number; readonly type?: string },
	) => Submission["assertion"];
}

const authenticatorData = (rpId: string, flags: number, counter: number): Buffer => {
	const count = Buffer.alloc(4);
	count.writeUInt32BE(counter);
	return Buffer.concat([sha256(rpId), Buffer.from([flags]), count]);
};

const clientData = (type: string, challenge: string, origin: string): string =>
	JSON.stringify({ type, challenge, origin, crossOrigin: false });

export const fakeAuthenticator = (options: FakeAuthenticatorOptions = {}): FakeAuthenticator => {
	const { publicKey, privateKey }: { publicKey: KeyObject; privateKey: KeyObject } =
		generateKeyPairSync("ec", { namedCurve: "P-256" });
	const id =
		options.id ?? b64u(sha256(publicKey.export({ format: "der", type: "spki" })).subarray(0, 16));
	const rpId = options.rpId ?? "localhost";
	const baseFlags = options.flags ?? FLAGS.up | FLAGS.uv;
	return {
		id,
		register: (challenge, origin) => ({
			id,
			rawId: id,
			type: "public-key",
			clientExtensionResults: {},
			response: {
				// Attestation "none": the verifier reads the authenticator data and the public key.
				attestationObject: b64u("none"),
				authenticatorData: b64u(authenticatorData(rpId, baseFlags | FLAGS.at, 0)),
				clientDataJSON: b64u(clientData("webauthn.create", challenge, origin)),
				transports: ["internal"],
				publicKey: b64u(publicKey.export({ format: "der", type: "spki" })),
				publicKeyAlgorithm: -7,
			},
		}),
		assert: (challenge, origin, assertion = {}) => {
			const data = authenticatorData(rpId, assertion.flags ?? baseFlags, assertion.counter ?? 0);
			const client = clientData(assertion.type ?? "webauthn.get", challenge, origin);
			const signature = sign("sha256", Buffer.concat([data, sha256(client)]), privateKey);
			return {
				id,
				rawId: id,
				type: "public-key",
				clientExtensionResults: {},
				response: {
					clientDataJSON: b64u(client),
					authenticatorData: b64u(data),
					signature: b64u(signature),
				},
			};
		},
	};
};
