// The user's decision on what they review: a post's draft, or one platform's carousel, and where
// a decision came from. Its own file, so the post, the carousel and the history share it without
// importing each other.

import { Schema } from "effect";

export const Decision = Schema.Literals(["approve", "fix", "reject"]);
export type Decision = typeof Decision.Type;

/**
 * Where a decision came from: the user's own terminal, or the review page, confirmed with a passkey
 * or by the Mac itself.
 * Named `via` because `source` already says whether an attempt was generated or imported.
 */
export const Via = Schema.Literals(["terminal", "page"]);
export type Via = typeof Via.Type;

/**
 * The fields a decision records about where it came from, spread into its record. Records made
 * before decisions said so have none of them.
 */
export const ViaFields = {
	via: Schema.optionalKey(Via),
	/** The enrolled passkey that signed it, or `computer`, for a decision from the page. */
	passkey: Schema.optionalKey(Schema.String),
	/** The confirmed batch it came in, for a decision from the page. */
	batch: Schema.optionalKey(Schema.String),
};

/** What a decision records about where it came from, as `ViaFields` hold it. */
export type ViaRecord =
	| { readonly via: "terminal" }
	| { readonly via: "page"; readonly passkey: string; readonly batch: string };
