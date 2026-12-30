// What FAL says in an error reply, decoded as its docs describe it (docs.fal.ai, "Model Errors"
// and "Request Error Types"), and the fix for each of its codes.
//
// A model's own error has `detail` as a list of `{loc, msg, type}`; the request pipeline's has
// `detail` as text with an `error_type` (also sent as `X-Fal-Error-Type`); FAL's queue itself
// answers text only. Which one came back says whether a 5xx is the model's answer, which FAL never
// bills, or a hiccup of the queue, after which the same request can still be fetched.

import { userStep } from "@shorts-studio/kernel";
import type { ErrorReader, Fix, ProviderSaid } from "@shorts-studio/manifest";
import { plainSaid } from "@shorts-studio/manifest";
import { Schema } from "effect";

/** One problem a model found, without the input it echoes back: Struct drops keys it doesn't name. */
const ModelProblem = Schema.Struct({
	loc: Schema.Array(Schema.Union([Schema.String, Schema.Number])),
	msg: Schema.String,
	type: Schema.String,
});

const FalErrorBody = Schema.Struct({
	detail: Schema.Union([Schema.String, Schema.Array(ModelProblem)]),
	type: Schema.optionalKey(Schema.NullOr(Schema.String)),
	error_type: Schema.optionalKey(Schema.NullOr(Schema.String)),
});

/** What the status call answers for a request FAL doesn't know. */
const NotFoundStatus = Schema.Struct({ status: Schema.Literal("NOT_FOUND") });

const decodeBody = Schema.decodeUnknownOption(Schema.fromJsonString(FalErrorBody));
const decodeNotFound = Schema.decodeUnknownOption(Schema.fromJsonString(NotFoundStatus));

/** What FAL said, and whether it came from the model or its pipeline rather than the queue. */
export interface FalSaid extends ProviderSaid {
	readonly modelsAnswer: boolean;
	/** The body is one of FAL's error shapes, so a result's 404 in it says the result expired. */
	readonly falShape: boolean;
	/** The status call's own answer for a request FAL doesn't know: `{"status": "NOT_FOUND"}`. */
	readonly notFound: boolean;
}

/** A model's problem in words: the field it names (without FAL's `body`), its message, its type. */
const problemWords = ({ loc, msg, type }: typeof ModelProblem.Type): string => {
	const field = loc.filter((part) => part !== "body").join(".");
	return `${field === "" ? "" : `${field}: `}${msg} (${type})`;
};

/** Decodes a FAL error reply; a body of another shape keeps its first 300 characters. */
export const falSaid = (
	status: number,
	body: string,
	headers: Readonly<Record<string, string>> = {},
): FalSaid => {
	const headerType = headers["x-fal-error-type"];
	const decoded = decodeBody(body);
	if (decoded._tag === "None") {
		return {
			...plainSaid(status, body),
			...(headerType === undefined ? {} : { code: headerType }),
			modelsAnswer: headerType !== undefined,
			falShape: false,
			notFound: decodeNotFound(body)._tag === "Some",
		};
	}
	const { detail, type, error_type: errorType } = decoded.value;
	const isList = typeof detail !== "string";
	const words = isList ? detail.map(problemWords).join("; ") : detail;
	const code =
		(isList ? detail[0]?.type : undefined) ?? errorType ?? headerType ?? type ?? undefined;
	return {
		words,
		...(code === undefined || code === null ? {} : { code }),
		modelsAnswer: isList || errorType != null || headerType !== undefined,
		falShape: true,
		notFound: false,
	};
};

const KEY = "FAL_KEY";

const ACCOUNT =
	"FAL_KEY works, but FAL won't run this model for it: the account may be locked (its credits fell below FAL's threshold), past a spending limit, or the key may not be allowed this model. Tell the user to check fal.ai/dashboard/billing and the key's settings.";

/** The fix for a refused submit, by status: FAL's submit refusals carry no code of their own. */
const submitFixes: Readonly<Record<number, Fix>> = {
	401: {
		text: `It didn't accept ${KEY}: check it first.`,
		nextSteps: [userStep(undefined, `check ${KEY}`)],
	},
	403: { text: ACCOUNT, nextSteps: [userStep(undefined, "check the FAL account and key")] },
	404: {
		text: "FAL has no model at this address: check the model's endpoint in config.json (models list).",
	},
	413: { text: "The request is over FAL's 64 MiB: send fewer or smaller reference pictures." },
	429: { text: "FAL's queue for this model is full: wait a few minutes, then run it again." },
};

/** What to change after a model rejected the input, by its type. */
const rejectionFixes: Readonly<Record<string, string>> = {
	content_policy_violation:
		"FAL's content checker refused the prompt or a picture: rewrite the prompt before sending a new request (an image prompt needs the user's approval again).",
	no_media_generated: "The model made nothing for this prompt: change the prompt, or reroll.",
};

/** What to change after FAL's model rejected a request's input (a 422). */
export const rejectionFix = (said: ProviderSaid): string =>
	`FAL may bill a rejected request. ${
		(said.code !== undefined && Object.hasOwn(rejectionFixes, said.code)
			? rejectionFixes[said.code]
			: undefined) ?? "Check the input and the model's options in config.json."
	}`;

/** How FAL's error replies are read, for every call to its queue. */
export const FAL_ERRORS: ErrorReader<FalSaid> = {
	said: falSaid,
	fixFor: (_said, status) => (Object.hasOwn(submitFixes, status) ? submitFixes[status] : undefined),
};
