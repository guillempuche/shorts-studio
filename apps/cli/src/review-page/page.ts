// The review page the browser loads: plain HTML, CSS and JavaScript, with no build step and no
// library, kept as text here so the release binary carries it. Every address in it is relative,
// so it works under the token's path. It opens on the inbox (inbox-view.ts); notes are saved as
// they're typed, and decisions only once the user confirms them with a passkey.

import { INBOX_MODEL_JS } from "./inbox-model.ts";
import { INBOX_VIEW_JS } from "./inbox-view.ts";

export const PAGE_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Review · shorts-studio</title>
<link rel="stylesheet" href="page.css">
<script src="page.js" defer></script>
</head>
<body>
<header>
  <h1>Review</h1>
  <p id="connection" role="status" aria-live="polite"></p>
</header>
<main>
<section id="inbox" aria-labelledby="inbox-title">
  <h2 id="inbox-title" tabindex="-1">Waiting for you</h2>
  <p id="can-decide" class="banner"></p>
  <ul id="inbox-list" class="inbox"><li class="muted">Loading…</li></ul>
  <div class="decide">
    <p id="decide-status" role="status" aria-live="polite"></p>
    <button type="button" id="review-choices" class="primary" disabled>Review your choices</button>
    <section id="summary" class="summary" tabindex="-1" aria-labelledby="summary-title" hidden></section>
    <section id="receipt" class="summary" tabindex="-1" aria-labelledby="receipt-title" hidden></section>
  </div>
