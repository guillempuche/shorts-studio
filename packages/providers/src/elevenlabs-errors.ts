// What ElevenLabs says in an error reply, decoded as its docs describe it
// (elevenlabs.io/docs, "Errors"), and the fix for each of its codes.
//
// An error is `{"detail": {type, code, message, status, request_id, param}}`; a validation error
// can instead be a list of `{loc, msg, type}`. `code` names what went wrong; `status` is its
// older name, which some errors still use alone, such as music's `bad_prompt`.

import { userStep } from "@shorts-studio/kernel";
import { type ErrorReader, type Fix, type ProviderSaid, plainSaid } from "@shorts-studio/manifest";
import { Schema } from "effect";

const Detail = Schema.Struct({
	type: Schema.optionalKey(Schema.NullOr(Schema.String)),
	code: Schema.optionalKey(Schema.NullOr(Schema.String)),
	status: Schema.optionalKey(Schema.NullOr(Schema.String)),
	message: Schema.optionalKey(Schema.NullOr(Schema.String)),
	request_id: Schema.optionalKey(Schema.NullOr(Schema.String)),
	param: Schema.optionalKey(Schema.NullOr(Schema.String)),
	/** What music's `bad_prompt` suggests to send instead. */
	data: Schema.optionalKey(
		Schema.NullOr(
			Schema.Struct({ prompt_suggestion: Schema.optionalKey(Schema.NullOr(Schema.String)) }),
		),
	),
});

const Problem = Schema.Struct({
	loc: Schema.Array(Schema.Union([Schema.String, Schema.Number])),
	msg: Schema.String,
	type: Schema.String,
});

const ElevenLabsErrorBody = Schema.Struct({
	detail: Schema.Union([Detail, Schema.Array(Problem), Schema.String]),
});

const decodeBody = Schema.decodeUnknownOption(Schema.fromJsonString(ElevenLabsErrorBody));

/** Any of `detail`'s three shapes, not only the `Detail` struct. */
type AnyDetail = (typeof ElevenLabsErrorBody.Type)["detail"];

/** A validation error's list of problems, rather than one error's fields. */
const isProblemList = (detail: AnyDetail): detail is ReadonlyArray<typeof Problem.Type> =>
	Array.isArray(detail);

/** What ElevenLabs said, and what it suggests instead of a refused music prompt. */
export interface ElevenLabsSaid extends ProviderSaid {
	readonly suggestion?: string | undefined;
}

/** `value`, or nothing for a null or a blank. */
const present = (value: string | null | undefined): string | undefined =>
	value === null || value === undefined || value.trim() === "" ? undefined : value;

/** Decodes an ElevenLabs error reply; a body of another shape keeps its first 300 characters. */
export const elevenLabsSaid = (status: number, body: string): ElevenLabsSaid => {
	const decoded = decodeBody(body);
	if (decoded._tag === "None") return plainSaid(status, body);
	const { detail } = decoded.value;
	if (typeof detail === "string") return { words: detail };
	if (isProblemList(detail)) {
		return {
			words: detail
				.map(({ loc, msg }) => `${loc.filter((part) => part !== "body").join(".")}: ${msg}`)
				.join("; "),
			code: detail[0]?.type,
		};
	}
	const code = present(detail.code) ?? present(detail.status);
	const param = present(detail.param);
	const words = present(detail.message) ?? code ?? "no details";
	return {
		words: param === undefined ? words : `${words} (${param})`,
		code,
		requestId: present(detail.request_id),
		suggestion: present(detail.data?.prompt_suggestion),
	};
};

const KEY = "ELEVENLABS_API_KEY";

/** A fix only the user can carry out: changing the account or the key. */
const userFix = (text: string, step: string): Fix => ({
	text,
	nextSteps: [userStep(undefined, step)],
});

/** The fix for each of ElevenLabs' codes; `permission` names what the call needs on the key. */
const fixesFor = (permission: string): Readonly<Record<string, Fix>> => {
	const wrongKey = userFix(`It didn't accept ${KEY}: check it first.`, `check ${KEY}`);
	const scoped = userFix(
		`${KEY} works, but it isn't allowed ${permission}. Tell the user to allow that on the key in ElevenLabs' API key settings, or use a key that has it.`,
		`allow ${permission} on ${KEY}`,
	);
	const noCredits = userFix(
		"The account is out of credits: tell the user to add credits or change plan.",
		"add ElevenLabs credits or change plan",
	);
	const tooMany = {
		text: "The plan's requests at once are all in use: wait for the others to finish, or set providers.elevenlabs.parallel lower in config.json.",
	};
	return {
		invalid_api_key: wrongKey,
		unauthorized: wrongKey,
		insufficient_permissions: scoped,
		missing_permissions: scoped,
		model_access_denied: {
			text: "This account can't use the model asked for: choose another (models list), or tell the user it needs a plan that has it.",
		},
		feature_not_available: userFix(
			"The account's plan doesn't include this; the Music API needs a paid plan. Tell the user.",
			"choose an ElevenLabs plan that includes it",
		),
		insufficient_credits: noCredits,
		quota_exceeded: noCredits,
		payment_required: noCredits,
		voice_not_found: {
			text: "The voice isn't in this account: find it with voice search, then add it with voice add.",
		},
		rate_limit_exceeded: {
			text: "It's limiting how often it's called: wait a minute, then run it again.",
		},
		concurrent_limit_exceeded: tooMany,
		too_many_concurrent_requests: tooMany,
		system_busy: { text: "ElevenLabs is busy: try again in a few minutes." },
		daily_generation_limit_reached: {
			text: "The account reached its daily generation limit: try again in 24 hours.",
		},
	};
};

/** The fix for a refused music prompt, with ElevenLabs' own suggestion when it gives one. */
const badPrompt = (said: ElevenLabsSaid): Fix => ({
	text: `It refused the music prompt: rewrite it without artist, band or song names.${
		said.suggestion === undefined ? "" : ` ElevenLabs suggests: "${said.suggestion}".`
	}`,
});

/** The code to read into a reply that carries none, by its status. */
const byStatus: Readonly<Record<number, string>> = {
	401: "invalid_api_key",
	402: "payment_required",
};

/**
 * How ElevenLabs' error replies are read for a call that needs `permission` on the key, as its
 * API key settings name it: Text to Speech, Music, or Voices.
 */
export const elevenLabsErrors = (permission: string): ErrorReader<ElevenLabsSaid> => {
	const fixes = fixesFor(permission);
	return {
		said: elevenLabsSaid,
		fixFor: (said, status) => {
			if (said.code === "bad_prompt") return badPrompt(said);
			const code = said.code ?? byStatus[status];
			return code !== undefined && Object.hasOwn(fixes, code) ? fixes[code] : undefined;
		},
	};
};
