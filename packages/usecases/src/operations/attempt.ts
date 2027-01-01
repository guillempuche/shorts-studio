// The user's verdicts on attempts, and what they add up to.
//
// `attempt pick` makes an earlier attempt the beat's image (or AI clip, `clip-pick.ts`) again, and
// `attempt reject` records why one doesn't work. Both are the user's judgement, so they run only
// in the user's terminal, like `post review`. `attempt report` counts, per job and model, how many
// attempts were made, how many the user kept and what each kept one cost, across posts or one
// experiment.

import { existsSync } from "node:fs";
import { join } from "node:path";
import { sameReferences } from "@shorts-studio/domain/characters";
import { referencesFor } from "@shorts-studio/domain/continuity";
import { agentStep, fail, type ShortsError, typed } from "@shorts-studio/kernel";
import type { Beat, Context, Post } from "@shorts-studio/manifest";
import {
	AttemptHistory,
	type AttemptLine,
	attemptsOf,
	beatsCutAgain,
	changedWhileAsked,
	clipRequestHeld,
	confirmByUser,
	decisionStep,
	defineOperation,
	type HistoryLine,
	isLook,
	makeCurrent,
	markPicked,
	p,
	postDir,
	readHistory,
	readPost,
	readPosts,
	recordsBy,
	refuseArchived,
	requireUser,
	updatePost,
	verdictLine,
	withImagesLock,
	withPostLock,
	worldNameOf,
} from "@shorts-studio/manifest";
import { Effect, Schema } from "effect";
import { imageInputHash } from "../images/freshness.ts";
import {
	audioLengthWarnings,
	LengthWarningsField,
	lengthWarningLines,
} from "../length-warnings.ts";
import { roundUsd, usd } from "../money.ts";
import { pickAudio, slotOf } from "./audio-pick.ts";
import { pickClip } from "./clip-pick.ts";
import { fetchSavedFix } from "./image-requests.ts";
import { NextFields, nextOf } from "./post.ts";

/** An id the post's history doesn't hold: the fix shows the attempts it does. */
const unknownAttempt = (slug: string, id: string): ShortsError =>
	fail(
		"not-found",
		`${slug} has no attempt "${id}".`,
		`See its attempts and their ids with: post history --post ${slug}`,
		[agentStep("post_history", { post: slug })],
	);

/** The attempt `id` among `lines`, or the error naming the post's history. */
const findAttempt = (
	lines: ReadonlyArray<HistoryLine>,
	slug: string,
	id: string,
): Effect.Effect<AttemptLine, ShortsError> => {
	const found = attemptsOf(lines).find((attempt) => attempt.id === id);
	return found === undefined ? Effect.fail(unknownAttempt(slug, id)) : Effect.succeed(found);
};

/**
 * Fails unless `attempt` can be its beat's image in `post` now: its beat is still there with no paid
 * request waiting, it was made from the beat's prompt as it stands (an image from another prompt
 * would need the user's approval of that prompt again), and its file is still there.
 */
