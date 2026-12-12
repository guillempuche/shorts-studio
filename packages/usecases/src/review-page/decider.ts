// Who records a decision that doesn't come from the user's terminal: the review page, once it has
// verified a passkey's signature over the batch. A page decider is made only by `mintPageDecider`,
// which the page's apply calls after that check, and each one is kept in a WeakSet: an object that
// merely looks like one is refused at run time, whatever the types say.

import type { ViaRecord } from "@shorts-studio/domain/decision";
import type { Context } from "../context.ts";

export interface PageDecider {
	readonly via: "page";
	/** The enrolled passkey that signed the batch. */
	readonly passkey: string;
	/** The signed batch's id. */
	readonly batch: string;
	/** The one command (`script approve`) and post this decider may record, and nothing else. */
	readonly command: string;
	readonly post: string;
	/** The waiting notes the batch listed: a decision takes in only these. */
	readonly notes: ReadonlySet<string>;
}

const minted = new WeakSet<PageDecider>();

/** A decider for one item of a verified batch. Only the page's apply calls this. */
export const mintPageDecider = (fields: Omit<PageDecider, "via">): PageDecider => {
	const decider: PageDecider = Object.freeze({ via: "page" as const, ...fields });
	minted.add(decider);
	return decider;
};

/** The command's first two words (`script approve`) and the post its `--post` names. */
const commandParts = (command: string) => {
	const words = command.split(" ");
	const post = words.indexOf("--post");
	return { name: words.slice(0, 2).join(" "), post: post < 0 ? undefined : words[post + 1] };
};

/**
 * The page decider `ctx` carries for `command`, or undefined. `false` when it carries one that
 * wasn't minted here or was signed for another command or post: that one records nothing.
 */
export const pageDeciderFor = (ctx: Context, command: string): PageDecider | false | undefined => {
	const decider = ctx.decider;
	if (decider === undefined) return undefined;
	const { name, post } = commandParts(command);
	return minted.has(decider) && decider.command === name && decider.post === post ? decider : false;
};

/** Where `ctx`'s decisions come from, as a decision records it. */
export const viaOf = (ctx: Context): ViaRecord =>
	ctx.decider !== undefined && minted.has(ctx.decider)
		? { via: "page", passkey: ctx.decider.passkey, batch: ctx.decider.batch }
		: { via: "terminal" };

/** The waiting notes a decision may take in: all it was shown, or on the page, those the batch listed. */
export const notesSignedFor = <N extends { readonly id: string }>(
	ctx: Context,
	shown: ReadonlyArray<N>,
): ReadonlyArray<N> =>
	ctx.decider !== undefined && minted.has(ctx.decider)
		? shown.filter((note) => ctx.decider?.notes.has(note.id) === true)
		: shown;
