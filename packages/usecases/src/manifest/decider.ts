// Who decided on the review page: the passkey and the signed batch a decision came from. Data the
// run Context carries; the review page mints and checks it (review-page/decider.ts).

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
