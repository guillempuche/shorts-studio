// The review page's choices, as plain functions with no DOM: what the user chose on each inbox
// entry becomes a batch, a summary to read before confirming, or the terminal commands that record
// the same. The page runs this text as part of its script; the tests run it under Node.

export const INBOX_MODEL_JS = `
/** An entry's key: what a choice is kept under while the entry's version changes. */
function entryKey(entry) {
  if (entry.kind === "attempts") return "attempts " + entry.post + " " + entry.beat;
  if (entry.kind === "carousel") return "carousel " + entry.post + " " + entry.platform;
  return entry.kind + " " + entry.post;
}

/** "3: too dark" lines as notes per number; a line that isn't one is reported, not dropped. */
function numberedNotes(text) {
  const notes = [];
  const bad = [];
  for (const line of String(text || "").split("\\n")) {
    if (!line.trim()) continue;
    const at = line.indexOf(":");
    const number = Number(line.slice(0, at).trim());
    const note = line.slice(at + 1).trim();
    if (at < 1 || !Number.isInteger(number) || number < 0 || !note || note.includes(";")) bad.push(line.trim());
    else notes.push({ number, note });
  }
  return { notes, bad };
}

/** The batch the page signs: one item per choice, each with the version it was made on. */
function batchOf(entries, choices) {
  const items = [];
  const problems = [];
  for (const entry of entries) {
    const choice = choices[entryKey(entry)];
    if (!choice) continue;
    const base = { post: entry.post, version: entry.version };
    if (entry.kind === "script") {
      if (choice.text !== undefined && choice.text !== entry.text) items.push({ kind: "edit-script", ...base, text: choice.text });
      if (choice.hook !== undefined && choice.hook !== (entry.hook || "")) items.push({ kind: "edit-hook", ...base, hook: choice.hook });
      for (const beat of entry.beats) {
        const prompt = choice.prompts && choice.prompts[beat.beat];
        if (prompt !== undefined && prompt !== (beat.prompt || "") && prompt.trim()) items.push({ kind: "edit-prompt", ...base, beat: beat.beat, prompt });
      }
      if (choice.decision === "approve") items.push({ kind: "approve-script", ...base });
    }
    if (entry.kind === "draft" && choice.decision) {
      const beatNotes = numberedNotes(choice.beatNotes);
      for (const line of beatNotes.bad) problems.push(entry.post + ": \\"" + line + "\\" isn't a beat note like 3: too dark");
      items.push({
        kind: "review-draft", ...base, decision: choice.decision,
        ...(choice.note && choice.note.trim() ? { note: choice.note.trim() } : {}),
        ...(beatNotes.notes.length ? { beatNotes: beatNotes.notes.map((n) => ({ beat: n.number, note: n.note })) } : {}),
        notes: entry.notes.filter((n) => !(choice.leaveNotes || []).includes(n.id)).map((n) => n.id),
      });
    }
    if (entry.kind === "carousel" && choice.decision) {
      const slideNotes = numberedNotes(choice.slideNotes);
      for (const line of slideNotes.bad) problems.push(entry.post + ": \\"" + line + "\\" isn't a slide note like 3: too long");
      items.push({
        kind: "review-carousel", ...base, platform: entry.platform, decision: choice.decision,
        ...(choice.note && choice.note.trim() ? { note: choice.note.trim() } : {}),
        ...(slideNotes.notes.length ? { slideNotes: slideNotes.notes.map((n) => ({ slide: n.number, note: n.note })) } : {}),
        notes: entry.notes.map((n) => n.id),
      });
    }
    if (entry.kind === "attempts") {
      const verdicts = choice.verdicts || {};
      const picks = entry.candidates.filter((a) => verdicts[a.id] === "pick");
      if (picks.length > 1) problems.push(entry.post + ": beat " + entry.beat + " can show one picked attempt, not " + picks.length);
      for (const attempt of entry.candidates) {
        const verdict = verdicts[attempt.id];
        if (verdict === "pick" || verdict === "reject") items.push({ kind: "judge-attempt", ...base, attempt: attempt.id, verdict });
      }
    }
  }
  return { items, problems };
}

/** One line per item, as the summary above the confirm button reads it. */
/** "1 beat note", "2 beat notes". */
function counted(n, noun) {
  return n + " " + noun + (n === 1 ? "" : "s");
}

function summaryLine(item) {
  switch (item.kind) {
    case "approve-script": return item.post + ": approve the script, its prompts and pictures";
    case "edit-script": return item.post + ": save your edit of the script";
    case "edit-hook": return item.post + ": " + (item.hook ? "set the hook to \\"" + item.hook + "\\"" : "remove the hook");
    case "edit-prompt": return item.post + ": beat " + item.beat + "'s prompt becomes \\"" + item.prompt + "\\"";
    case "review-draft": return item.post + ": " + item.decision + " the draft" + (item.note ? " (\\"" + item.note + "\\")" : "") + (item.beatNotes ? ", " + counted(item.beatNotes.length, "beat note") : "") + (item.notes.length ? ", taking in " + counted(item.notes.length, "note") : "");
    case "review-carousel": return item.post + ": " + item.decision + " the " + item.platform + " carousel" + (item.slideNotes ? ", " + counted(item.slideNotes.length, "slide note") : "");
    case "judge-attempt": return item.post + ": " + (item.verdict === "pick" ? "pick" : "reject") + " attempt " + item.attempt;
    default: return item.post + ": " + item.kind;
  }
}

/** A value as a shell argument, in double quotes. */
function quoted(text) {
  return "\\"" + String(text).split("\\\\").join("\\\\\\\\").split("\\"").join("\\\\\\"") + "\\"";
}

/** The terminal command that records the same as \`item\`, for a browser that can't sign. */
function commandOf(item) {
  const post = " --post " + item.post;
  switch (item.kind) {
    case "approve-script": return "shorts-studio script approve" + post;
    case "edit-script": return "shorts-studio script set" + post + " --file <the script, edited>";
    case "edit-hook": return "shorts-studio script set" + post + " --file script.md --hook " + quoted(item.hook);
    case "edit-prompt": return "shorts-studio beat set" + post + " --beat " + item.beat + " --prompt " + quoted(item.prompt);
    case "review-draft": return "shorts-studio post review" + post + " --decision " + item.decision + (item.note ? " --note " + quoted(item.note) : "") + (item.beatNotes ? " --beat-notes " + quoted(item.beatNotes.map((n) => n.beat + ":" + n.note).join(";")) : "");
    case "review-carousel": return "shorts-studio carousel review" + post + " --platform " + item.platform + " --render " + item.version + " --decision " + item.decision + (item.note ? " --note " + quoted(item.note) : "") + (item.slideNotes ? " --slide-notes " + quoted(item.slideNotes.map((n) => n.slide + ":" + n.note).join(";")) : "");
    case "judge-attempt": return "shorts-studio attempt " + (item.verdict === "pick" ? "pick" : "reject") + post + " --attempt " + item.attempt;
    default: return "";
  }
}

/** The choices still worth keeping once the inbox changed: those on entries still there. */
function keptChoices(choices, entries) {
  const keys = new Set(entries.map(entryKey));
  const kept = {};
  for (const key of Object.keys(choices)) if (keys.has(key)) kept[key] = choices[key];
  return kept;
}

/** Bytes from base64url, and back: what WebAuthn takes and gives. */
function bytesOf(text) {
  const base64 = text.split("-").join("+").split("_").join("/");
  const padded = base64 + "===".slice((base64.length + 3) % 4);
  return Uint8Array.from(atob(padded), (c) => c.charCodeAt(0));
}
function textOf(buffer) {
  let binary = "";
  for (const byte of new Uint8Array(buffer)) binary += String.fromCharCode(byte);
  return btoa(binary).split("+").join("-").split("/").join("_").replace(/=+$/, "");
}
`;
