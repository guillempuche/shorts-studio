// What the page asks the server: its posts, their checks, notes saved at once, and a stream of
// changes. Every address is relative, so it works under the token's path.

import type {
	Answers,
	Bodies,
	DraftNoteBody,
	Events,
	PostOnPage,
	SlideNoteBody,
	UnreadPost,
} from "@shorts-studio/review-contract";

export const isUnread = (post: PostOnPage): post is UnreadPost => "error" in post;

type Reads = Extract<keyof Answers, `GET ${string}`>;

interface Options {
	readonly slug?: string;
	readonly signal?: AbortSignal;
}

/** What goes with a request: the post's slug where the address names one, else nothing needed. */
type OptionsFor<Address extends string> = Address extends `${string}:slug${string}`
	? [options: Options & { readonly slug: string }]
	: [options?: Omit<Options, "slug">];

/** Where the contract's `address` is from here: relative, so it works under the token's path. */
const pathOf = (address: string, slug: string | undefined): string =>
	address.replace(/^\S+ \//u, "").replace(":slug", () => slug ?? "");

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

/** What the server answers at `address`, or an error with its own words. */
export const getJson = async <Address extends Reads>(
	address: Address,
	...[options]: OptionsFor<Address>
): Promise<Answers[Address]> => {
	const { slug }: Options = options ?? {};
	const path = pathOf(address, slug);
	const response = await fetch(path).catch(() => {
		throw new Error(PAGE_CLOSED);
	});
	const json = await jsonOf(response);
	if (!response.ok || json === undefined)
		throw new Error(messageOf(json) ?? `The page couldn't read ${path} (${response.status}).`);
	return json as Answers[Address];
};

/** The server closed before it answered: what was sent may have been recorded, or not. */
export class NoAnswer extends Error {
	constructor() {
		super("The page closed before it answered.");
	}
}

/**
 * Posts `body` as JSON; the error carries the server's reason, which the page shows as it is, or is
 * `NoAnswer` when the server gave none: also when its answer was cut off, since only the whole one
 * says what was recorded.
 */
export const send = async <Address extends keyof Bodies>(
	address: Address,
	body: Bodies[Address],
	...[options]: OptionsFor<Address>
): Promise<Answers[Address]> => {
	const { slug, signal }: Options = options ?? {};
	const response = await fetch(pathOf(address, slug), {
		...(signal === undefined ? {} : { signal }),
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(body),
	}).catch(() => {
		throw new NoAnswer();
	});
	const json = await jsonOf(response);
	if (response.ok && json !== undefined) return json as Answers[Address];
	const reason = messageOf(json);
	throw reason === undefined ? new NoAnswer() : new Error(reason);
};

/** Saves a note at a moment of the draft the page shows, at once. */
export const saveDraftNote = (slug: string, note: DraftNoteBody) =>
	send("POST /api/posts/:slug/notes", note, { slug });

/** Saves a note on one platform's slide of the render the page shows, at once. */
export const saveSlideNote = (slug: string, note: SlideNoteBody) =>
	send("POST /api/posts/:slug/slide-notes", note, { slug });

/** One post, read again when the change stream names it. */
export const getPost = (slug: string) => getJson("GET /api/posts/:slug", { slug });

/**
 * Listens for changes to the posts. The server sends nothing that changed while the stream was
 * closed, so every (re)connection reads every post; a message names the posts that changed, as
 * its text. Returns the function that stops listening.
 */
export const listen = (on: {
	readonly connected: () => void;
	readonly changed: (data: string) => void;
	/** The prompt the Mac shows its owner, whoever made it ask; null once there's none. */
	readonly asking: (asking: Events["asking"]) => void;
	readonly lost: () => void;
}): (() => void) => {
	const events = new EventSource("api/events");
	events.onopen = on.connected;
	events.onmessage = (event) => on.changed(String(event.data));
	events.addEventListener("asking", (event) => {
		on.asking(JSON.parse(String(event.data)) as Events["asking"]);
	});
	events.onerror = on.lost;
	return () => events.close();
};
