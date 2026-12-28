// The review page's rules, as plain functions with no DOM, tested under Node: what the user chose
// on each entry becomes the batch their passkey signs, the summary they read before confirming, or
// the terminal commands that record the same. Also the order of the cards, and the frame maths
// that ties the moment on screen to a beat.

import type { BatchItem } from "@shorts-studio/usecases/review-page/batch";
import type { InboxEntry } from "@shorts-studio/usecases/review-page/inbox";
import type { BoardBeat, PostView } from "@shorts-studio/usecases/review-page/view";

export type { BatchItem, BoardBeat, InboxEntry, PostView };

/** A verdict on one attempt, or none yet. */
export type Verdict = "pick" | "reject";

/** What the user chose on one entry, kept under its key while the entry's version changes. */
export interface Choice {
	readonly decision?: "approve" | "fix" | "reject" | undefined;
	readonly text?: string;
	readonly hook?: string;
	readonly prompts?: Readonly<Record<number, string>>;
	readonly note?: string;
	/** Waiting notes the user leaves out of the review. */
	readonly leaveNotes?: ReadonlyArray<string>;
	readonly verdicts?: Readonly<Record<string, Verdict | undefined>>;
	/** The world whose look the user picked for the opening. */
	readonly look?: string | undefined;
}

export type Choices = Readonly<Record<string, Choice>>;

/** An entry's key: what a choice is kept under while the entry's version changes. */
export const entryKey = (entry: InboxEntry): string => {
	if (entry.kind === "attempts") return `attempts ${entry.post} ${entry.beat}`;
	if (entry.kind === "carousel") return `carousel ${entry.post} ${entry.platform}`;
	return `${entry.kind} ${entry.post}`;
};

/** The note as the user typed it, or nothing when they typed only spaces. */
const noteOf = (note: string | undefined) => {
	const trimmed = note?.trim();
	return trimmed ? { note: trimmed } : {};
};

/** The items one entry's choice records, edits before its decision. */
const itemsOf = (entry: InboxEntry, choice: Choice): ReadonlyArray<BatchItem> => {
	const base = { post: entry.post, version: entry.version };
	switch (entry.kind) {
		case "script": {
			const items: Array<BatchItem> = [];
			if (choice.text !== undefined && choice.text !== entry.text)
				items.push({ kind: "edit-script", ...base, text: choice.text });
			if (choice.hook !== undefined && choice.hook !== (entry.hook ?? ""))
				items.push({ kind: "edit-hook", ...base, hook: choice.hook });
			for (const beat of entry.beats) {
				const prompt = choice.prompts?.[beat.beat];
				if (prompt !== undefined && prompt !== (beat.prompt ?? "") && prompt.trim())
					items.push({ kind: "edit-prompt", ...base, beat: beat.beat, prompt });
			}
			if (choice.decision === "approve") items.push({ kind: "approve-script", ...base });
			return items;
		}
		case "draft": {
			if (choice.decision === undefined) return [];
			const left = choice.leaveNotes ?? [];
			return [
				{
					kind: "review-draft",
					...base,
					decision: choice.decision,
					...noteOf(choice.note),
					notes: entry.notes.filter((n) => !left.includes(n.id)).map((n) => n.id),
				},
			];
		}
		case "carousel": {
			if (choice.decision === undefined) return [];
			return [
				{
					kind: "review-carousel",
					...base,
					platform: entry.platform,
					decision: choice.decision,
					...noteOf(choice.note),
					notes: entry.notes.map((n) => n.id),
				},
			];
		}
		case "look":
			return choice.look === undefined ? [] : [{ kind: "look-pick", ...base, world: choice.look }];
		case "attempts":
			return entry.candidates.flatMap((attempt): ReadonlyArray<BatchItem> => {
				const verdict = choice.verdicts?.[attempt.id];
				return verdict === undefined
					? []
					: [{ kind: "judge-attempt", ...base, attempt: attempt.id, verdict }];
			});
	}
};

/** The batch the page signs: one item per choice, each with the version it was made on. */
export const batchOf = (
	entries: ReadonlyArray<InboxEntry>,
	choices: Choices,
): { readonly items: ReadonlyArray<BatchItem>; readonly problems: ReadonlyArray<string> } => {
	const items: Array<BatchItem> = [];
	const problems: Array<string> = [];
	for (const entry of entries) {
		const choice = choices[entryKey(entry)];
		if (choice === undefined) continue;
		if (entry.kind === "attempts") {
			const picks = entry.candidates.filter((a) => choice.verdicts?.[a.id] === "pick").length;
			if (picks > 1)
				problems.push(
					`${entry.post}: beat ${entry.beat} can show one picked attempt, not ${picks}`,
				);
		}
		items.push(...itemsOf(entry, choice));
	}
	return { items, problems };
};

