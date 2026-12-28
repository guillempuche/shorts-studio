// The review page's routes for deciding: a nonce to sign, the signed submission, the
// enrolment of a passkey (only while `review passkey add` waits for one), and the pictures the
// inbox shows. Nothing here records a decision without a verified passkey signature over it.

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
import { applyBatch } from "@shorts-studio/usecases/review-page/apply";
import { STRICT } from "@shorts-studio/usecases/review-page/batch";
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
	verifyRegistration,
	verifySubmission,
} from "@shorts-studio/usecases/review-page/signature";
import { worldPicturesFolder } from "@shorts-studio/usecases/world-files";
import { Deferred, Effect, Ref, Schema } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import { answer, routeParams, serveFromPost } from "./http.ts";

/** A passkey enrolment `review passkey add` waits for: one code, good once for 5 minutes. */
export interface Enrolment {
	readonly code: string;
	readonly challenge: string;
	readonly expires: number;
	readonly done: Deferred.Deferred<Passkey, ShortsError>;
}

export interface DecidingPage {
	readonly ctx: Context;
	readonly port: number;
	readonly selected: Effect.Effect<ReadonlyArray<string>, ShortsError>;
	readonly nonces: Nonces;
	/** Set only by `review passkey add`'s own page, until it's used or expires. */
	readonly enrolment: Ref.Ref<Enrolment | undefined>;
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

/** The live enrolment `code` opens, or a refusal that enrols nothing. */
const liveEnrolment = (page: DecidingPage, code: string) =>
	Effect.flatMap(Ref.get(page.enrolment), (enrolment) =>
		enrolment !== undefined &&
		enrolment.code === code &&
		enrolment.expires > page.ctx.now().getTime()
			? Effect.succeed(enrolment)
			: Effect.fail(
					fail(
						"needs-approval",
						"No passkey was enrolled: this enrolment code isn't live.",
						"Run shorts-studio review passkey add again in your own terminal.",
					),
				),
	);

const AttemptParams = Schema.Struct({
	slug: Slug,
	id: Schema.String.check(Schema.isPattern(/^[0-9a-f]{12}$/u)),
});
const Hash = Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/u));
const CharacterPicture = Schema.Struct({ name: CharacterName, hash: Hash });
const WorldPicture = Schema.Struct({ name: WorldName, hash: Hash });

/**
 * Whether the page can record decisions here, and with which passkeys: what the page needs before
 * the user makes any choice, so it can say how they'll confirm.
 */
export const decidingState = (page: DecidingPage) =>
	Effect.map(readPasskeys(page.ctx), (keys) => {
		const passkeys = keys.filter((key) => key.confirmed).map((key) => key.id);
		return {
			canDecide: pageDecisionsOn(page.ctx) && passkeys.length > 0,
			pageDecisions: pageDecisionsOn(page.ctx),
			passkeys,
		};
	});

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

		HttpRouter.route(
			"POST",
			"/api/enrol/start",
			answer(
				Effect.gen(function* () {
					const { code } = yield* bodyOf(EnrolCode, "The enrolment");
					const enrolment = yield* liveEnrolment(page, code);
					const enrolled = yield* readPasskeys(page.ctx);
					return {
						challenge: enrolment.challenge,
						rpId: RP_ID,
						user: ENROL_USER,
						algorithms: Object.values(COSE_ALGORITHMS),
						exclude: enrolled.map((key) => key.id),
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
					const enrolment = yield* liveEnrolment(page, code);
					// Used once, whatever happens next: a second try needs a new code.
					yield* Ref.set(page.enrolment, undefined);
					const passkey = yield* verifyRegistration(
						page.ctx,
						page.port,
						enrolment.challenge,
						registration,
					).pipe(Effect.tapError((error) => Deferred.fail(enrolment.done, error)));
					yield* Deferred.succeed(enrolment.done, passkey);
					return { name: passkey.name, confirm: "Confirm it in the terminal that enrolled it." };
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
