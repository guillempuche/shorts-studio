// What the page asks the server: its posts, their checks, notes saved at once, and a stream of
// changes. Every address is relative, so it works under the token's path.

import type { Asking, PostView } from "./model.ts";

/** A post the server couldn't read: its card says why. */
export interface UnreadPost {
	readonly slug: string;
	readonly error: { readonly message: string };
}

export type PostOnPage = PostView | UnreadPost;

export const isUnread = (post: PostOnPage): post is UnreadPost => "error" in post;

/** `GET api/posts`: each post as one card, and how decisions are confirmed here, or why not. */
export interface PostsAnswer {
	readonly posts: ReadonlyArray<PostOnPage>;
	readonly pageDecisions: boolean;
	readonly passkeys: ReadonlyArray<string>;
	readonly confirmWith?: "passkey" | "computer";
	readonly why?: string;
}

/** `draft check`'s findings on a post's draft. */
export interface Checks {
	readonly problems: ReadonlyArray<{ readonly where: string; readonly what: string }>;
	readonly skipped: ReadonlyArray<string>;
}

/** The JSON an answer holds, or undefined: a refusal by the page's guard comes with no body. */
const jsonOf = async (response: Response): Promise<unknown> => {
	try {
		return await response.json();
	} catch {
		return undefined;
	}
};

const messageOf = (json: unknown): string | undefined =>
	typeof json === "object" && json !== null && "message" in json && typeof json.message === "string"
		? json.message
		: undefined;

/** What to do once the server is gone: the agent serves the page again when asked. */
export const PAGE_CLOSED = "This page has closed. Ask for it again in your chat.";

/** The answer at `path`, or an error with the server's own words. */
export const getJson = async <A>(path: string): Promise<A> => {
	const response = await fetch(path).catch(() => {
		throw new Error(PAGE_CLOSED);
	});
	const json = await jsonOf(response);
	if (!response.ok || json === undefined)
		throw new Error(messageOf(json) ?? `The page couldn't read ${path} (${response.status}).`);
	return json as A;
};

/** The server closed before it answered: what was sent may have been recorded, or not. */
export class NoAnswer extends Error {
	constructor() {
		super("The page closed before it answered.");
	}
}

/**
 * Posts `body` as JSON; the error carries the server's reason, which the page shows as it is, or is
 * `NoAnswer` when the server gave none.
 */
export const send = async <A>(path: string, body: unknown, signal?: AbortSignal): Promise<A> => {
	const response = await fetch(path, {
		...(signal === undefined ? {} : { signal }),
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(body),
	}).catch(() => {
		throw new NoAnswer();
	});
	const json = await jsonOf(response);
	if (!response.ok) {
		const reason = messageOf(json);
		throw reason === undefined ? new NoAnswer() : new Error(reason);
	}
	return json as A;
};

/** A note saved on the draft: the frame and beat the server worked out from the moment. */
export interface SavedNote {
	readonly frame: number;
	readonly beat?: number;
}

/** Saves a note at `seconds` into the draft the page shows (`draftHash`), at once. */
export const saveDraftNote = (slug: string, seconds: number, text: string, draftHash: string) =>
	send<SavedNote>(`api/posts/${slug}/notes`, { seconds, text, draftHash });

/** Saves a note on one platform's slide of the render the page shows, at once. */
export const saveSlideNote = (
	slug: string,
	note: {
		readonly platform: string;
		readonly slide: number;
		readonly render: string;
		readonly text: string;
	},
) => send<unknown>(`api/posts/${slug}/slide-notes`, note);

/** One post, read again when the change stream names it. */
export const getPost = (slug: string) => getJson<PostOnPage>(`api/posts/${slug}`);

/**
 * Listens for changes to the posts. The server sends nothing that changed while the stream was
 * closed, so every (re)connection reads every post; a message names the posts that changed, as
 * its text. Returns the function that stops listening.
 */
export const listen = (on: {
	readonly connected: () => void;
	readonly changed: (data: string) => void;
	/** The prompt the Mac shows its owner, whoever made it ask; undefined once there's none. */
	readonly asking: (asking: Asking | undefined) => void;
	readonly lost: () => void;
}): (() => void) => {
	const events = new EventSource("api/events");
	events.onopen = on.connected;
	events.onmessage = (event) => on.changed(String(event.data));
	events.addEventListener("asking", (event) => {
		on.asking((JSON.parse(String(event.data)) as Asking | null) ?? undefined);
	});
	events.onerror = on.lost;
	return () => events.close();
};
