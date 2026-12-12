// The page `review passkey add` opens to enrol a passkey: one button that asks the browser for a
// new passkey on `localhost`, with user verification, and sends its public key back with the
// one-time code from the address's fragment. The code never reaches a server log or a Referer.

export const ENROL_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Enrol a passkey</title>
<link rel="stylesheet" href="page.css">
<script src="enrol.js" defer></script>
</head>
<body>
<main>
  <h1>Enrol a passkey for the review page</h1>
  <p>Once it's enrolled, you confirm decisions on the review page with one touch: Touch ID, Windows Hello, your PIN or a security key. Your terminal asks you to confirm it first.</p>
  <button type="button" id="enrol">Create a passkey</button>
  <p id="status" role="status" aria-live="polite"></p>
</main>
</body>
</html>
`;

export const ENROL_JS = `"use strict";
const status = document.getElementById("status");
const button = document.getElementById("enrol");
const code = new URLSearchParams(location.hash.slice(1)).get("code") || "";

const toBytes = (text) => {
  const base64 = text.replace(/-/g, "+").replace(/_/g, "/");
  return Uint8Array.from(atob(base64 + "===".slice((base64.length + 3) % 4)), (c) => c.charCodeAt(0));
};
const toText = (buffer) => btoa(String.fromCharCode(...new Uint8Array(buffer))).replace(/\\+/g, "-").replace(/\\//g, "_").replace(/=+$/, "");

async function post(path, body) {
  const response = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const json = await response.json().catch(() => undefined);
  if (!response.ok) throw new Error((json && json.message) || "Refused (" + response.status + ").");
  return json;
}

async function enrol() {
  if (location.hostname !== "localhost") {
    status.textContent = "Open this page at localhost: passkeys for the review page live there.";
    return;
  }
  if (!window.PublicKeyCredential) {
    status.textContent = "This browser has no passkeys. Try another browser, or keep deciding in your terminal.";
    return;
  }
  button.disabled = true;
  try {
    const options = await post("api/enrol/start", { code });
    status.textContent = "Waiting for your passkey…";
    const credential = await navigator.credentials.create({
      publicKey: {
        challenge: toBytes(options.challenge),
        rp: { id: options.rpId, name: "shorts-studio review page" },
        user: { id: new TextEncoder().encode(options.user.id), name: options.user.name, displayName: options.user.displayName },
        pubKeyCredParams: options.algorithms.map((alg) => ({ type: "public-key", alg })),
        authenticatorSelection: { residentKey: "preferred", userVerification: "required" },
        excludeCredentials: options.exclude.map((id) => ({ type: "public-key", id: toBytes(id) })),
        attestation: "none",
        timeout: 120000,
      },
    });
    const response = credential.response;
    const done = await post("api/enrol", {
      code,
      registration: {
        id: credential.id,
        rawId: toText(credential.rawId),
        type: "public-key",
        ...(credential.authenticatorAttachment ? { authenticatorAttachment: credential.authenticatorAttachment } : {}),
        clientExtensionResults: {},
        response: {
          attestationObject: toText(response.attestationObject),
          authenticatorData: toText(response.getAuthenticatorData()),
          clientDataJSON: toText(response.clientDataJSON),
          transports: response.getTransports ? response.getTransports() : [],
          publicKey: toText(response.getPublicKey()),
          publicKeyAlgorithm: response.getPublicKeyAlgorithm(),
        },
      },
    });
    status.textContent = "Passkey created (" + done.name + "). " + done.confirm;
  } catch (error) {
    button.disabled = false;
    status.textContent = error && error.name === "NotAllowedError"
      ? "No passkey was created: the prompt was cancelled or timed out. Press the button to try again."
      : (error && error.message) || "No passkey was created.";
  }
}

button.addEventListener("click", enrol);
`;
