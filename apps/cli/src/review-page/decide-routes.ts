// The review page's routes for deciding: a one-time nonce, the batch signed by a passkey or sent
// for the Mac to confirm, the enrolment of a passkey (only while `review passkey add` waits for
// one), and the pictures the inbox shows. Nothing here records a decision without a verified
// passkey signature over it, or a yes from the Mac's owner.

import { existsSync } from "node:fs";
import { join } from "node:path";
import { attemptsOf } from "@shorts-studio/domain/attempts";
import { CharacterName } from "@shorts-studio/domain/manifest/characters";
import { WorldName } from "@shorts-studio/domain/manifest/world";
import { Slug } from "@shorts-studio/domain/post";
import { fail, issueLine, type ShortsError } from "@shorts-studio/kernel";
import { characterFolder, pictureFileName } from "@shorts-studio/usecases/characters";
import type { Context } from "@shorts-studio/usecases/context";
import { readHistory } from "@shorts-studio/usecases/history";
import { pageDecisionsOn } from "@shorts-studio/usecases/manifest/user-decisions";
import { postDir } from "@shorts-studio/usecases/post-store";
import { applyBatch, recordOnComputer } from "@shorts-studio/usecases/review-page/apply";
import { STRICT } from "@shorts-studio/usecases/review-page/batch";
import { howToAsk, whyItCantAsk } from "@shorts-studio/usecases/review-page/owner-reasons";
import {
	COSE_ALGORITHMS,
	type Passkey,
	readPasskeys,
} from "@shorts-studio/usecases/review-page/passkeys";
import {
	ENROL_USER,
	type Nonces,
	Registration,
	RP_ID,
	SIGN_WINDOW_MS,
	Submission,
	Unsigned,
	verifyRegistration,
	verifySubmission,
} from "@shorts-studio/usecases/review-page/signature";
import { worldPicturesFolder } from "@shorts-studio/usecases/world-files";
import { Deferred, Effect, Option, Ref, Schema } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import { answer, routeParams, serveFromPost } from "./http.ts";

/** A passkey enrolment `review passkey add` waits for: one code, good once for 5 minutes. */
export interface Enrolment {
	readonly code: string;
	readonly challenge: string;
	readonly expires: number;
	/** A passkey was sent with the code: no other one is taken in. */
	readonly used: boolean;
	readonly done: Deferred.Deferred<Passkey, ShortsError>;
	/** Whether the user kept it in the terminal's question. The page may ask for it past `expires`. */
	readonly kept: Deferred.Deferred<boolean>;
}

export interface DecidingPage {
	readonly ctx: Context;
	readonly port: number;
	readonly selected: Effect.Effect<ReadonlyArray<string>, ShortsError>;
	readonly nonces: Nonces;
	/** Set only by `review passkey add`'s own page. */
	readonly enrolment: Ref.Ref<Enrolment | undefined>;
	/** Whether the Mac may confirm a batch here: not on the page `review passkey add` opens. */
	readonly computerConfirms: boolean;
}

/** A body from the page, decoded whole and strictly; what's wrong with it is the refusal. */
const bodyOf = <A, I>(schema: Schema.Codec<A, I>, what: string) =>
	HttpServerRequest.schemaBodyJson(schema, STRICT).pipe(
		Effect.mapError((error) =>
			Schema.isSchemaError(error)
				? fail(
						"usage",
						`${what} wasn't recorded: ${issueLine(error)}.`,
						"Reload the page, then try again.",
					)
				: fail("usage", `${what} wasn't sent as JSON.`, "Send it from the review page."),
		),
	);

/** The page may record decisions: off with `review.pageDecisions: false`, read on every request. */
const refuseWhenOff = (ctx: Context) =>
	pageDecisionsOn(ctx)
		? Effect.void
		: Effect.fail(
				fail(
					"needs-approval",
					"The review page doesn't record decisions here: review.pageDecisions is off.",
					"Decide in your own terminal with the commands the page shows.",
				),
			);

const EnrolCode = Schema.Struct({ code: Schema.NonEmptyString });
const EnrolBody = Schema.Struct({ code: Schema.NonEmptyString, registration: Registration });

const ENROL_AGAIN = "Run shorts-studio review passkey add again in your own terminal.";

/** The enrolment `code` opens, live or not, or a refusal that tells nothing about it. */
const enrolmentOf = (page: DecidingPage, code: string) =>
	Effect.flatMap(Ref.get(page.enrolment), (enrolment) =>
		enrolment?.code === code
			? Effect.succeed(enrolment)
			: Effect.fail(
					fail(
						"needs-approval",
						"No passkey was enrolled: this enrolment code isn't live.",
						ENROL_AGAIN,
					),
				),
	);