/**
 * Whether the user decided on `entry`: approved the script, reviewed the draft or slides, or
 * judged an attempt. An edit alone decides nothing, so it doesn't count towards progress.
 */
export const isDecided = (entry: InboxEntry, choice: Choice | undefined): boolean =>
	entry.kind === "attempts"
		? entry.candidates.some((attempt) => choice?.verdicts?.[attempt.id] !== undefined)
		: entry.kind === "look"
			? choice?.look !== undefined
			: choice?.decision !== undefined;

/** "1 note", "2 notes". */
const counted = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`;

/** One line per item, as the summary before the passkey reads it. */
export const summaryLine = (item: BatchItem): string => {
	switch (item.kind) {
		case "approve-script":
			return `${item.post}: approve the script, its prompts and pictures`;
		case "edit-script":
			return `${item.post}: save your edit of the script`;
		case "edit-hook":
			return `${item.post}: ${item.hook ? `set the hook to "${item.hook}"` : "remove the hook"}`;
		case "edit-prompt":
			return `${item.post}: beat ${item.beat}'s prompt becomes "${item.prompt}"`;
		case "review-draft":
			return `${item.post}: ${item.decision} the draft${item.note ? ` ("${item.note}")` : ""}${item.notes.length ? `, taking in ${counted(item.notes.length, "note")}` : ""}`;
		case "review-carousel":
			return `${item.post}: ${item.decision} the ${item.platform} carousel`;
		case "judge-attempt":
			return `${item.post}: ${item.verdict} attempt ${item.attempt}`;
		case "look-pick":
			return `${item.post}: pick the look of ${item.world} for the opening`;
		case "edit-caption":
			return `${item.post}: ${item.drop ? `drop caption word ${item.word}` : `caption word ${item.word} reads "${item.text ?? ""}"`}`;
	}
};

/** A value as a shell argument, in double quotes. */
const quoted = (text: string) => `"${text.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`;

/** The terminal command that records the same as `item`, for a browser that can't sign. */
export const commandOf = (item: BatchItem): string => {
	const post = ` --post ${item.post}`;
	const note = "note" in item && item.note ? ` --note ${quoted(item.note)}` : "";
	switch (item.kind) {
		case "approve-script":
			return `shorts-studio script approve${post}`;
		case "edit-script":
			return `shorts-studio script set${post} --file <the script, edited>`;
		case "edit-hook":
			return `shorts-studio script set${post} --file script.md --hook ${quoted(item.hook)}`;
		case "edit-prompt":
			return `shorts-studio beat set${post} --beat ${item.beat} --prompt ${quoted(item.prompt)}`;
		case "review-draft":
			return `shorts-studio post review${post} --decision ${item.decision}${note}`;
		case "review-carousel":
			return `shorts-studio carousel review${post} --platform ${item.platform} --render ${item.version} --decision ${item.decision}${note}`;
		case "judge-attempt":
			return `shorts-studio attempt ${item.verdict}${post} --attempt ${item.attempt}`;
		case "look-pick":
			return `shorts-studio world pick${post} --name ${item.world}`;
		case "edit-caption":
			return `shorts-studio caption fix${post} --word ${item.word}${item.drop ? " --drop" : ` --text ${quoted(item.text ?? "")}`}`;
	}
};

/** Where the choices not yet signed are kept, so a reload of the page keeps them: per page address. */
export const choicesKey = (path: string) => `shorts-studio review choices ${path}`;

/** Choices as `sessionStorage` kept them; none when there are none, or they can't be read. */
export const storedChoices = (text: string | null): Choices => {
	if (text === null) return {};
	try {
		const parsed: unknown = JSON.parse(text);
		return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)
			? (parsed as Choices)
			: {};
	} catch {
		return {};
	}
};

/** The choices still worth keeping once the posts changed: those on entries still waiting. */
export const keptChoices = (choices: Choices, entries: ReadonlyArray<InboxEntry>): Choices => {
	const keys = new Set(entries.map(entryKey));
	return Object.fromEntries(Object.entries(choices).filter(([key]) => keys.has(key)));
};

