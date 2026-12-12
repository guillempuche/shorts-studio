// The review page's inbox as the browser draws it: every entry waiting on the user, their choices,
// the summary they read before confirming, the passkey prompt, and the receipt the server sends
// back. The choices live in `choices`, outside the page's elements, so a refresh never loses them.
// Where the page can't sign, it shows the terminal commands that record the same.

export const INBOX_VIEW_JS = `
let inbox = { entries: [], problems: [], canDecide: false, pageDecisions: true, passkeys: [] };
let choices = {};
/** The batch as the summary froze it, with its nonce and challenge, ready for one click. */
let frozen;
let refreshNonce;

const inboxList = document.getElementById("inbox-list");
const decideStatus = document.getElementById("decide-status");
const reviewButton = document.getElementById("review-choices");
const summary = document.getElementById("summary");
const receipt = document.getElementById("receipt");

const atLocalhost = location.hostname === "localhost";
const canSignHere = () => atLocalhost && inbox.canDecide && !!window.PublicKeyCredential;

function choose(entry, change) {
  const key = entryKey(entry);
  choices[key] = { ...(choices[key] || {}), ...change };
  closeSummary();
  receipt.hidden = true;
  countChoices();
}

function countChoices() {
  const { items } = batchOf(inbox.entries, choices);
  setText(decideStatus, items.length === 0 ? "Nothing chosen yet." : items.length + (items.length === 1 ? " choice" : " choices") + " ready to confirm.");
  reviewButton.disabled = items.length === 0;
}

/** A group of radio buttons for one decision, kept in \`choices\` under \`field\`. */
function decisionGroup(entry, legend, options, field) {
  const current = (choices[entryKey(entry)] || {})[field] || "";
  const name = "d-" + entryKey(entry).split(" ").join("-") + "-" + field;
  return h("fieldset", { class: "decision" }, h("legend", { text: legend }),
    options.map(([value, label]) => {
      // An id, so a radio that has the focus keeps it when the inbox is drawn again.
      const input = h("input", { type: "radio", name, value, id: name + "-" + (value || "none") });
      input.checked = value === current;
      input.addEventListener("change", () => choose(entry, { [field]: value || undefined }));
      return h("label", {}, input, " " + label);
    }));
}

/** A text box whose value is kept in \`choices\` under \`field\`. */
function textBox(entry, label, field, value, multiline) {
  const id = "t-" + entryKey(entry).split(" ").join("-") + "-" + field;
  const box = h(multiline ? "textarea" : "input", multiline ? { id } : { id, type: "text" });
  box.value = value;
  // A text box as tall as what it holds, so a script is read whole rather than two lines at a time.
  if (multiline) box.rows = Math.min(20, Math.max(3, String(value).split("\\n").length + 1));
  box.addEventListener("input", () => choose(entry, { [field]: box.value }));
  return [h("label", { for: id, text: label }), box];
}

function scriptEntry(entry) {
  const choice = choices[entryKey(entry)] || {};
  const prompts = choice.prompts || {};
  return [
    entry.problem ? h("p", { class: "problem", text: entry.problem }) : undefined,
    textBox(entry, "Script", "text", choice.text !== undefined ? choice.text : entry.text, true),
    textBox(entry, "Hook, the on-screen title", "hook", choice.hook !== undefined ? choice.hook : entry.hook || "", false),
    h("ol", { class: "beats" }, entry.beats.map((beat) => {
      const id = "p-" + entry.post + "-" + beat.beat;
      const box = h("textarea", { id });
      box.value = prompts[beat.beat] !== undefined ? prompts[beat.beat] : beat.prompt || "";
      box.addEventListener("input", () => choose(entry, { prompts: { ...((choices[entryKey(entry)] || {}).prompts || {}), [beat.beat]: box.value } }));
      const about = [beat.world ? "world " + beat.world : "", beat.characters.length ? "with " + beat.characters.join(", ") : ""].filter(Boolean).join(", ");
      return h("li", {}, h("label", { for: id, text: "Beat " + beat.beat + "'s image prompt" + (about ? " (" + about + ")" : "") }), box);
    })),
    entry.pictures.length ? h("div", { class: "pictures" }, entry.pictures.map((set) =>
      h("figure", {}, set.pictures.map((hash, i) => h("img", { src: "pictures/" + set.kind + "/" + set.name + "/" + hash, alt: set.name + ", picture " + (i + 1) })),
        h("figcaption", { text: set.kind + " " + set.name + (set.pictures.length ? "" : ": no pictures") })))) : undefined,
    decisionGroup(entry, "The script, its prompts and pictures", [["approve", "Approve"], ["", "Not yet"]], "decision"),
  ];
}

function draftEntry(entry) {
  const choice = choices[entryKey(entry)] || {};
  const left = choice.leaveNotes || [];
  return [
    h("p", {}, h("a", { href: "#title-" + entry.post, text: "Watch the draft and add notes below" })),
    entry.notes.length ? h("fieldset", {}, h("legend", { text: "Notes the review takes in" }), entry.notes.map((note) => {
      const box = h("input", { type: "checkbox", id: "n-" + entryKey(entry).split(" ").join("-") + "-" + note.id });
      box.checked = !left.includes(note.id);
      box.addEventListener("change", () => choose(entry, { leaveNotes: box.checked ? left.filter((id) => id !== note.id) : [...left, note.id] }));
      return h("label", {}, box, " " + clock(note.frame) + (note.beat === undefined ? "" : ", beat " + note.beat) + ": " + note.text);
    })) : undefined,
    decisionGroup(entry, "The draft", [["approve", "Approve"], ["fix", "Ask for fixes"], ["reject", "Reject"], ["", "Not yet"]], "decision"),
    textBox(entry, "Note", "note", choice.note || "", true),
    textBox(entry, "Notes per beat, one a line, like 3: too dark", "beatNotes", choice.beatNotes || "", true),
  ];
}

function attemptsEntry(entry) {
  const verdicts = (choices[entryKey(entry)] || {}).verdicts || {};
  const picture = (attempt, label) => h("img", { src: "files/" + entry.post + "/attempts/" + attempt.id, alt: label + ": " + (attempt.prompt || "no prompt recorded") });
  // Named by their place, as the user compares them; the model and id are there for who wants them.
  const about = (attempt) => h("p", { class: "muted about", text: attempt.model + (attempt.world ? ", world " + attempt.world : "") + ", " + attempt.id });
  return [
    entry.current ? h("figure", { class: "current" }, picture(entry.current, "Shown now"), h("figcaption", { text: "Shown now" }), about(entry.current)) : undefined,
    h("div", { class: "attempts" }, entry.candidates.map((attempt, i) =>
      h("fieldset", { class: "attempt" }, h("legend", { text: "Option " + (i + 1) }),
        picture(attempt, "Option " + (i + 1)), about(attempt),
        [["pick", "Pick"], ["reject", "Reject"], ["", "Not yet"]].map(([value, label]) => {
          const input = h("input", { type: "radio", name: "a-" + attempt.id, value, id: "a-" + attempt.id + "-" + (value || "none") });
          input.checked = (verdicts[attempt.id] || "") === value;
          input.addEventListener("change", () => choose(entry, { verdicts: { ...verdicts, [attempt.id]: value || undefined } }));
          return h("label", {}, input, " " + label);
        })))),
  ];
}

function carouselEntry(entry) {
  const choice = choices[entryKey(entry)] || {};
  return [
    h("ol", { class: "titles" }, entry.titles.map((title) => h("li", { text: title }))),
    h("p", {}, h("a", { href: "#title-" + entry.post, text: "See the slides below" })),
    decisionGroup(entry, "The " + entry.platform + " carousel", [["approve", "Approve"], ["fix", "Ask for fixes"], ["reject", "Reject"], ["", "Not yet"]], "decision"),
    textBox(entry, "Note", "note", choice.note || "", true),
    textBox(entry, "Notes per slide, one a line, like 3: too long", "slideNotes", choice.slideNotes || "", true),
  ];
}

const TITLES = { script: "script to approve", draft: "draft to review", carousel: "slides to review" };

function renderInbox() {
  const cards = inbox.entries.map((entry) => {
    const id = "e-" + entryKey(entry).split(" ").join("-");
    const title = (entry.title || entry.post) + ": " + (entry.kind === "attempts" ? "beat " + entry.beat + "'s images" : entry.kind === "carousel" ? entry.platform + " " + TITLES.carousel : TITLES[entry.kind]);
    const body = entry.kind === "script" ? scriptEntry(entry) : entry.kind === "draft" ? draftEntry(entry) : entry.kind === "attempts" ? attemptsEntry(entry) : carouselEntry(entry);
    return h("li", {}, h("article", { class: "entry", "aria-labelledby": id }, h("h3", { id, text: title }), body));
  });
  // Whether the page can record choices is said before any is made, not at the end.
  document.getElementById("can-decide").textContent = canSignHere()
    ? "Make your choices, then confirm them all at once with your passkey."
    : fallbackReason() + " Until then, the page gives you the terminal commands for your choices.";
  inboxList.replaceChildren(...(cards.length ? cards : [h("li", { class: "muted", text: "Nothing is waiting for you." })]),
    ...inbox.problems.map((problem) => h("li", { class: "problem", text: problem.post + ": " + problem.message })));
  countChoices();
}

async function loadInbox() {
  let answer;
  try { answer = await jsonOf(await fetch("api/inbox")); } catch { answer = undefined; }
  if (!answer || !answer.entries) return;
  inbox = answer;
  choices = keptChoices(choices, inbox.entries);
  // A form being typed in keeps its place: the inbox is drawn again only around it.
  // The caret too, so typing carries on where it was.
  const was = document.activeElement;
  const active = was && was.id;
  const caret = was && typeof was.selectionStart === "number" ? [was.selectionStart, was.selectionEnd] : undefined;
  renderInbox();
  if (active) {
    const again = document.getElementById(active);
    if (again && again !== was) {
      again.focus();
      if (caret && typeof again.setSelectionRange === "function") { try { again.setSelectionRange(caret[0], caret[1]); } catch {} }
    }
  }
}

function closeSummary() {
  frozen = undefined;
  clearTimeout(refreshNonce);
  summary.hidden = true;
}

/** Asks for a nonce and works out the challenge now, so Confirm calls the passkey prompt at once. */
async function freeze(text, items) {
  const { nonce, expiresInMs } = await send("api/challenge", {});
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(nonce + text));
  frozen = { text, items, nonce, challenge: new Uint8Array(digest) };
  // Refreshed quietly before it runs out, so the user can take their time.
  clearTimeout(refreshNonce);
  refreshNonce = setTimeout(() => freeze(text, items).catch(() => {}), Math.max(30000, expiresInMs - 60000));
}

async function openSummary() {
  const { items, problems } = batchOf(inbox.entries, choices);
  const heading = h("h3", { id: "summary-title", text: "You're about to record" });
  const list = h("ul", {}, items.map((item) => h("li", { text: summaryLine(item) })));
  const change = h("button", { type: "button", text: "Change something" });
  change.addEventListener("click", () => { closeSummary(); reviewButton.focus(); });
  summary.hidden = false;
  if (problems.length) {
    summary.replaceChildren(h("h3", { id: "summary-title", text: "Fix these first" }), h("ul", { class: "problem" }, problems.map((p) => h("li", { text: p }))), change);
    summary.focus();
    return;
  }
  if (!canSignHere()) {
    summary.replaceChildren(heading, list, h("p", { text: fallbackReason() }),
      h("p", { text: "Run these in your own terminal to record the same:" }),
      h("div", { class: "commands" }, items.map((item) => h("code", { text: commandOf(item) }))), change);
    summary.focus();
    return;
  }
  const confirm = h("button", { type: "button", class: "primary", text: "Confirm with your passkey" });
  summary.replaceChildren(heading, list, h("p", { class: "muted", text: "One touch records all of these. Your passkey prompt names localhost." }), confirm, change);
  summary.focus();
  confirm.disabled = true;
  try {
    await freeze(JSON.stringify({ items }), items);
    confirm.disabled = false;
  } catch (error) {
    summary.append(h("p", { class: "problem", role: "alert", text: error.message }));
  }
  confirm.addEventListener("click", sign);
}

function fallbackReason() {
  if (!atLocalhost) return "Passkeys work at localhost: open http://localhost:" + location.port + location.pathname + " to confirm here.";
  if (!inbox.pageDecisions) return "Decisions on this page are switched off (review.pageDecisions).";
  if (!inbox.passkeys.length) return "No passkey is enrolled yet: run review passkey add in your own terminal, once.";
  return "This browser can't use passkeys.";
}

async function sign(event) {
  if (!frozen) return;
  const batch = frozen;
  // One prompt at a time: a second click while the passkey asks would sign the batch twice.
  const confirm = event && event.currentTarget;
  if (confirm) confirm.disabled = true;
  const old = document.getElementById("sign-message");
  if (old) old.remove();
  decideStatus.textContent = "Waiting for your passkey…";
  let credential;
  try {
    credential = await navigator.credentials.get({ publicKey: {
      challenge: batch.challenge,
      rpId: "localhost",
      allowCredentials: inbox.passkeys.map((id) => ({ type: "public-key", id: bytesOf(id) })),
      userVerification: "required",
      timeout: 120000,
    } });
  } catch (error) {
    // The message takes the focus, so it's read once; the status line is cleared, not repeated.
    decideStatus.textContent = "";
    const message = h("p", { id: "sign-message", class: "problem", tabindex: "-1", text: error && error.name === "NotAllowedError"
      ? "Nothing was recorded: the passkey prompt was cancelled or timed out. Confirm again when you're ready."
      : "Nothing was recorded: " + ((error && error.message) || "the passkey couldn't sign.") });
    summary.append(message);
    if (confirm) confirm.disabled = false;
    message.focus();
    return;
  }
  const response = credential.response;
  try {
    const applied = await send("api/submit", {
      nonce: batch.nonce,
      batch: batch.text,
      assertion: {
        id: credential.id,
        rawId: textOf(credential.rawId),
        type: "public-key",
        ...(credential.authenticatorAttachment ? { authenticatorAttachment: credential.authenticatorAttachment } : {}),
        clientExtensionResults: {},
        response: {
          clientDataJSON: textOf(response.clientDataJSON),
          authenticatorData: textOf(response.authenticatorData),
          signature: textOf(response.signature),
          ...(response.userHandle ? { userHandle: textOf(response.userHandle) } : {}),
        },
      },
    });
    closeSummary();
    choices = {};
    receipt.hidden = false;
    receipt.replaceChildren(h("h3", { id: "receipt-title", text: "Recorded" }), h("ul", {}, applied.recorded.map((r) => h("li", { text: r.post + ": " + r.what }))), doneButton());
    receipt.focus();
    decideStatus.textContent = "Recorded. The agent hears of it.";
    await loadInbox();
    for (const view of views.values()) await refresh(view.slug, ["post"]);
  } catch (error) {
    // Nothing was recorded; the choices stay, on the new versions, for the user to look again.
    closeSummary();
    receipt.hidden = false;
    receipt.replaceChildren(h("h3", { id: "receipt-title", text: "Nothing was recorded" }), h("p", { class: "problem", text: error.message }), doneButton());
    receipt.focus();
    await loadInbox();
  }
}

/** Closes the receipt, which would otherwise keep half the sticky bar, and returns to the inbox. */
function doneButton() {
  const done = h("button", { type: "button", text: "Done" });
  done.addEventListener("click", () => { receipt.hidden = true; document.getElementById("inbox-title").focus(); });
  return done;
}

reviewButton.addEventListener("click", openSummary);
`;