</section>
<p class="muted"><label><input type="checkbox" id="note-key" checked> Pause a draft, then press <kbd>N</kbd> to note the moment on screen</label></p>
<div id="posts" aria-busy="true"><p>Loading…</p></div>
</main>
</body>
</html>
`;

export const PAGE_CSS = `:root { color-scheme: light dark; --gap: 16px; --muted: #666; --line: #ccc; --warn: #a40; }
@media (prefers-color-scheme: dark) { :root { --muted: #aaa; --line: #444; --warn: #f96; } }
* { box-sizing: border-box; }
body { font: 16px/1.45 system-ui, sans-serif; margin: 0 auto; max-width: 1200px; padding: var(--gap); }
header h1 { margin: 0; }
.hint, .muted { color: var(--muted); }
.post { border-top: 1px solid var(--line); padding: var(--gap) 0; }
.post h2 { margin: 0 0 8px; }
.columns { display: grid; gap: var(--gap); grid-template-columns: minmax(0, 360px) minmax(0, 1fr); }
@media (max-width: 760px) { .columns { grid-template-columns: 1fr; } }
.beat { font-weight: 600; min-height: 3em; margin: 0 0 6px; }
video { width: 100%; aspect-ratio: 9 / 16; background: #000; border-radius: 6px; }
textarea { width: 100%; min-height: 4em; font: inherit; }
button { font: inherit; padding: 4px 12px; }
.strip img, .slides img, .covers img { max-width: 100%; border-radius: 4px; }
.slides ol { display: grid; gap: 8px; grid-template-columns: repeat(auto-fill, minmax(120px, 1fr)); list-style: none; padding: 0; }
.covers { display: flex; gap: 8px; flex-wrap: wrap; }
.covers figure { margin: 0; width: 120px; }
code { display: block; overflow-x: auto; padding: 6px; border: 1px solid var(--line); border-radius: 4px; }
.problems li, .problem { color: var(--warn); }
.banner { border-left: 4px solid var(--line); padding: 4px 12px; }
details summary { cursor: pointer; margin: 8px 0; }
.attempt .about { font-size: 0.9em; }
.inbox { list-style: none; padding: 0; display: grid; gap: var(--gap); }
.entry { border: 1px solid var(--line); border-radius: 6px; padding: var(--gap); }
.entry h3 { margin-top: 0; }
.entry label { display: block; margin-top: 8px; }
.entry input[type="text"] { width: 100%; font: inherit; }
fieldset { border: 1px solid var(--line); border-radius: 6px; margin: 8px 0; }
fieldset label { display: inline-block; margin-right: 16px; }
.beats { padding-left: 1.2em; }
.pictures, .attempts { display: flex; flex-wrap: wrap; gap: 8px; }
.pictures figure, .current { margin: 0; }
.pictures img { width: 96px; border-radius: 4px; }
.attempt img, .current img { width: 180px; display: block; border-radius: 4px; }
.decide { position: sticky; bottom: 0; background: Canvas; border-top: 1px solid var(--line); padding: 8px 0; max-height: 50vh; overflow-y: auto; }
/* Room below the focus, so the sticky bar never hides what has it (WCAG 2.4.11). */
html { scroll-padding-bottom: 5em; }
/* While the summary or receipt is open it is read whole, in the page's flow, not in a clipped bar. */
.decide:has(.summary:not([hidden])) { position: static; max-height: none; overflow: visible; }
.summary { border: 2px solid var(--line); border-radius: 6px; padding: var(--gap); margin-top: 8px; }
button.primary { font-weight: 600; }
button:disabled { opacity: 0.6; }
:focus-visible { outline: 3px solid Highlight; outline-offset: 2px; }
@media (prefers-reduced-motion: reduce) { *, *::before, *::after { animation: none !important; transition: none !important; scroll-behavior: auto !important; } }
`;

export const PAGE_JS = `"use strict";
${INBOX_MODEL_JS}
// The drafts' frame rate (FRAME.fps). frameOf and clock match noteFrame and clockOf in
// review-notes.ts, so the moment shown is the one the saved note gets.
const FPS = 30;
const views = new Map();

/** Sets text only when it changes, so a live region isn't read out again for the same words. */
function setText(el, text) {
  if (el.textContent !== text) el.textContent = text;
}

/** An element with attributes and children; text is always set as text, never as markup. */
function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs || {})) {
    if (key === "text") el.textContent = value;
    else if (key.startsWith("on")) el.addEventListener(key.slice(2), value);
    else el.setAttribute(key, value);
  }
  for (const child of children.flat(Infinity)) if (child) el.append(child);
  return el;
}

const frameOf = (seconds, duration) =>
  Math.min(Math.max(0, Math.floor(seconds * FPS + 1e-6)), Math.max(1, Math.round(duration * FPS)) - 1);

function clock(frame) {
  const seconds = frame / FPS;
  const minutes = Math.floor(seconds / 60);
  return minutes + ":" + (seconds - minutes * 60).toFixed(1).padStart(4, "0");
}

function beatAt(beats, frame) {
  if (!beats) return undefined;
  return beats.find((b) => b.firstFrame <= frame && frame <= b.lastFrame) || beats[beats.length - 1];
}

/** The JSON an answer holds, or undefined: a refusal by the page's guard comes with no body. */
async function jsonOf(response) {
  try { return await response.json(); } catch { return undefined; }
}

async function send(path, body) {
  const response = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const json = await jsonOf(response);
  if (!response.ok) throw new Error((json && json.message) || "Not saved (" + response.status + ").");
  return json;
}

/** Where a post stands, in the user's words: the agent's next step is the agent's. */
const STAGE_WORDS = {
  idea: "An idea: no script yet.",
  "script-ready": "The script waits for your approval.",
  "script-approved": "Script approved: the pictures come next.",
  assets: "Pictures and sound are being made.",
  draft: "The draft waits for your review.",
  "needs-fix": "You asked for fixes: the agent is on them.",
  rejected: "You rejected the draft.",
  approved: "You approved the draft.",
  final: "The finished video is in.",
  posted: "Posted.",
  archived: "Archived.",
};

/** One post's part of the page, built once and updated as the post changes. */
function postView(slug) {
  const status = h("p", { role: "status", "aria-live": "polite" });
  const beat = h("p", { class: "beat", "aria-live": "polite" });
  const video = h("video", { controls: "", preload: "metadata", playsinline: "", "aria-label": "Draft of " + slug });
  const noteText = h("textarea", { id: "note-" + slug, "aria-describedby": "where-" + slug });
  const where = h("p", { id: "where-" + slug, class: "muted" });
  const save = h("button", { type: "button", text: "Note here" });
  const notes = h("ul", {});
  const decide = h("div", {});
  const checks = h("div", {});
  const strip = h("div", { class: "strip" });
  const slides = h("div", { class: "slides" });
  const slideHeads = new Map();
  const covers = h("div", { class: "covers" });
  const next = h("p", { class: "muted" });
  const title = h("h2", {});
  const section = h("section", { class: "post", "aria-labelledby": "title-" + slug },
    title, next,
    h("div", { class: "columns" },
      h("div", {}, beat, video,
        h("label", { for: "note-" + slug, text: "Note at this moment" }), noteText, where, save, status),
      h("div", {},
        h("h3", { text: "Notes waiting for your review" }), notes,
        h("details", {}, h("summary", { text: "Prefer the terminal?" }), decide),
        h("h3", { text: "Checks" }), checks,
        h("h3", { text: "Beats" }), strip,
        slides, covers)));
  title.id = "title-" + slug;

  const view = { slug, section, post: undefined, mediaTime: 0 };

  // The time of the frame on screen, which a paused video's currentTime may not match exactly.
  const track = (_now, meta) => { view.mediaTime = meta.mediaTime; video.requestVideoFrameCallback(track); };
  if ("requestVideoFrameCallback" in video) video.requestVideoFrameCallback(track);
  // A seek while paused may present no new frame (a hidden pane composites none), leaving
  // mediaTime behind; it counts only while it's within a frame of where the video stands.
  const shownTime = () =>
    video.paused && Math.abs(view.mediaTime - video.currentTime) < 1 / FPS ? view.mediaTime : video.currentTime;

  function showMoment() {
    const draft = view.post && view.post.draft;
    if (!draft) { setText(beat, ""); setText(where, ""); return; }
    const frame = frameOf(shownTime(), draft.durationSec);
    const b = beatAt(draft.beats, frame);
    setText(beat, b ? "Beat " + b.beat + ": " + b.text : "Beat unknown: render the draft again to see beats");
    setText(where, "At " + clock(frame) + (b ? ", beat " + b.beat : ""));
  }
  video.addEventListener("timeupdate", showMoment);
  video.addEventListener("seeked", showMoment);
  video.addEventListener("pause", showMoment);
  noteText.addEventListener("input", showMoment);

  async function saveNote() {
    const draft = view.post && view.post.draft;
    const text = noteText.value.trim();
    if (!draft || !text) return;
    video.pause();
    try {
      const note = await send("api/posts/" + slug + "/notes", { seconds: shownTime(), text, draftHash: draft.hash });
      noteText.value = "";
      status.textContent = "Saved at " + clock(note.frame) + (note.beat === undefined ? "" : ", beat " + note.beat) + ".";
      await refresh(slug, ["post"]);
    } catch (error) {
      // The text stays, so a note refused because the draft changed can be saved on the new one.
      status.textContent = error.message;
    }
  }
  save.addEventListener("click", saveNote);
  noteText.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.shiftKey && !event.isComposing) { event.preventDefault(); saveNote(); }
    if (event.key === "Escape") noteText.blur();
  });
  view.noteHere = () => { video.pause(); noteText.focus(); showMoment(); };

  // Where to put a draft once it loads: the moment the last one showed, kept until one loads.
  let resume;

  /** Loads a new draft at the moment the old one showed, paused if it was. */
  function loadDraft(draft) {
    if (!resume) resume = { at: video.currentTime, paused: video.paused };
    video.src = "files/" + slug + "/draft?h=" + encodeURIComponent(draft.hash);
  }
  video.addEventListener("loadedmetadata", () => {
    if (!resume) return;
    video.currentTime = Math.min(resume.at, Math.max(0, video.duration - 1 / FPS));
    if (!resume.paused) video.play().catch(() => {});
    resume = undefined;
  });
  // The draft was being replaced as it loaded: ask which one the post names, then load that.
  video.addEventListener("error", () => setTimeout(async () => {
    await refresh(slug, ["post", "draft"]);
    if (video.error && view.post && view.post.draft) loadDraft(view.post.draft);
  }, 1000));

  view.update = (post, parts) => {
    const before = view.post;
    view.post = post;
    title.textContent = post.title ? post.title + " (" + post.slug + ")" : post.slug;
    next.textContent = STAGE_WORDS[post.stage] || post.stage;
    if (post.draft && (!before || !before.draft || before.draft.hash !== post.draft.hash)) loadDraft(post.draft);
    if (!post.draft) { video.removeAttribute("src"); video.load(); }
    noteText.disabled = save.disabled = !post.draft || post.archived;
    notes.replaceChildren(...post.notes.draft.map((n) =>
      h("li", { text: clock(n.frame) + (n.beat === undefined ? "" : " beat " + n.beat) + (n.draftHash === (post.draft && post.draft.hash) ? "" : " (an earlier draft)") + ": " + n.text })),
      ...post.notes.slides.map((n) => h("li", { text: n.platform + " slide " + n.slide + ": " + n.text })));
    if (notes.children.length === 0) notes.append(h("li", { class: "muted", text: "None yet." }));
    decide.replaceChildren(...(post.decide.length === 0
      ? [h("p", { class: "muted", text: "Nothing to decide." })]
      : post.decide.map((command) => h("code", { text: command }))));
    // A new query on every update, so images redrawn under the same name are fetched again.
    const stamp = "?v=" + Date.now();
    if (!parts || parts.includes("sheets")) strip.replaceChildren(...(post.sheets === 0
      ? [h("p", { class: "muted", text: "No strip yet: the agent draws it with draft preview --sheet." })]
      : Array.from({ length: post.sheets }, (_, i) =>
          h("img", { src: "files/" + slug + "/sheets/" + (i + 1) + stamp, alt: "Beats, sheet " + (i + 1) }))));
    // Slides are drawn again only when they change, so a note being typed under one stays.
    if (!parts || parts.includes("slides")) {
      slideHeads.clear();
      slides.replaceChildren(...post.slides.map((p) => {
        const head = h("h3", {});
        slideHeads.set(p.platform, head);
        return h("section", {}, head, h("ol", {}, p.titles.map((t, i) => slideItem(post, p, t, i + 1, stamp))));
      }));
    }
    for (const p of post.slides) {
      const head = slideHeads.get(p.platform);
      if (head) head.textContent = p.platform + " slides (" + p.status + ")";
    }
    if (!parts || parts.includes("covers")) covers.replaceChildren(...post.covers.map((platform) =>
      h("figure", {}, h("img", { src: "files/" + slug + "/covers/" + platform + stamp, alt: platform + " cover" }),
        h("figcaption", { text: platform }))));
    if (!parts || parts.includes("draft")) loadChecks();
    showMoment();
  };

  function slideItem(post, p, title, n, stamp) {
    const input = h("input", { type: "text", "aria-label": "Note on " + p.platform + " slide " + n });
    const button = h("button", { type: "button", text: "Note" });
    button.addEventListener("click", async () => {
      const text = input.value.trim();
      if (!text) return;
      try {
        await send("api/posts/" + post.slug + "/slide-notes", { platform: p.platform, slide: n, render: p.render, text });
        input.value = "";
        status.textContent = "Saved on " + p.platform + " slide " + n + ".";
        await refresh(post.slug, ["post"]);
      } catch (error) { status.textContent = error.message; }
    });
    return h("li", {}, h("img", { src: "files/" + post.slug + "/slides/" + p.platform + "/" + n + stamp, alt: "Slide " + n + ": " + title }), input, button);
  }

  // Each call's number, so an older check that finishes last doesn't replace a newer one.
  let checking = 0;
  async function loadChecks() {
    if (!view.post || !view.post.draft) { checks.replaceChildren(h("p", { class: "muted", text: "No draft yet." })); return; }
    const mine = ++checking;
    checks.replaceChildren(h("p", { class: "muted", text: "Checking…" }));
    let found;
    try { found = await jsonOf(await fetch("api/posts/" + slug + "/checks")); } catch { found = undefined; }
    if (mine !== checking) return;
    if (!found || !found.problems) { checks.replaceChildren(h("p", { class: "muted", text: "The checks couldn't run; they run again with the next draft." })); return; }
    checks.replaceChildren(
      found.problems && found.problems.length > 0
        ? h("ul", { class: "problems" }, found.problems.map((p) => h("li", { text: p.where + ": " + p.what })))
        : h("p", { text: "No problems found." }),
      ...(found.skipped || []).map((why) => h("p", { class: "muted", text: "Not checked: " + why })));
  }

  return view;
}

