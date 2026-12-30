// What a post will cost, said with the step that asks for the user's approval. Only the record and
// the service are declared here, so a post's next steps can give a price without importing the
// images, voice and music operations that work it out: the app puts those together
// (packages/usecases/src/post-price.ts), as with a post's status. Amounts are plain numbers, since the manifest knows no ledger.

import type { NextStep } from "@shorts-studio/kernel";
import { type Effect, Schema, Context as Services } from "effect";
import type { Post } from "../domain/post.ts";
import type { Context } from "./context.ts";

const Priced = Schema.Struct({
	/** What it is, as "10 pictures with nano-banana-3". */
	what: Schema.String,
	usd: Schema.Finite,
	/** What `usd` buys, when it isn't all of it: "a minute" or "each". */
	per: Schema.optionalKey(Schema.String),
	/** What may still change it, or who chooses it. */
	note: Schema.optionalKey(Schema.String),
});
export type Priced = typeof Priced.Type;

/** A post's price before its approval, or why there's none. */
export const PostPrice = Schema.Union([
	Schema.Struct({
		/** What's known now; empty when nothing here costs. */
		now: Schema.Array(Priced),
		usd: Schema.Finite,
		/** What can't be counted yet, each with the price of one. */
		later: Schema.Array(Priced),
		/** Whether it could be paid now: `usd` fits the caps, and the settings and keys allow it. */
		fits: Schema.Boolean,
		/** Why it doesn't fit. */
		why: Schema.optionalKey(Schema.String),
	}),
	Schema.Struct({
		/** What keeps the price from being worked out, with its fix. */
		problem: Schema.String,
	}),
]);
export type PostPrice = typeof PostPrice.Type;

export class PostPrices extends Services.Service<
	PostPrices,
	{
		/**
		 * The price, and the steps to take before the approval: those that let it be worked out, or
		 * be paid. Sends, reserves and writes nothing, and never fails: a problem comes in the
		 * price's place.
		 */
		readonly of: (
			ctx: Context,
			post: Post,
		) => Effect.Effect<{
			readonly price: PostPrice;
			readonly stepsBefore: ReadonlyArray<NextStep>;
		}>;
	}
>()("shorts-studio/PostPrices") {}
