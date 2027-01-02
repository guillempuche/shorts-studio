// A post as the review page shows it: what waits on the user, each entry with the version of what
// it shows, then the draft, the board of beats, the slides, the covers and the notes.

import type {
	CarouselPlatform,
	CarouselStatus,
	CopyPlatform,
	DraftBeat,
	DraftNote,
	Focus,
	Mode,
	SlideWaitingNote,
	Stage,
} from "@shorts-studio/manifest";

/** A character or a world whose pictures changed, or a voice that did. */
export interface ApprovalGap {
	readonly kind: "character" | "world" | "voice";
	readonly name: string;
}

/** Why an approved script is shown again, and what approving it leads to. */
export interface ApprovedBefore {
	readonly changed: ReadonlyArray<ApprovalGap>;
	/** The beats whose image fits now and wouldn't, made with the pictures approving takes in. */
	readonly remakes: ReadonlyArray<number>;
}

/** A beat as the script's approval shows it. */
export interface ScriptBeat {
	readonly beat: number;
	readonly prompt?: string;
	readonly world?: string;
	readonly characters: ReadonlyArray<string>;
}

/** Reference pictures that go out with the beats: a character's or a world's, by hash. */
export interface PictureSet {
	readonly kind: "character" | "world";
	readonly name: string;
	readonly pictures: ReadonlyArray<string>;
}

export interface ScriptEntry {
	readonly kind: "script";
	readonly post: string;
	readonly version: string;
	readonly text: string;
	readonly hook?: string;
	readonly beats: ReadonlyArray<ScriptBeat>;
	readonly pictures: ReadonlyArray<PictureSet>;
	/** Why it can't be approved as it is, such as a character with no pictures. */
	readonly problem?: string;
	/** Set on a script approved before: what changed since. The page then shows it to read only. */
	readonly again?: ApprovedBefore;
}

export interface DraftEntry {
	readonly kind: "draft";
	readonly post: string;
	readonly version: string;
	readonly notes: ReadonlyArray<DraftNote>;
	/** The draft plays someone else's sound: what may happen and what the user can do. */
	readonly soundWarning?: string;
}

/** One image attempt, as the page shows it beside the others. */
export interface AttemptShown {
	readonly id: string;
	readonly at: string;
	readonly model: string;
	readonly prompt?: string;
	readonly world?: string;
	/** Where it's cropped, when it isn't 9:16. */
	readonly focus?: Focus;
}

export interface AttemptsEntry {
	readonly kind: "attempts";
	readonly post: string;
	readonly beat: number;
	/** The attempt the beat shows now, or "none". */
	readonly version: string;
	readonly current?: AttemptShown;
	/** Attempts made for the beat that nobody picked or rejected. */
	readonly candidates: ReadonlyArray<AttemptShown>;
}

/** A look offered for the opening, as the page shows it beside the others. */
export interface OfferShown {
	readonly id: string;
	readonly world: string;
	/** What it cost, as people read it ("$0.01"); unknown when it wasn't recorded. */
	readonly cost?: string;
}

/** A post whose opening was offered in a few looks, waiting for the user to pick one. */
export interface LookEntry {
	readonly kind: "look";
	readonly post: string;
	/** The looks offered, by attempt: a new one changes what the user picks from. */
	readonly version: string;
	readonly offers: ReadonlyArray<OfferShown>;
}

export interface CarouselEntry {
	readonly kind: "carousel";
	readonly post: string;
	readonly platform: CarouselPlatform;
	/** The render the slides come from. */
	readonly version: string;
	readonly titles: ReadonlyArray<string>;
	readonly notes: ReadonlyArray<SlideWaitingNote>;
}

/** Every entry also carries its post's working title, when it has one, for the page to name it by. */
export type InboxEntry = (ScriptEntry | LookEntry | DraftEntry | AttemptsEntry | CarouselEntry) & {
	readonly title?: string;
};

/** Each platform's rendered slides, and where their review stands. */
export interface PlatformSlides {
	readonly platform: CarouselPlatform;
	/** The render the page shows, which a slide note and the review name. */
	readonly render: string;
	readonly status: CarouselStatus;
	readonly titles: ReadonlyArray<string>;
}

/** An image made for a beat, as its tile lists it. */
export interface BoardAttempt {
	readonly id: string;
	/** The image the beat shows now. */
	readonly current: boolean;
	/** Where it's cropped, when it isn't 9:16. */
	readonly focus?: Focus;
	readonly world?: string;
	/** Shown outside storyteller only, like the seed and the cost. */
	readonly model?: string;
	readonly seed?: number;
	/** In dollars, as people read it: "$0.01". */
	readonly cost?: string;
}

/** A picture that goes with the beat's image request, as approved: a character's or a world's. */
export interface BoardPicture {
	readonly kind: "character" | "world";
	readonly name: string;
	readonly hash: string;
}

/**
 * A beat on the card's board: its words, where it is in the draft, its prompt and its picture,
 * and how it's made. Moment, motion and continuity come in the post's words: plain on a
 * storyteller post, the CLI's own on others.
 */
export interface BoardBeat {
	readonly beat: number;
	readonly text: string;
	/** Its first and last frame in the draft, when the draft recorded them. */
	readonly frames?: { readonly first: number; readonly last: number };
	readonly prompt?: string;
	/** Its current picture's hash, which the page sends with `files/:slug/beats/:n`. */
	readonly picture?: string;
	/** Where the draft crops that picture, when it isn't 9:16. */
	readonly focus?: Focus;
	readonly moment?: string;
	readonly motion: string;
	readonly world?: string;
	readonly characters: ReadonlyArray<string>;
	/** The approved pictures its request sends; none before the script is approved. */
	readonly pictures: ReadonlyArray<BoardPicture>;
	/** Whether, and how, it carries on from the beat before. */
	readonly continues?: string;
	/** Every image made for it, oldest first; looks offered for the opening are picked apart. */
	readonly attempts: ReadonlyArray<BoardAttempt>;
	/**
	 * Its line to paste into Midjourney, on a post the user exported for it with an approved
	 * script: someone without a Midjourney account never exports, and never sees a button.
	 */
	readonly midjourney?: string;
}

export interface PostView {
	readonly slug: string;
	/** How the person works on it: the board speaks plain words on a storyteller post. */
	readonly mode: Mode;
	/** The post's working title, when it has one: what the page names it by. */
	readonly title?: string;
	readonly stage: Stage;
	readonly archived: boolean;
	/** What waits on the user, in the order the day goes: script, attempts, draft, slides. */
	readonly entries: ReadonlyArray<InboxEntry>;
	/** Its script to approve again, when nothing waits for it: apart, so nothing counts it. */
	readonly again?: ScriptEntry;
	/** The beats as the draft showed them, or the post's beats before there's a draft. */
	readonly board: ReadonlyArray<BoardBeat>;
	/** What happens next, as `post show` says it. */
	readonly next: string;
	/** The commands that record the user's decisions, for them to run in their own terminal. */
	readonly decide: ReadonlyArray<string>;
	readonly draft?: {
		readonly hash: string;
		readonly durationSec: number;
		/** Unknown for a draft from before drafts recorded their beats that's since gone stale. */
		readonly beats?: ReadonlyArray<DraftBeat>;
	};
	readonly sheets: number;
	readonly slides: ReadonlyArray<PlatformSlides>;
	readonly covers: ReadonlyArray<CopyPlatform>;
	readonly notes: {
		readonly draft: ReadonlyArray<DraftNote>;
		readonly slides: ReadonlyArray<SlideWaitingNote>;
	};
}
