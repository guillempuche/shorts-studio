// The page `review passkey add` opens to make a passkey: one button that asks the browser for a new
// passkey on `localhost`, with user verification, and sends its public key back with the one-time
// code from the address's fragment. The code never reaches a server log or a Referer. The passkey
// counts only once the user keeps it in the terminal's question, so the page then waits to say how
// that ended.

export const ENROL_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Approve with one touch · shorts-studio</title>
<link rel="stylesheet" href="page.css">
<script src="enrol.js" defer></script>
</head>
<body>
<main class="page narrow">
  <section class="card">
    <div class="card-header">
      <h1>Approve with one touch</h1>
      <p>Make a passkey, and the review page takes your approvals with a touch, your face or a PIN. A passkey is a key your browser or password manager keeps for you: there's nothing to remember.</p>
    </div>
    <ol class="steps">
      <li id="create"><strong>Create it here.</strong> Your browser asks where to keep it.</li>
      <li id="keep"><strong>Say you want to keep it.</strong> shorts-studio asks in a window of its own, or in the terminal you started from.</li>
    </ol>
    <p><button type="button" class="primary" id="enrol">Create the passkey</button></p>
    <div id="status" class="enrol-status" role="status"></div>
  </section>
</main>
</body>
</html>
`;

export const ENROL_JS = `"use strict";
const status = document.getElementById("status");
const button = document.getElementById("enrol");
const steps = { create: document.getElementById("create"), keep: document.getElementById("keep") };
const code = new URLSearchParams(location.hash.slice(1)).get("code") || "";

const toBytes = (text) => {
  const base64 = text.replace(/-/g, "+").replace(/_/g, "/");
  return Uint8Array.from(atob(base64 + "===".slice((base64.length + 3) % 4)), (c) => c.charCodeAt(0));
};
const toText = (buffer) => btoa(String.fromCharCode(...new Uint8Array(buffer))).replace(/\\+/g, "-").replace(/\\//g, "_").replace(/=+$/, "");

const STOPPED = "The program in your terminal has stopped.";

/** The server's own reason, or none when it gave no answer: it stopped. */
class Refused extends Error {}

async function post(path, body) {
  const response = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => undefined);
  const json = response && (await response.json().catch(() => undefined));
  if (!response || !json) throw new Refused("");
  if (!response.ok) throw new Refused(json.message || "The request was refused.");
  return json;
}

const say = (...lines) => status.replaceChildren(...lines.filter(Boolean).map((line) => {
  const paragraph = document.createElement("p");
  paragraph.textContent = line;
  return paragraph;
}));

/** Marks the step the person is on; none once it's over. */
const at = (step) => {
  for (const [name, item] of Object.entries(steps)) {
    if (name === step) item.setAttribute("aria-current", "step");
    else item.removeAttribute("aria-current");
  }
};

/**
 * Whether this tab sent a passkey with this code, so a reload goes on waiting for the answer. Kept
 * by the tab, not in the address, where another program could claim it. A browser that keeps nothing
 * offers to create one again, and the server says that one was sent.
 */
const MADE = "shorts-studio passkey made";
const wasMade = () => {
  try { return code !== "" && sessionStorage.getItem(MADE) === code; } catch { return false; }
};
const keepMade = () => {
  try { sessionStorage.setItem(MADE, code); } catch {}
};

/** The passkey was sent: waits for the answer to the question about keeping it. */
async function untilKept() {
  button.hidden = true;
  at("keep");
  say("Created. Now say you want to keep it, in the window that opened or in your terminal.");
  try {
    let outcome = "waiting";
    while (outcome === "waiting") outcome = (await post("api/enrol/outcome", { code })).outcome;
    at(undefined);
    if (outcome === "kept") say("All set. You can close this tab.");
    else say("It wasn't kept, so it approves nothing.", "To try again, run shorts-studio review passkey add in your terminal.");
  } catch (error) {
    at(undefined);
    say(error.message || STOPPED, error.message ? "" : "To see whether the passkey was kept, run shorts-studio review passkey list there.");
  }
}

/** What to do when the browser made no passkey. It says the same for a cancel and for a password manager that can't. */
const notCreated = (worksWithout) => say(
  "Nothing was created. If you didn't cancel, your password manager may not save passkeys for this page.",
  worksWithout
    ? "You don't need one: the review page asks for Touch ID or your Mac's password by itself. Close this tab, and press Ctrl-C in your terminal."
    : "Try again without the password manager, or open this address in another browser: the one you'll approve in.",
);

async function create(options) {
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
  return {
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
  };
}

async function enrol() {
  if (location.hostname !== "localhost") return say("Open this page at localhost: passkeys for the review page live there.");
  if (!window.PublicKeyCredential) return say("This browser has no passkeys. Open this address in another one: the one you'll approve in.");
  button.disabled = true;
  let options;
  try {
    options = await post("api/enrol/start", { code });
  } catch (error) {
    button.hidden = true;
    return say("Nothing was created. " + (error.message || STOPPED), "Run shorts-studio review passkey add again in your terminal.");
  }
  let registration;
  try {
    say("Waiting for your browser…");
    registration = await create(options);
  } catch (error) {
    button.disabled = false;
    if (error && error.name === "InvalidStateError") return say("This browser or password manager already has a passkey for the review page, so there's nothing to do. You can close this tab, and press Ctrl-C in your terminal.");
    if (error && error.name === "NotAllowedError") return notCreated(options.worksWithout);
    return say("Nothing was created: " + ((error && error.message) || "the browser didn't say why") + ".");
  }
  try {
    await post("api/enrol", { code, registration });
  } catch (error) {
    button.hidden = true;
    return say("Your browser made a passkey, but shorts-studio didn't take it in. " + (error.message || STOPPED), "It approves nothing, so you can delete it.");
  }
  keepMade();
  await untilKept();
}

at("create");
button.addEventListener("click", enrol);
if (wasMade()) void untilKept();
`;
