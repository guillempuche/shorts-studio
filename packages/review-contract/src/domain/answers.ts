// What the server answers the page, by method and address. Both sides read their types here, so an
// answer that lacks a field the page reads doesn't compile. JSON values only, and always an object:
// an empty answer means the server stopped before it could say what it did.

import type { ErrorReport, Problem } from "@shorts-studio/kernel";
import type { DraftNote, SlideWaitingNote } from "@shorts-studio/manifest";
import type { PostView } from "./post-view.ts";
import type { DraftNoteBody, SlideNoteBody, Submission, Unsigned } from "./requests.ts";

/** A post the server couldn't read: its card says why. */
export interface UnreadPost {
	readonly slug: string;
	readonly error: typeof ErrorReport.Type;
}

export type PostOnPage = PostView | UnreadPost;

/** How the page's decisions are confirmed here, or why nothing can confirm them. */
export interface DecidingState {
	readonly pageDecisions: boolean;
	/** The confirmed passkeys: with any, only they confirm. */
	readonly passkeys: ReadonlyArray<string>;
	readonly confirmWith?: "passkey" | "computer";
	/** Why the computer can't ask its owner, when there's no passkey either. */
	readonly why?: string;
}

/** Each post as one card, and how decisions are confirmed here. */
export interface PostsAnswer extends DecidingState {
	readonly posts: ReadonlyArray<PostOnPage>;
}

/** `draft check`'s findings on a post's draft. */
export interface Checks {
	readonly problems: ReadonlyArray<Problem>;
	/** What couldn't be checked, and why. */
	readonly skipped: ReadonlyArray<string>;
}

/** A nonce to confirm one batch with, and how long it lasts. */
export interface Challenge {
	readonly nonce: string;
	readonly expiresInMs: number;
}

/** One item as recorded. */
export interface Recorded {
	readonly post: string;
	readonly what: string;
}

/** What a confirmed batch recorded, one line per decision or edit. */
export interface Receipt {
	readonly recorded: ReadonlyArray<Recorded>;
}

export interface Answers {
	readonly "GET /api/posts": PostsAnswer;
	readonly "GET /api/posts/:slug": PostOnPage;
	readonly "GET /api/posts/:slug/checks": Checks;
	readonly "POST /api/posts/:slug/notes": DraftNote;
	readonly "POST /api/posts/:slug/slide-notes": SlideWaitingNote;
	readonly "POST /api/challenge": Challenge;
	readonly "POST /api/submit": Receipt;
	readonly "POST /api/confirm": Receipt;
}

/** What the page sends with each POST. */
export interface Bodies {
	readonly "POST /api/posts/:slug/notes": DraftNoteBody;
	readonly "POST /api/posts/:slug/slide-notes": SlideNoteBody;
	readonly "POST /api/challenge": Readonly<Record<string, never>>;
	readonly "POST /api/submit": Submission;
	readonly "POST /api/confirm": Unsigned;
}
