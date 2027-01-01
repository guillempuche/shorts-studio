// What the server tells an open page as it happens (`GET /api/events`), by the event's name.

/** What the page reloads: the video only for `draft`; the post's details for every change. */
export type ChangedPart = "post" | "draft" | "slides" | "covers" | "sheets" | "gone";

export interface PostChange {
	readonly slug: string;
	readonly parts: ReadonlyArray<ChangedPart>;
}

/** The prompt the Mac shows its owner now, whoever made it ask. */
export interface Asking {
	/** Tells it from another prompt with the same words. */
	readonly id: string;
	readonly words: string;
}

export interface Events {
	/** The posts that changed since the last one; an event with no name. */
	readonly message: ReadonlyArray<PostChange>;
	/** The Mac's prompt while it's open, null once it isn't. */
	readonly asking: Asking | null;
}