const checkPickable = (
	ctx: Context,
	post: Post,
	attempt: AttemptLine,
	lines: ReadonlyArray<HistoryLine>,
): Effect.Effect<void, ShortsError> => {
	const slug = post.slug;
	// A look offered for the opening sets the post's world when picked: that's world pick's.
	if (isLook(post, lines)(attempt)) {
		// The page lists no look once one was picked.
		const where =
			post.lookPicked === undefined
				? "on the review page or in their own terminal"
				: "in their own terminal";
		return Effect.fail(
			fail(
				"conflict",
				`Attempt ${attempt.id} is a look offered for ${slug}'s opening, so attempt pick doesn't take it: picking it puts the whole video in that look.`,
				`Ask the user to pick the look ${where}: ${typed(`world pick --post ${slug} --name ${attempt.world ?? "<world>"}`)}`,
				[
					decisionStep(
						`world pick --post ${slug} --name ${attempt.world ?? "<world>"}`,
						"the user's decision",
					),
				],
			),
		);
	}
	const beat = post.beats?.items.find((b) => b.index === attempt.beat);
	if (beat === undefined) {
		return Effect.fail(
			fail(
				"conflict",
				`Attempt ${attempt.id} was made for beat ${attempt.beat}, which ${slug} no longer has: its beats were planned again since.`,
				`Pick an attempt made for the beats as they are now: post history --post ${slug}`,
				[agentStep("post_history", { post: slug })],
			),
		);
	}
	// An AI clip paid for is made from the image the beat shows now.
	if (beat.clipRequest !== undefined)
		return Effect.fail(clipRequestHeld(slug, beat, "attempt pick"));
	if (beat.pending !== undefined) {
		const fetch = fetchSavedFix(ctx, post, [beat]);
		return Effect.fail(
			fail(
				"conflict",
				`Beat ${beat.index} has a request already paid for and not fetched yet, so nothing was picked.`,
				`Run ${fetch.cli} first: it ${fetch.what}. Then pick again.`,
			),
		);
	}
	if (attempt.prompt !== undefined && attempt.prompt !== beat.prompt) {
		return Effect.fail(
			fail(
				"conflict",
				`Attempt ${attempt.id} was made from the prompt "${attempt.prompt}", and beat ${beat.index}'s prompt is now "${beat.prompt ?? ""}", so nothing was picked.`,
				`Pick an attempt made from beat ${beat.index}'s prompt as it is (post history --post ${slug} --beat ${beat.index}). To go back to that prompt, set it with beat set and ask the user to approve the script again, then pick it.`,
			),
		);
	}
	// A try made in another world is compared with the pictures the beat sends in that world:
	// picking it moves the beat there.
	if (
		attempt.source === "generated" &&
		!sameReferences(
			attempt.references,
			referencesFor(post, beat, worldOfPick(post, beat, attempt), attempt.continuity),
		)
	) {
		return Effect.fail(
			fail(
				"conflict",
				`Attempt ${attempt.id} was made from other reference pictures than beat ${beat.index} sends now, so nothing was picked.`,
				`Pick an attempt made with beat ${beat.index}'s characters as they are (post history --post ${slug} --beat ${beat.index}), or make one with image generate.`,
			),
		);
	}
	// An older attempt doesn't record its prompt: its hash with today's style stands in for it.
	if (
		attempt.prompt === undefined &&
		attempt.source === "generated" &&
		attempt.inputHash !== imageInputHash(ctx, attempt.model, beat, attempt.seed ?? 0, [])
	) {
		return Effect.fail(
			fail(
				"conflict",
				`Attempt ${attempt.id} was made before its prompt was recorded, and doesn't match beat ${beat.index}'s prompt "${beat.prompt ?? ""}" as it is now, so nothing was picked.`,
				`Pick an attempt made from beat ${beat.index}'s prompt as it is: post history --post ${slug} --beat ${beat.index}`,
			),
		);
	}
	if (!existsSync(join(postDir(ctx, slug), attempt.file))) {
		return Effect.fail(
			fail(
				"not-found",
				`Attempt ${attempt.id}'s file ${attempt.file} is gone, so nothing was picked.`,
				`Make it again with image generate --post ${slug} --beat ${beat.index} --model ${attempt.model} --try, or pick another (post history --post ${slug}).`,
			),
		);
	}
	return Effect.void;
};

/** Fails when `attempt pick` would refuse the image attempt `id` on `post` as it is now. */
export const checkImagePick = (
	ctx: Context,
	post: Post,
	id: string,
	lines: ReadonlyArray<HistoryLine>,
): Effect.Effect<void, ShortsError> =>
	Effect.flatMap(findAttempt(lines, post.slug, id), (attempt) =>
		checkPickable(ctx, post, attempt, lines),
	);

/**
 * The world a picked image puts its beat in: the one it was made in. An imported image, or one
 * made before prompts were recorded, leaves the beat in the world it's in now.
 */
const worldOfPick = (post: Post, beat: Beat, attempt: AttemptLine): string | undefined =>
	attempt.source === "generated" && attempt.prompt !== undefined
		? attempt.world
		: worldNameOf(post, beat);

/** Whether picking `attempt` moves its beat to another world, which takes the script's approval back. */
export const pickMovesBeat = (post: Post, attempt: AttemptLine): boolean => {
	const beat = post.beats?.items.find((b) => b.index === attempt.beat);
	return beat !== undefined && worldOfPick(post, beat, attempt) !== worldNameOf(post, beat);
};

