// The review page's rules, as plain functions with no DOM, tested under Node: what the user chose
// on each entry becomes the batch they confirm, the summary they read before that, or the terminal
// commands that record the same. Also the order of the cards, and the frame maths that ties the
// moment on screen to a beat.

import type { BatchItem } from "@shorts-studio/usecases/review-page/batch";
import type { InboxEntry } from "@shorts-studio/usecases/review-page/inbox";
import type { BoardBeat, PostView } from "@shorts-studio/usecases/review-page/view";

export type { BatchItem, BoardBeat, InboxEntry, PostView };

/** A verdict on one attempt, or none yet. */
export type Verdict = "pick" | "reject";

/** What the user chose on one entry, kept under its key while the entry's version changes. */
export interface Choice {
	/** The entry's version they chose on: on any other, the choice records nothing. */
	readonly version?: string | undefined;
	/** The entry changed after they chose: only the text they typed is left. */
	readonly changed?: boolean | undefined;
	readonly decision?: "approve" | "fix" | "reject" | undefined;
	readonly text?: string | undefined;
	readonly hook?: string | undefined;
	readonly prompts?: Readonly<Record<number, string>> | undefined;
	readonly note?: string | undefined;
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

/** Everything the user may choose on in `post`: what waits, then a script to approve again. */
export const choosableOf = (post: PostView): ReadonlyArray<InboxEntry> =>
	post.again === undefined ? post.entries : [...post.entries, post.again];

/** The items one entry's choice records, edits before its decision. */
const itemsOf = (entry: InboxEntry, choice: Choice): ReadonlyArray<BatchItem> => {
	const base = { post: entry.post, version: entry.version };
	switch (entry.kind) {
		case "script": {
			const items: Array<BatchItem> = [];
			// Shown again after an approval, it can only be approved: edits typed before are never sent.
			if (entry.again !== undefined)
				return choice.decision === "approve" ? [{ kind: "approve-script", ...base }] : [];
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

/** What the user confirms at once: the items, and the keys of the choices they came from. */
export interface PageBatch {
	readonly items: ReadonlyArray<BatchItem>;
	readonly keys: ReadonlyArray<string>;
	readonly problems: ReadonlyArray<string>;
	/** The posts whose script was approved before. */
	readonly approvedBefore: ReadonlyArray<string>;
}

/** The batch the user confirms: one item per choice, each with the version it was made on. */
export const batchOf = (entries: ReadonlyArray<InboxEntry>, choices: Choices): PageBatch => {
	const items: Array<BatchItem> = [];
	const keys: Array<string> = [];
	const problems: Array<string> = [];
	for (const entry of entries) {
		const key = entryKey(entry);
		const choice = choices[key];
		if (choice === undefined || choice.version !== entry.version) continue;
		if (entry.kind === "attempts") {
			const picks = entry.candidates.filter((a) => choice.verdicts?.[a.id] === "pick").length;
			if (picks > 1)
				problems.push(
					`${entry.post}: beat ${entry.beat} can show one picked attempt, not ${picks}`,
				);
		}
		const mine = itemsOf(entry, choice);
		if (mine.length > 0) keys.push(key);
		items.push(...mine);
	}
	const approvedBefore = entries.flatMap((entry) =>
		entry.kind === "script" && entry.again !== undefined ? [entry.post] : [],
	);
	return { items, keys, problems, approvedBefore };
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

/**
 * Whether `items` need no summary first: one choice, which the Mac's prompt says in full. Waiting
 * notes a review takes in aren't in the prompt's words, so those are listed.
 */
export const saysItAll = (items: ReadonlyArray<BatchItem>): boolean => {
	const [item] = items;
	return items.length === 1 && item !== undefined && !("notes" in item && item.notes.length > 0);
};

/** The prompt the Mac shows its owner now, whoever made it ask. */
export interface Asking {
	/** Tells it from another prompt with the same words. */
	readonly id: string;
	readonly words: string;
}

/** The last press of the button that makes the Mac ask, and which prompt is its own. */
export interface Press {
	/** The prompt open when the user pressed: never the press's own. */
	readonly before: string | undefined;
	/** The press's own prompt, once the page heard of it. */
	readonly own?: string;
}

/**
 * `press` once the page hears that `asking` is open while it waits for its answer: the first new
 * prompt is its own, and no later one is.
 */
export const heard = (press: Press | undefined, asking: Asking | undefined): Press | undefined =>
	press === undefined ||
	asking === undefined ||
	press.own !== undefined ||
	press.before === asking.id
		? press
		: { ...press, own: asking.id };

/** The words of a prompt this page didn't start, to warn about. */
export const foreignWords = (
	press: Press | undefined,
	asking: Asking | undefined,
): string | undefined =>
	asking === undefined || asking.id === press?.own ? undefined : asking.words;

/** What the button that makes the Mac ask says. */
export const askWords = (items: ReadonlyArray<BatchItem>): string => {
	const approves = items.every(
		(item) => item.kind === "approve-script" || ("decision" in item && item.decision === "approve"),
	);
	const verb = onlyEdits(items)
		? `Save ${items.length === 1 ? "edit" : "edits"}`
		: approves
			? "Approve"
			: "Confirm";
	return `${verb} with Touch ID or password`;
};

/** Whether `items` only change words. An edit approves nothing: what it changes still waits. */
const onlyEdits = (items: ReadonlyArray<BatchItem>): boolean =>
	items.length > 0 && items.every((item) => item.kind.startsWith("edit-"));

/** What an entry asks of the user, as the card's list of what waits says it. */
export const waitingWords = (entry: InboxEntry): string => {
	switch (entry.kind) {
		case "look":
			return "A look to pick for the opening";
		case "script":
			return entry.again === undefined ? "Script to approve" : "Script to approve again";
		case "attempts":
			return `Beat ${entry.beat}'s images to judge`;
		case "draft":
			return "Draft to review";
		case "carousel":
			return `${entry.platform === "tiktok" ? "TikTok" : "Instagram"} slides to review`;
	}
};

type ApprovedBefore = NonNullable<Extract<InboxEntry, { kind: "script" }>["again"]>;

const listed = (parts: ReadonlyArray<string>): string => new Intl.ListFormat("en").format(parts);

const capitalised = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

const CHANGED_WORDS: Readonly<
	Record<ApprovedBefore["changed"][number]["kind"], (name: string) => string>
> = {
	character: (name) => `${capitalised(name)}'s pictures`,
	world: (name) => `the world ${name}'s pictures`,
	voice: (name) => `the voice ${name}`,
};

/**
 * Why an approved script is shown again: what changed, whether the next step `waits` for the
 * user's approval, and which images approving would have made again.
 */
export const againWords = ({ changed, remakes }: ApprovedBefore, waits: boolean): string => {
	const what = capitalised(listed(changed.map(({ kind, name }) => CHANGED_WORDS[kind](name))));
	const wanted = listed([
		...(changed.some(({ kind }) => kind !== "voice") ? ["new images"] : []),
		...(changed.some(({ kind }) => kind === "voice") ? ["a new voice-over"] : []),
	]);
	const because = `${what} changed since you approved this script`;
	const them = changed.length === 1 && changed[0]?.kind === "voice" ? "it" : "them";
	const beats = `beat${remakes.length === 1 ? "" : "s"} ${listed(remakes.map(String))}`;
	return [
		waits
			? `${because}, so nothing more is made with ${them} until you approve it again.`
			: `${because}. Approve it again only if you want ${wanted} made.`,
		...(remakes.length === 0
			? []
			: [`Approving it again means new images for ${beats}, at a new cost.`]),
	].join(" ");
};

/** How a recorded confirmation ends: what the page says, and whether that stays until dismissed. */
export interface Ending {
	readonly title: string;
	readonly lines: ReadonlyArray<string>;
	readonly stays: boolean;
}

/**
 * What to say once `items` were recorded. It sends the user back to their chat only when nothing
 * waits on what they just worked on, since an edit, a look or one platform's slides can leave the
 * script or the other slides to approve. `posts` are read after the recording; undefined when they
 * couldn't be.
 */
export const endingOf = (
	items: ReadonlyArray<BatchItem>,
	posts: ReadonlyArray<PostView> | undefined,
	nameOf: (slug: string) => string,
): Ending => {
	const touched = new Set(items.map((item) => item.post));
	const picked = new Set(
		items.flatMap((item) =>
			item.kind === "judge-attempt" && item.verdict === "pick" ? [item.attempt] : [],
		),
	);
	// A beat whose image the user just picked is settled, though its other images are still listed.
	const settled = (entry: InboxEntry) =>
		entry.kind === "attempts" && entry.current !== undefined && picked.has(entry.current.id);
	const waiting = (posts ?? []).filter((post) => post.entries.length > 0);
	const still = waiting.flatMap((post) => {
		const left = touched.has(post.slug) ? post.entries.filter((entry) => !settled(entry)) : [];
		return left.length === 0
			? []
			: [`Still to decide on ${nameOf(post.slug)}: ${left.map(waitingWords).join(", ")}.`];
	});
	const others = waiting.filter((post) => !touched.has(post.slug)).length;
	const edited = onlyEdits(items);
	const unfinished = edited || still.length > 0;
	const lines = [
		...still,
		...(others === 0
			? []
			: [
					`${counted(others, unfinished ? "other post" : "post")} ${others === 1 ? "waits" : "wait"} for you here too.`,
				]),
	];
	if (!unfinished && others === 0)
		return { title: "Recorded. Go back to your chat and say it's done.", lines, stays: false };
	return {
		title: edited
			? `Your ${items.length === 1 ? "edit is" : "edits are"} saved, but not approved yet`
			: still.length > 0
				? "Recorded, with more to decide"
				: "Recorded",
		lines: [...lines, "When you've finished here, go back to your chat and say it's done."],
		stays: unfinished,
	};
};

/**
 * One line per item, as the summary before confirming reads it, with the post by its card's name.
 * `again`: its script was approved before.
 */
export const summaryLine = (item: BatchItem, name: string, again = false): string => {
	switch (item.kind) {
		case "approve-script":
			return again
				? `${name}: approve the script again, with its pictures and voices as they are now`
				: `${name}: approve the script, its prompts and pictures`;
		case "edit-script":
			return `${name}: save your edit of the script`;
		case "edit-hook":
			return `${name}: ${item.hook ? `set the hook to "${item.hook}"` : "remove the hook"}`;
		case "edit-prompt":
			return `${name}: beat ${item.beat}'s prompt becomes "${item.prompt}"`;
		case "review-draft":
			return `${name}: ${item.decision} the draft${item.note ? ` ("${item.note}")` : ""}${item.notes.length ? `, taking in ${counted(item.notes.length, "note")}` : ""}`;
		case "review-carousel":
			return `${name}: ${item.decision} the ${item.platform} carousel`;
		case "judge-attempt":
			return `${name}: ${item.verdict} attempt ${item.attempt}`;
		case "look-pick":
			return `${name}: pick the look of ${item.world} for the opening`;
		case "edit-caption":
			return `${name}: ${item.drop ? `drop caption word ${item.word}` : `caption word ${item.word} reads "${item.text ?? ""}"`}`;
	}
};

/** A value as a shell argument, in double quotes. */
const quoted = (text: string) => `"${text.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`;

/** The terminal command that records the same as `item`, where nothing can confirm on the page. */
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

/** Where the choices not yet confirmed are kept, so a reload of the page keeps them: per page address. */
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

/** `choice` without the texts that say what `entry` says: typed and taken back, they are no edit. */
const withoutSameTexts = (entry: InboxEntry, choice: Choice): Choice => {
	if (entry.kind !== "script") return choice;
	const prompts = Object.entries(choice.prompts ?? {}).filter(
		([beat, prompt]) => prompt !== (entry.beats.find((b) => b.beat === Number(beat))?.prompt ?? ""),
	);
	return {
		...choice,
		text: choice.text === entry.text ? undefined : choice.text,
		hook: choice.hook === (entry.hook ?? "") ? undefined : choice.hook,
		prompts: prompts.length === 0 ? undefined : Object.fromEntries(prompts),
	};
};

/** `choice` with `change`, made on `entry` as the page shows it now. */
export const choiceOn = (
	entry: InboxEntry,
	choice: Choice | undefined,
	change: Partial<Choice>,
): Choice => ({
	...withoutSameTexts(entry, { ...choice, ...change }),
	version: entry.version,
	changed: undefined,
});

/** Whether `choice` holds text the user typed over what the entry says. */
export const hasEdits = (choice: Choice): boolean =>
	choice.text !== undefined ||
	choice.hook !== undefined ||
	Object.keys(choice.prompts ?? {}).length > 0;

/** `choice` once its entry changed: the text they typed, and nothing they decided. */
const afterChange = ({ text, hook, prompts, note, leaveNotes }: Choice): Choice => ({
	text,
	hook,
	prompts,
	note,
	...(leaveNotes === undefined ? {} : { leaveNotes }),
	changed: true,
});

/**
 * The choices still worth keeping once the posts changed: those on entries still waiting. One made
 * on another version loses its decision, also after a reload, so nobody confirms what they haven't
 * seen.
 */
export const keptChoices = (choices: Choices, entries: ReadonlyArray<InboxEntry>): Choices =>
	Object.fromEntries(
		entries.flatMap((entry) => {
			const key = entryKey(entry);
			const choice = choices[key];
			if (choice === undefined) return [];
			const upToDate = choice.changed === true || choice.version === entry.version;
			return [[key, upToDate ? choice : afterChange(choice)]];
		}),
	);

/** The choices left once the batch made from those under `keys` was recorded. */
export const withoutRecorded = (choices: Choices, keys: ReadonlyArray<string>): Choices =>
	Object.fromEntries(Object.entries(choices).filter(([key]) => !keys.includes(key)));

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

/** The drafts' frame rate (FRAME.fps in packages/manifest/src/domain/numbers.ts). */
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

/** How the server says decisions are confirmed here, and what this browser can do. */
export interface Confirming {
	readonly pageDecisions: boolean;
	readonly confirmWith?: "passkey" | "computer";
	/** Why the computer can't ask its owner, when there's no passkey either. */
	readonly why?: string;
	readonly atLocalhost: boolean;
	readonly browserHasPasskeys: boolean;
}

/** Why nothing can be confirmed here, or undefined when it can. */
export const fallbackReason = (
	confirming: Confirming,
	address: { readonly port: string; readonly path: string },
): string | undefined => {
	if (!confirming.pageDecisions)
		return "Decisions on this page are switched off (review.pageDecisions).";
	switch (confirming.confirmWith) {
		case "computer":
			return undefined;
		case "passkey":
			if (!confirming.atLocalhost)
				return `Passkeys work at localhost: open http://localhost:${address.port}${address.path} to confirm here.`;
			return confirming.browserHasPasskeys ? undefined : "This browser can't use passkeys.";
		default:
			return `No passkey is enrolled, and ${confirming.why ?? "this page can't ask who you are."} A passkey works too: run shorts-studio review passkey add in your own terminal, once.`;
	}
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