async function refresh(onlySlug, parts) {
  const main = document.getElementById("posts");
  let answer;
  try { answer = await jsonOf(await fetch("api/posts")); } catch { answer = undefined; }
  main.setAttribute("aria-busy", "false");
  if (!answer || !answer.posts) {
    document.getElementById("connection").textContent = (answer && answer.message) || "The posts couldn't be read; trying again with the next change.";
    return;
  }
  const posts = answer.posts;
  if (posts.length === 0 && views.size === 0) main.replaceChildren(h("p", { text: "No posts match yet. This page shows them as they come." }));
  for (const post of posts) {
    if (onlySlug && post.slug !== onlySlug) continue;
    let view = views.get(post.slug);
    if (!view) {
      if (views.size === 0) main.replaceChildren();
      view = postView(post.slug);
      views.set(post.slug, view);
      main.append(view.section);
    }
    if (post.error) view.section.querySelector("h2").textContent = post.slug + ": " + post.error.message;
    else view.update(post, parts);
  }
}

function listen() {
  const connection = document.getElementById("connection");
  const events = new EventSource("api/events");
  // Changes made while the stream was closed are never sent, so each (re)connection reloads all.
  events.onopen = () => { connection.textContent = ""; refresh(); loadInbox(); };
  events.onerror = () => { connection.textContent = "Reconnecting… (is review serve still running?)"; };
  events.onmessage = async (event) => {
    loadInbox();
    for (const change of JSON.parse(event.data)) {
      if (change.parts.includes("gone")) {
        const view = views.get(change.slug);
        if (view) { view.section.remove(); views.delete(change.slug); }
      } else {
        await refresh(change.slug, change.parts);
      }
    }
  };
}

document.addEventListener("keydown", (event) => {
  const target = event.target;
  const typing = target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement || (target instanceof HTMLElement && target.isContentEditable);
  // The shortcut can be turned off, for screen readers and speech input that send single letters.
  if (!document.getElementById("note-key").checked) return;
  if (typing || event.key.toLowerCase() !== "n" || event.metaKey || event.ctrlKey || event.altKey) return;
  // The post that holds the focus, such as the video clicked last, else the first.
  const focused = [...views.values()].find((v) => v.section.contains(document.activeElement)) || views.values().next().value;
  if (focused) { event.preventDefault(); focused.noteHere(); }
});

${INBOX_VIEW_JS}
listen();
`;