/** `beat` in `world`: its own world only when it differs from the post's. */
const inWorld = (post: Post, beat: Beat, world: string | undefined): Beat => {
	if (world === worldNameOf(post, beat)) return beat;
	const { world: _old, ...rest } = beat;
	return world === undefined || world === post.world ? rest : { ...rest, world };
};

export const attemptPick = defineOperation({
	name: "attempt_pick",
	description:
		"Make an earlier attempt the beat's image or AI clip, or the post's voice-over or music, again, and record that the user kept it. CLI only: judging them is the user's.",
	params: {
		post: p.string("Post slug"),
		attempt: p.string("The attempt's id, as post history shows it"),
	},
	output: Schema.Struct({
		/** The attempt's beat, or -1 for the post's voice-over or music. */
		beat: Schema.Int,
		attempt: Schema.String,
		file: Schema.String,
		...LengthWarningsField,
		...NextFields,
	}),
	surface: "cli-only",
	spends: false,
	perPost: ["attempt"],
	hints: { readonly: false, destructive: false, idempotent: true, openWorld: false },
	run: Effect.fn("attempt_pick")(function* (input, ctx, mode) {
		const command = `attempt pick --post ${input.post} --attempt ${input.attempt}`;
		yield* requireUser(ctx, command, undefined, { ask: false });
		// Read first outside the lock: a post that isn't there has no folder to lock.
		const before = yield* readPost(ctx, input.post);
		yield* refuseArchived(before, "attempt pick");
		const chosen = yield* findAttempt(
			yield* readHistory(ctx, input.post),
			input.post,
			input.attempt,
		);
		// Asked once the attempt is found, so a mistyped id fails before the user is asked.
		yield* confirmByUser(ctx, command);
		if (chosen.job === "voice" || chosen.job === "music") {
			const post = yield* pickAudio(ctx, input.post, chosen);
			return {
				beat: -1,
				attempt: chosen.id,
				file: join(postDir(ctx, input.post), chosen.file),
				// A bed plays under the voice-over, so picking one back leaves the post's length as it was.
				...(slotOf(chosen) === "audio" ? audioLengthWarnings(post) : {}),
				...(yield* nextOf(ctx, post)),
			};
		}
		if (chosen.job === "clip") {
			const post = yield* pickClip(ctx, input.post, chosen, mode);
			const clip = post.beats?.items.find((b) => b.clip?.ai?.attempt === chosen.id)?.clip;
			return {
				beat: chosen.beat ?? -1,
				attempt: chosen.id,
				file: join(postDir(ctx, input.post), clip?.file ?? ""),
				...(yield* nextOf(ctx, post)),
			};
		}
		// Under the images lock, so no run is making this beat's image meanwhile.
		const post = yield* withImagesLock(
			ctx,
			input.post,
			"attempt pick",
			updatePost(ctx, input.post, "attempt pick", (current) =>
				Effect.gen(function* () {
					yield* refuseArchived(current, "attempt pick");
					const lines = yield* readHistory(ctx, input.post, { locked: true });
					const attempt = yield* findAttempt(lines, input.post, input.attempt);
					yield* checkPickable(ctx, current, attempt, lines);
					const beatNow = current.beats?.items.find((b) => b.index === attempt.beat);
					// A picture imported without a prompt passes the check above whatever its beat says now,
					// and would land on another passage.
					if (beatNow !== undefined && beatsCutAgain(before, current, [beatNow.index]).length > 0) {
						return yield* changedWhileAsked({
							changed: `Beat ${beatNow.index} of ${input.post} was cut again`,
							look: `See the beats as they are now with post show --post ${input.post}`,
							command,
						});
					}
					// An older attempt that passed `checkPickable` was made from the beat's prompt: the
					// image records it, so image generate keeps the pick.
					const prompt = beatNow?.prompt;
					const withPrompt =
						attempt.prompt === undefined && attempt.source === "generated" && prompt !== undefined
							? { ...attempt, prompt }
							: attempt;
					// An image made with a seed brings it back to the beat, so it counts as up to date; one
					// made in another world moves the beat there, which the user approves again.
					const next = makeCurrent(
						current,
						attempt.beat ?? -1,
						withPrompt,
						ctx.now().toISOString(),
						(beat) => {
							const seeded =
								attempt.seed === undefined || attempt.source === "imported"
									? beat
									: { ...beat, seed: attempt.seed };
							return inWorld(current, seeded, worldOfPick(current, beat, attempt));
						},
					);
					yield* AttemptHistory.use((history) =>
						history.append(postDir(ctx, input.post), [
							...next.lines,
							verdictLine(ctx, attempt, "kept"),
						]),
					);
					return markPicked(next.post, attempt.id);
				}),
			),
		);
		const beat = post.beats?.items.find((b) => b.image?.attempt === input.attempt);
		return {
			beat: beat?.index ?? -1,
			attempt: input.attempt,
			file: join(postDir(ctx, input.post), beat?.image?.file ?? ""),
			...(yield* nextOf(ctx, post)),
		};
	}),
	render: (o) =>
		[
			`${o.beat < 0 ? "The post plays" : `Beat ${o.beat} shows`} attempt ${o.attempt} again: ${o.file}`,
			...lengthWarningLines(o.lengthWarnings),
			`Next: ${o.next}`,
		].join("\n"),
});