/**
 * The enrolment `code` opens while it can still take a passkey, or a refusal that enrols nothing.
 * `madeHere` when the page asks with a passkey it just made: the one taken in is then another's.
 */
const liveEnrolment = (page: DecidingPage, code: string, madeHere: boolean) =>
	Effect.flatMap(enrolmentOf(page, code), (enrolment) => {
		if (enrolment.used)
			return Effect.fail(
				fail(
					"conflict",
					madeHere
						? "The question that opened is about another passkey, not yours: press Cancel there."
						: "A passkey was already sent with this page's code. If you didn't create it, press Cancel in the question about keeping it.",
					ENROL_AGAIN,
				),
			);
		return enrolment.expires > page.ctx.now().getTime()
			? Effect.succeed(enrolment)
			: Effect.fail(
					fail("needs-approval", "No passkey was enrolled: 5 minutes went by.", ENROL_AGAIN),
				);
	});

/** Takes the live enrolment `code` opens, once: of two passkeys sent with it, one gets in. */
const takeEnrolment = (page: DecidingPage, code: string) =>
	Effect.flatMap(liveEnrolment(page, code, true), (enrolment) =>
		Effect.flatMap(
			Ref.modify(
				page.enrolment,
				(current) => [current?.used, current && { ...current, used: true }] as const,
			),
			// When another passkey got in first, asking again gives the refusal that says so.
			(usedBefore) =>
				usedBefore === false ? Effect.succeed(enrolment) : liveEnrolment(page, code, true),
		),
	);

/** How long the page's question about the outcome waits: Firefox drops a request after 5 minutes. */
const OUTCOME_WAIT = "25 seconds";

const AttemptParams = Schema.Struct({
	slug: Slug,
	id: Schema.String.check(Schema.isPattern(/^[0-9a-f]{12}$/u)),
});
const Hash = Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/u));
const CharacterPicture = Schema.Struct({ name: CharacterName, hash: Hash });
const WorldPicture = Schema.Struct({ name: WorldName, hash: Hash });

/** How the page's decisions are confirmed here, or why nothing can confirm them. */
export interface DecidingState {
	readonly pageDecisions: boolean;
	/** The confirmed passkeys: with any, only they confirm. */
	readonly passkeys: ReadonlyArray<string>;
	readonly confirmWith?: "passkey" | "computer";
	/** Why the computer can't ask its owner, when there's no passkey either. */
	readonly why?: string;
}

/** What the page needs before the user makes any choice, so it can say how they'll confirm. */
export const decidingState = (page: DecidingPage): Effect.Effect<DecidingState, ShortsError> =>
	Effect.gen(function* () {
		const pageDecisions = pageDecisionsOn(page.ctx);
		const passkeys = (yield* readPasskeys(page.ctx))
			.filter((key) => key.confirmed)
			.map((key) => key.id);
		if (!pageDecisions) return { pageDecisions, passkeys };
		if (passkeys.length > 0) return { pageDecisions, passkeys, confirmWith: "passkey" };
		if (!page.computerConfirms) return { pageDecisions, passkeys };
		const check = yield* page.ctx.ownerPrompt.available;
		return check.available
			? { pageDecisions, passkeys, confirmWith: "computer" }
			: {
					pageDecisions,
					passkeys,
					why: [whyItCantAsk(check.reason), howToAsk(check.reason)].filter(Boolean).join(" "),
				};
	});

/** Whether the review page already works on this machine with no passkey: the Mac confirms. */
export const worksWithoutPasskey = (ctx: Context) =>
	Effect.map(readPasskeys(ctx), (keys) => keys.some((key) => key.confirmed)).pipe(
		Effect.flatMap((enrolled) =>
			enrolled || !pageDecisionsOn(ctx)
				? Effect.succeed(false)
				: Effect.map(ctx.ownerPrompt.available, (check) => check.available),
		),
	);