/** What waits first decides a card's place: the day's order, script to slides. */
const RANK: Readonly<Record<InboxEntry["kind"], number>> = {
	look: 0,
	script: 0,
	attempts: 1,
	draft: 2,
	carousel: 3,
};

/** A post as one card, and whether it folds to its title for having nothing waiting. */
export interface Card {
	readonly post: PostView;
	readonly folded: boolean;
}

/**
 * The cards in the order of what the user must do, posts with nothing waiting last and folded.
 * Posts of the same rank keep the page's order.
 */
export const cardsOf = (posts: ReadonlyArray<PostView>): ReadonlyArray<Card> => {
	const rankOf = (post: PostView) =>
		Math.min(Object.keys(RANK).length, ...post.entries.map((entry) => RANK[entry.kind]));
	return posts
		.map((post, at) => ({ post, at, rank: rankOf(post) }))
		.sort((a, b) => a.rank - b.rank || a.at - b.at)
		.map(({ post }) => ({ post, folded: post.entries.length === 0 }));
};

/** The drafts' frame rate (FRAME.fps in manifest/numbers.ts). */
export const FPS = 30;

/** The frame shown at `seconds`, as the server's noteFrame counts it. */
export const frameOf = (seconds: number, durationSec: number): number =>
	Math.min(
		// The epsilon keeps a frame's own start time on that frame: 4.1 s × 30 is 122.999… in floats.
		Math.max(0, Math.floor(seconds * FPS + 1e-6)),
		Math.max(1, Math.round(durationSec * FPS)) - 1,
	);

/** A frame as m:ss.s, as the terminal shows notes. */
export const clock = (frame: number): string => {
	const seconds = frame / FPS;
	const minutes = Math.floor(seconds / 60);
	return `${minutes}:${(seconds - minutes * 60).toFixed(1).padStart(4, "0")}`;
};

/** The board's beat on `frame`, or undefined when the draft didn't record where its beats are. */
export const beatAt = (board: ReadonlyArray<BoardBeat>, frame: number): BoardBeat | undefined =>
	board.find((b) => b.frames !== undefined && b.frames.first <= frame && frame <= b.frames.last);

/**
 * The moment a note on the beat at `frames` is saved at: where the draft is paused, when that's
 * inside the beat, else the beat's first frame. The server turns it into the frame and beat the
 * note records.
 */
export const noteMoment = (
	frames: NonNullable<BoardBeat["frames"]>,
	pausedFrame: number | undefined,
): number => {
	const { first, last } = frames;
	const inside = pausedFrame !== undefined && first <= pausedFrame && pausedFrame <= last;
	return (inside ? pausedFrame : first) / FPS;
};

/** Where the page can sign, and what it says when it can't. */
export interface Signing {
	readonly atLocalhost: boolean;
	readonly canDecide: boolean;
	readonly pageDecisions: boolean;
	readonly passkeys: ReadonlyArray<string>;
	readonly browserHasPasskeys: boolean;
}

/** Why the page can't sign here, or undefined when it can. */
export const fallbackReason = (
	signing: Signing,
	address: { readonly port: string; readonly path: string },
): string | undefined => {
	if (!signing.atLocalhost)
		return `Passkeys work at localhost: open http://localhost:${address.port}${address.path} to confirm here.`;
	if (!signing.pageDecisions)
		return "Decisions on this page are switched off (review.pageDecisions).";
	if (signing.passkeys.length === 0)
		return "No passkey is enrolled yet: run shorts-studio review passkey add in your own terminal, once.";
	if (!signing.browserHasPasskeys) return "This browser can't use passkeys.";
	return signing.canDecide ? undefined : "This page can't record decisions here.";
};

/** Bytes from base64url, as WebAuthn takes them. */
export const bytesOf = (text: string): Uint8Array<ArrayBuffer> => {
	const base64 = text.replaceAll("-", "+").replaceAll("_", "/");
	const padded = base64 + "===".slice((base64.length + 3) % 4);
	return Uint8Array.from(atob(padded), (c) => c.charCodeAt(0));
};

/** Base64url from bytes, as the server reads what WebAuthn gives. */
export const textOf = (buffer: ArrayBuffer | Uint8Array): string => {
	let binary = "";
	for (const byte of new Uint8Array(buffer)) binary += String.fromCharCode(byte);
	return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/u, "");
};