export const attemptReject = defineOperation({
	name: "attempt_reject",
	description:
		"Record that the user rejected an attempt, and why. It changes no image. CLI only: judging the images is the user's.",
	params: {
		post: p.string("Post slug"),
		attempt: p.string("The attempt's id, as post history shows it"),
		reason: p.optional(p.string("What's wrong with it, to learn from later")),
	},
	output: Schema.Struct({
		beat: Schema.Int,
		attempt: Schema.String,
		/** The rejected attempt is still the beat's image. */
		current: Schema.Boolean,
		...NextFields,
	}),
	surface: "cli-only",
	spends: false,
	perPost: ["attempt", "reason"],
	hints: { readonly: false, destructive: false, idempotent: true, openWorld: false },
	run: Effect.fn("attempt_reject")(function* (input, ctx) {
		const command = `attempt reject --post ${input.post} --attempt ${input.attempt}`;
		yield* requireUser(ctx, command, undefined, { ask: false });
		yield* refuseArchived(yield* readPost(ctx, input.post), "attempt reject");
		// Found first outside the lock, so a mistyped id fails before the user is asked.
		yield* findAttempt(yield* readHistory(ctx, input.post), input.post, input.attempt);
		yield* confirmByUser(ctx, command);
		const { post, attempt } = yield* withPostLock(
			ctx,
			input.post,
			"attempt reject",
			Effect.gen(function* () {
				// Read again, so the result says what the post shows now, not what it did before the question.
				const current = yield* readPost(ctx, input.post);
				yield* refuseArchived(current, "attempt reject");
				const lines = yield* readHistory(ctx, input.post, { locked: true });
				const found = yield* findAttempt(lines, input.post, input.attempt);
				yield* AttemptHistory.use((history) =>
					history.append(postDir(ctx, input.post), [
						verdictLine(ctx, found, "rejected", input.reason),
					]),
				);
				return { post: current, attempt: found };
			}),
		);
		const beat = post.beats?.items.find((b) => b.index === attempt.beat);
		return {
			beat: attempt.beat ?? -1,
			attempt: attempt.id,
			current: beat?.image?.attempt === attempt.id || beat?.clip?.ai?.attempt === attempt.id,
			...(yield* nextOf(ctx, post)),
		};
	}),
	render: (o) =>
		[
			`Rejected attempt ${o.attempt} of beat ${o.beat}.`,
			...(o.current
				? [
						`It's still beat ${o.beat}'s image: pick another (attempt pick) or make a new one (image generate --reroll).`,
					]
				: []),
			`Next: ${o.next}`,
		].join("\n"),
});

const RecordRow = Schema.Struct({
	job: Schema.String,
	/** With `by: model`. */
	model: Schema.optionalKey(Schema.String),
	/** With `by: world`: the world, `none` for images made in none. */
	world: Schema.optionalKey(Schema.String),
	attempts: Schema.Int,
	kept: Schema.Int,
	spentUsd: Schema.Finite,
	/** Spent per kept attempt; none while nothing was kept. */
	usdPerKept: Schema.optionalKey(Schema.Finite),
	/** Attempts made before history was kept, whose cost isn't known and isn't in `spentUsd`. */
	unknownCost: Schema.Int,
	/** Attempts paid through the user's own plan elsewhere (Midjourney), outside the caps. */
	billedByPlan: Schema.optionalKey(Schema.Int),
});