/** The routes `answer` wraps: JSON on success, the error's report on failure. */
export const decidingRoutes = (page: DecidingPage) => {
	const onPage = (slug: string) =>
		Effect.flatMap(page.selected, (slugs) =>
			slugs.includes(slug)
				? Effect.succeed(slug)
				: Effect.fail(
						fail(
							"not-found",
							`${slug} isn't on this review page.`,
							"Start review serve with that post.",
						),
					),
		);
	/** A picture from a character's or world's folder, by its hash: never a path from the address. */
	const picture = (folder: string, hash: string, request: HttpServerRequest.HttpServerRequest) => {
		const file = pictureFileName(hash);
		return existsSync(join(folder, file))
			? serveFromPost(folder, file, request)
			: Effect.succeed(HttpServerResponse.empty({ status: 404 }));
	};
	return [
		HttpRouter.route(
			"POST",
			"/api/challenge",
			answer(
				Effect.gen(function* () {
					yield* refuseWhenOff(page.ctx);
					return { nonce: yield* page.nonces.issue, expiresInMs: SIGN_WINDOW_MS };
				}),
			),
		),

		HttpRouter.route(
			"POST",
			"/api/submit",
			answer(
				Effect.gen(function* () {
					yield* refuseWhenOff(page.ctx);
					const submission = yield* bodyOf(Submission, "The batch");
					const signed = yield* verifySubmission(page.ctx, page.nonces, page.port, submission);
					return yield* applyBatch(page.ctx, signed, yield* page.selected);
				}),
			),
		),

		// The batch with no signature, for the Mac to confirm: answered once its owner did. Closing the
		// tab drops the request, which closes the prompt.
		HttpRouter.route(
			"POST",
			"/api/confirm",
			answer(
				Effect.gen(function* () {
					if (!page.computerConfirms)
						return yield* fail(
							"needs-approval",
							"Nothing was recorded: this page only enrols a passkey.",
							"Decide on the page review serve gives.",
						);
					const { request, served } = yield* refuseWhenOff(page.ctx).pipe(
						Effect.andThen(
							Effect.all({ request: bodyOf(Unsigned, "The batch"), served: page.selected }),
						),
						// As every press refused before the Mac asks: see `confirmOnComputer`.
						Effect.tapError(() => page.ctx.ownerPrompt.closeOpen),
					);
					return yield* recordOnComputer(page.ctx, page.nonces, request, served);
				}),
			),
		),

		HttpRouter.route(
			"POST",
			"/api/enrol/start",
			answer(
				Effect.gen(function* () {
					const { code } = yield* bodyOf(EnrolCode, "The enrolment");
					const enrolment = yield* liveEnrolment(page, code, false);
					const enrolled = yield* readPasskeys(page.ctx);
					return {
						challenge: enrolment.challenge,
						rpId: RP_ID,
						user: ENROL_USER,
						algorithms: Object.values(COSE_ALGORITHMS),
						exclude: enrolled.map((key) => key.id),
						worksWithout: yield* worksWithoutPasskey(page.ctx),
					};
				}),
			),
		),

		HttpRouter.route(
			"POST",
			"/api/enrol",
			answer(
				Effect.gen(function* () {
					const { code, registration } = yield* bodyOf(EnrolBody, "The passkey");
					// Used once, whatever happens next: a second try needs a new code.
					const enrolment = yield* takeEnrolment(page, code);
					const passkey = yield* verifyRegistration(
						page.ctx,
						page.port,
						enrolment.challenge,
						registration,
					).pipe(Effect.tapError((error) => Deferred.fail(enrolment.done, error)));
					yield* Deferred.succeed(enrolment.done, passkey);
					return { name: passkey.name };
				}),
			),
		),

		// How it ended, for the page that enrolled: it learns that and nothing else, and changes nothing.
		HttpRouter.route(
			"POST",
			"/api/enrol/outcome",
			answer(
				Effect.gen(function* () {
					const { code } = yield* bodyOf(EnrolCode, "The question");
					const enrolment = yield* enrolmentOf(page, code);
					const kept = yield* Deferred.await(enrolment.kept).pipe(
						Effect.timeoutOption(OUTCOME_WAIT),
					);
					return {
						outcome: Option.match(kept, {
							onNone: () => "waiting" as const,
							onSome: (yes) => (yes ? ("kept" as const) : ("not-kept" as const)),
						}),
					};
				}),
			),
		),

		HttpRouter.route("GET", "/files/:slug/attempts/:id", (request) =>
			Effect.gen(function* () {
				const { slug, id } = yield* routeParams(AttemptParams);
				yield* onPage(slug);
				const attempt = attemptsOf(yield* readHistory(page.ctx, slug)).find((a) => a.id === id);
				if (attempt === undefined || attempt.job !== "image")
					return HttpServerResponse.empty({ status: 404 });
				return yield* serveFromPost(postDir(page.ctx, slug), attempt.file, request);
			}).pipe(Effect.catch(() => Effect.succeed(HttpServerResponse.empty({ status: 404 })))),
		),

		HttpRouter.route("GET", "/pictures/character/:name/:hash", (request) =>
			routeParams(CharacterPicture).pipe(
				Effect.flatMap(({ name, hash }) => picture(characterFolder(page.ctx, name), hash, request)),
				Effect.catch(() => Effect.succeed(HttpServerResponse.empty({ status: 404 }))),
			),
		),

		HttpRouter.route("GET", "/pictures/world/:name/:hash", (request) =>
			routeParams(WorldPicture).pipe(
				Effect.flatMap(({ name, hash }) =>
					picture(worldPicturesFolder(page.ctx, name), hash, request),
				),
				Effect.catch(() => Effect.succeed(HttpServerResponse.empty({ status: 404 }))),
			),
		),
	] as const;
};