export const attemptReport = defineOperation({
	name: "attempt_report",
	description:
		"Per job and model, or per world for images: how many attempts were made, how many the user kept (picked, or in a draft they approved), what was spent and what each kept one cost. Across every post, or the posts and experiment given.",
	params: {
		by: p.optional(
			p.literals(
				["model", "world"],
				"What to group attempts by: model (default), or world for images",
			),
		),
		post: p.optional(p.string("Only these posts, comma-separated slugs")),
		experiment: p.optional(p.string("Only the attempts tagged with this experiment")),
	},
	output: Schema.Struct({
		by: Schema.Literals(["model", "world"]),
		experiment: Schema.optionalKey(Schema.String),
		rows: Schema.Array(RecordRow),
		/** Posts whose post.json or history.jsonl can't be read, left out of the counts. */
		unreadable: Schema.Array(
			Schema.Struct({ slug: Schema.String, message: Schema.String, fix: Schema.String }),
		),
	}),
	surface: "cli-and-mcp",
	spends: false,
	hints: { readonly: true, destructive: false, idempotent: true, openWorld: false },
	run: Effect.fn("attempt_report")(function* (input, ctx) {
		const onlySlugs =
			input.post === undefined
				? undefined
				: new Set(input.post.split(",").map((slug) => slug.trim()));
		const { posts, unreadable } = yield* readPosts(ctx);
		// Archived posts count too: that's where most finished comparisons are.
		const chosen = posts.filter(({ slug }) => onlySlugs === undefined || onlySlugs.has(slug));
		const [histories, broken] = yield* Effect.partition(chosen, ({ slug, post }) =>
			readHistory(ctx, slug).pipe(
				Effect.map((lines) => ({ post, lines })),
				Effect.mapError((error) => ({ slug, error })),
			),
		);
		const known = new Set([...posts, ...unreadable].map(({ slug }) => slug));
		const missing = [...(onlySlugs ?? [])].find((slug) => !known.has(slug));
		// A post asked for by name that isn't there fails as any command on it does, naming the one meant.
		if (missing !== undefined) yield* readPost(ctx, missing);
		const by = input.by ?? "model";
		const rows = recordsBy(by, histories, input.experiment).map((record) => ({
			...record,
			spentUsd: roundUsd(record.spentUsd),
			// A plan's images have no price each, so a cost per kept one would read as free.
			...(record.kept === 0 || record.billedByPlan === record.attempts
				? {}
				: { usdPerKept: roundUsd(record.spentUsd / record.kept) }),
		}));
		return {
			by,
			...(input.experiment === undefined ? {} : { experiment: input.experiment }),
			rows,
			unreadable: [...unreadable, ...broken]
				.filter(({ slug }) => onlySlugs === undefined || onlySlugs.has(slug))
				.map(({ slug, error }) => ({ slug, message: error.message, fix: error.fix })),
		};
	}),
	render: (o) => {
		const head =
			o.experiment === undefined ? `Attempts by ${o.by}` : `Experiment ${o.experiment}, by ${o.by}`;
		const rows = o.rows.map((row) =>
			[
				`  ${row.job} ${row.model ?? `world ${row.world ?? "none"}`}: ${row.attempts} made, ${row.kept} kept, `,
				row.billedByPlan === row.attempts
					? "billed by your own plan, outside the caps"
					: `${usd(row.spentUsd)} spent`,
				row.billedByPlan === undefined || row.billedByPlan === row.attempts
					? ""
					: ` (${row.billedByPlan} billed by your own plan)`,
				row.usdPerKept === undefined ? "" : `, ${usd(row.usdPerKept)} per kept`,
				row.unknownCost === 0 ? "" : ` (${row.unknownCost} of unknown cost)`,
			].join(""),
		);
		const broken = o.unreadable.map(
			({ slug, message, fix }) => `  ✗ ${slug}: ${message.split("\n")[0]}\n    → ${fix}`,
		);
		return [
			head,
			...(rows.length === 0 ? ["  No attempts recorded yet."] : rows),
			...(broken.length === 0 ? [] : ["Left out, can't be read:", ...broken]),
		].join("\n");
	},
});
