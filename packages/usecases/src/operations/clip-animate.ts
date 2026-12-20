// `clip animate`: one beat's image turned into an AI clip, for a beat the user marked in review.
// The clip goes in the beat's clip slot like an imported one, with origin `ai` and no sound, so
// drafts, previews and the CapCut export need nothing new.
//
// It's paid like an image: reserved first, the provider's request saved on the beat before
// waiting (`clipRequest`), fetched, kept as an attempt, settled. The request stays on the beat
// until its clip is on the beat, so a run cut short at any point is finished later at no cost.
// The paid part holds the post's images lock; converting the video afterwards holds its render
// lock and a render slot, like `clip import`: the two are never held at once.

import { existsSync, renameSync, rmSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { aiClipFit, lengthFor } from "@shorts-studio/domain/clip";
import {
	fail,
	failBecause,
	ProviderFailed,
	RequestEnded,
	RequestGone,
	type ShortsError,
} from "@shorts-studio/domain/errors";
import type { AiClip, BeatClip } from "@shorts-studio/domain/manifest/clip";
import { FRAME, framesOf } from "@shorts-studio/domain/manifest/numbers";
import {
	type Beat,
	type ClipRequest,
	isMarked,
	mapBeats,
	type Post,
	savedMediaOf,
} from "@shorts-studio/domain/post";
import { CENTRE } from "@shorts-studio/domain/render/numbers";
import { Effect, Schema, Struct } from "effect";
import { ClipTools } from "../clip-tools.ts";
import type { Context } from "../context.ts";
import { ensureDir, fileHash, fileStep, hashOf } from "../files.ts";
import { attemptIdOf, clipAttemptFile, recordAttempt } from "../history.ts";
import { requireKey } from "../inputs.ts";
import {
	Budget,
	budgetFor,
	budgetLine,
	release,
	releaseIfNothingBilled,
	reserve,
	settingsRefusal,
	settle,
} from "../ledger.ts";
import { fetchClipCommand } from "../manifest/clip-requests.ts";
import { chooseModel, costOf, type NamedModel } from "../models.ts";
import { roundUsd, usd } from "../money.ts";
import { defineOperation, p, type RunMode } from "../operation.ts";
import { sendUninterrupted, withSubmitDeadline } from "../paid-request.ts";
import { postDir, readPost, refuseArchived, updatePost, withImagesLock } from "../post-store.ts";
import { ClipMaker, type ClipMedia } from "../render/ports.ts";
import { type InRenderSlot, withRender, withRequestSlot } from "../slots.ts";
import { agentStep, cliOf, userStep } from "../steps.ts";
import { beatOf, CLIPS_DIR, ensureWorkingCopy, workingCopyOf } from "./clip.ts";
import { fetchSavedFix, withCommand } from "./image-requests.ts";
import { NextFields, nextAfterDryRun, nextOf } from "./post.ts";

type Maker = ClipMaker["Service"];

/**
 * What a run does with the beat: send a new request, fetch its saved one, convert a video already
 * fetched, or nothing, since its clip is already made from these inputs.
 */
const Action = Schema.Literals(["generate", "resume", "convert", "skip"]);
type Action = typeof Action.Type;

/** The beat's image, as a new request sends it and its clip records it. */
type BeatImage = NonNullable<Beat["image"]>;

/** What a run does with the beat. Only a new request needs the beat's image. */
type Plan = {
	readonly beat: Beat;
	readonly model: NamedModel;
	readonly seconds: number;
	readonly prompt: string;
	readonly inputHash: string;
} & (
	| { readonly action: "generate"; readonly image: BeatImage }
	| { readonly action: Exclude<Action, "generate"> }
);

const secondsText = (s: number): string => `${Number(s.toFixed(2))} s`;

/** Only a new request is paid for: fetching a saved one or converting a video is free. */
const pays = (plan: Plan): boolean => plan.action === "generate";

/** Whether the run talks to the provider, and so needs its key. */
const callsProvider = (plan: Plan): boolean =>
	plan.action === "generate" || plan.action === "resume";

const estimateOf = (plan: Plan): number =>
	pays(plan) ? roundUsd(costOf(plan.model, plan.seconds).usd) : 0;

/** Fails unless the user marked `beat` in review, by its frames as it's cut now. */
const checkMarked = (post: Post, beat: Beat): Effect.Effect<void, ShortsError> =>
	isMarked(post, beat)
		? Effect.void
		: Effect.fail(
				fail(
					"needs-approval",
					`The user hasn't marked beat ${beat.index} for animation in review (or it was cut differently since), so nothing was spent.`,
					`Ask the user to mark it when they review the draft: post review --post ${post.slug} --decision <decision> --animate ${beat.index}`,
					[
						userStep(
							`post review --post ${post.slug} --decision <decision> --animate ${beat.index}`,
						),
					],
				),
			);

/** Fails unless `beat` shows an image of its own, fetched and on disk, to animate. */
const checkImage = (
	ctx: Context,
	post: Post,
	beat: Beat,
): Effect.Effect<BeatImage, ShortsError> => {
	if (beat.clip !== undefined && beat.clip.ai === undefined) {
		return Effect.fail(
			fail(
				"conflict",
				`Beat ${beat.index} shows a video of its own (${beat.clip.source}), so it wasn't animated.`,
				`To animate its image instead, take that video off first: clip remove --post ${post.slug} --beat ${beat.index}`,
			),
		);
	}
	if (beat.pending !== undefined) {
		const fetch = fetchSavedFix(ctx, post, [beat]);
		return Effect.fail(
			fail(
				"stale",
				`Beat ${beat.index}'s image has a request in flight, so it isn't the image the user reviewed.`,
				`Run ${fetch.cli} first: it ${fetch.what}.`,
			),
		);
	}
	const image = beat.image;
	if (image === undefined || !existsSync(join(postDir(ctx, post.slug), image.file))) {
		return Effect.fail(
			fail(
				"not-found",
				`Beat ${beat.index} has no image to animate.`,
				`Make it first: image generate --post ${post.slug} --beat ${beat.index} --dry-run`,
			),
		);
	}
	return Effect.succeed(image);
};

/** The model's shortest length that covers the beat, or a refusal naming the longest. */
const lengthOf = (model: NamedModel, beat: Beat): Effect.Effect<number, ShortsError> => {
	const lengths = model.clip?.lengths ?? [];
	const length = lengthFor(lengths, beat);
	if (length !== undefined) return Effect.succeed(length);
	return Effect.fail(
		fail(
			"usage",
			`Beat ${beat.index} lasts ${secondsText(framesOf(beat) / FRAME.fps)}, and ${model.name}'s longest clip is ${Math.max(0, ...lengths)} s, so nothing was spent.`,
			"Choose a model that makes longer clips (models list), or cut the beats so this one is shorter (beat plan).",
		),
	);
};

/** What a clip is made from: the image, the model, the motion and the length. */
const clipInputHash = (image: string, model: string, prompt: string, length: number) =>
	hashOf("clip", image, model, prompt, length);

/** What the run does with the beat, after checking it may be animated at all. */
const planFor = Effect.fnUntraced(function* (
	ctx: Context,
	post: Post,
	beat: Beat,
	model: NamedModel,
	input: { readonly prompt?: string | undefined; readonly reroll: boolean },
) {
	// A saved request is paid for: it's finished with the model and motion it was sent with.
	const saved = beat.clipRequest;
	if (saved !== undefined) {
		return {
			beat,
			model: { ...model, name: saved.model },
			seconds: saved.askedSec,
			prompt: saved.prompt,
			inputHash: saved.inputHash,
			action: saved.attempt === undefined ? "resume" : "convert",
		} satisfies Plan;
	}
	yield* checkMarked(post, beat);
	const image = yield* checkImage(ctx, post, beat);
	const prompt = input.prompt?.trim() ?? "";
	if (prompt === "") {
		return yield* fail(
			"usage",
			"No motion given.",
			'Say how the shot should move with --prompt, e.g. --prompt "slow push in, hair moving in the wind".',
		);
	}
	const length = yield* lengthOf(model, beat);
	const inputHash = clipInputHash(image.hash, model.name, prompt, length);
	const alreadyMade =
		beat.clip?.ai?.inputHash === inputHash &&
		existsSync(join(postDir(ctx, post.slug), beat.clip.file));
	const planned = { beat, model, seconds: length, prompt, inputHash };
	return alreadyMade && !input.reroll
		? ({ ...planned, action: "skip" } satisfies Plan)
		: ({ ...planned, action: "generate", image } satisfies Plan);
});

/**
 * Fails before anything changes when the real run can't go ahead: a setting that can't be used,
 * only when it would pay; a missing key, only when it would send or fetch; and, without the CLI's
 * `--yes`, a run that turned out to cost money.
 */
const checkCanRun = Effect.fnUntraced(function* (
	ctx: Context,
	maker: Maker,
	plan: Plan,
	mode: RunMode,
) {
	if (pays(plan)) {
		const refusal = settingsRefusal(ctx);
		if (refusal !== undefined) return yield* refusal;
	}
	if (callsProvider(plan)) {
		yield* Effect.forEach(maker.keys, (key) => requireKey(ctx, key), { discard: true });
	}
	if (pays(plan) && !mode.confirmed) {
		return yield* fail(
			"needs-confirmation",
			`Beat ${plan.beat.index} now needs a new clip, which costs money; nothing was spent.`,
			"Run the same command again to see the estimate; if it fits, run it with --yes.",
		);
	}
});

/** The run of this command that sends a new request, as the user confirms it. */
const againWithYes = (slug: string, plan: Plan): string =>
	cliOf("clip_animate", {
		post: slug,
		beat: plan.beat.index,
		model: plan.model.name,
		prompt: plan.prompt,
		yes: true,
	});

/** Reserves the length asked for, sends the request and saves it on the beat, uninterrupted. */
const sendClipRequest = Effect.fnUntraced(function* (
	ctx: Context,
	maker: Maker,
	slug: string,
	plan: Plan & { readonly action: "generate" },
) {
	const { beat, model, image } = plan;
	const dir = postDir(ctx, slug);
	const still = join(dir, CLIPS_DIR, `still-beat-${beat.index}.jpg`);
	yield* ensureDir(join(dir, CLIPS_DIR));
	yield* (yield* ClipTools).still(join(dir, image.file), still);
	const cost = costOf(model, plan.seconds);
	const sent = sendUninterrupted(
		ctx,
		`beat ${beat.index}`,
		Effect.gen(function* () {
			const ledgerId = yield* reserve(ctx, {
				...cost,
				post: slug,
				note: `clip, beat ${beat.index}`,
			});
			const submitted = yield* withSubmitDeadline(
				maker.submit(model, { image: still, prompt: plan.prompt, seconds: plan.seconds }),
				{ what: `beat ${beat.index}'s clip request`, again: againWithYes(slug, plan) },
			).pipe(Effect.tapError((error) => releaseIfNothingBilled(ctx, ledgerId, error)));
			const request: ClipRequest = {
				provider: maker.provider,
				model: model.name,
				...submitted,
				ledgerId,
				usd: cost.usd,
				prompt: plan.prompt,
				image: image.hash,
				askedSec: plan.seconds,
				inputHash: plan.inputHash,
			};
			yield* updatePost(ctx, slug, "clip animate", (post) =>
				Effect.succeed(
					mapBeats(post, (b) => (b.index === beat.index ? { ...b, clipRequest: request } : b)),
				),
			);
			ctx.log(`beat ${beat.index}: submitted clip request ${submitted.requestId}`);
			return request;
		}),
	);
	// The still is only for sending: the beat's image is the record of what was animated.
	return yield* sent.pipe(Effect.ensuring(Effect.sync(() => rmSync(still, { force: true }))));
});

const withoutClipRequest = (beat: Beat): Beat => Struct.omit(beat, ["clipRequest"]);

/**
 * Fetches a saved request's video into a file of its own, records it as an attempt and marks the
 * request fetched, in one write, then settles it. Only converting is left after that. Where the
 * video is gets saved with the request first, so a download cut short is fetched from there.
 */
const fetchClip = Effect.fnUntraced(function* (
	ctx: Context,
	maker: Maker,
	slug: string,
	index: number,
	request: ClipRequest,
) {
	const again = fetchClipCommand(slug, index);
	const sendAgain = cliOf("clip_animate", {
		post: slug,
		beat: index,
		model: request.model,
		prompt: request.prompt,
	});
	const withoutRequest = updatePost(ctx, slug, "clip animate", (post) =>
		Effect.succeed(mapBeats(post, (b) => (b.index === index ? withoutClipRequest(b) : b))),
	);
	const saveMedia = (media: ClipMedia) =>
		updatePost(ctx, slug, "clip animate", (post) =>
			Effect.succeed(
				mapBeats(post, (b) =>
					b.index === index && b.clipRequest?.requestId === request.requestId
						? { ...b, clipRequest: { ...b.clipRequest, media: savedMediaOf(media) } }
						: b,
				),
			),
		);
	const id = attemptIdOf(request.ledgerId);
	const file = clipAttemptFile(index, id);
	const target = join(postDir(ctx, slug), file);
	const downloading = `${target}.downloading`;
	ctx.log(`beat ${index}: fetching clip request ${request.requestId}`);
	const findMedia =
		request.media === undefined
			? maker.result(request).pipe(Effect.tap(saveMedia))
			: Effect.succeed({ url: request.media.url });
	yield* findMedia.pipe(
		Effect.flatMap((found) => maker.download(found, downloading)),
		Effect.tap(() =>
			fileStep(() => renameSync(downloading, target), `Check that ${dirname(target)} is writable.`),
		),
		Effect.ensuring(Effect.sync(() => rmSync(downloading, { force: true }))),
		Effect.catchReasons("ShortsError", {
			// The provider ended it without billing it, so it will never finish: forget it and free
			// its reservation.
			RequestEnded: (reason) =>
				release(ctx, request.ledgerId).pipe(
					Effect.andThen(withoutRequest),
					Effect.ignore,
					Effect.andThen(
						failBecause(
							new RequestEnded(withCommand(reason, `Run ${sendAgain} to send a new request.`)),
						),
					),
				),
			// It's over and may have been billed: forget it, and keep its cost counted.
			RequestGone: (reason) =>
				settle(ctx, request.ledgerId, request.requestId).pipe(
					Effect.andThen(withoutRequest),
					Effect.ignore,
					Effect.andThen(
						failBecause(
							new RequestGone(
								withCommand(reason, `Then run ${sendAgain} to send a new request: it pays again.`),
							),
						),
					),
				),
			ProviderFailed: (reason) =>
				Effect.fail(
					failBecause(
						new ProviderFailed(
							withCommand(reason, `Run ${again}: it fetches this request without paying again.`),
						),
					),
				),
		}),
	);

	yield* recordAttempt(
		ctx,
		slug,
		"clip animate",
		{
			type: "attempt",
			id,
			at: ctx.now().toISOString(),
			job: "clip",
			beat: index,
			source: "generated",
			provider: request.provider,
			model: request.model,
			prompt: request.prompt,
			image: request.image,
			seconds: request.askedSec,
			usd: request.usd,
			ledgerId: request.ledgerId,
			file,
			hash: yield* fileHash(target),
			inputHash: request.inputHash,
		},
		{
			current: false,
			change: (b) =>
				b.clipRequest === undefined ? b : { ...b, clipRequest: { ...b.clipRequest, attempt: id } },
		},
	);
	// The video is saved, so a ledger that can't be closed mustn't fail the run: an open
	// reservation counts the same amount as a settled one.
	yield* Effect.ignore(settle(ctx, request.ledgerId, request.requestId));
	ctx.log(`beat ${index}: saved ${file}`);
});

/**
 * Converts an AI clip's video (`original`, relative to the post's folder) like an imported clip,
 * inside a render slot, and says how it fills `beat`. The working copy is named by the video, so
 * converting the same one again reuses it.
 */
export const convertAiVideo = Effect.fnUntraced(function* (
	ctx: Context,
	slug: string,
	beat: Beat,
	original: string,
	inSlot: InRenderSlot,
) {
	const dir = postDir(ctx, slug);
	const tools = yield* ClipTools;
	const sourceHash = yield* fileHash(join(dir, original));
	const file = workingCopyOf(sourceHash, 0, tools.convertVersion);
	ctx.log(`Converting beat ${beat.index}'s clip…`);
	const copy = yield* inSlot(ensureWorkingCopy(dir, join(dir, original), 0, file));
	return {
		copy: { file, hash: yield* fileHash(join(dir, file)), sourceHash, frames: copy.frames },
		fit: aiClipFit(copy.frames, beat),
	};
});

/** How long a clip came back against its beat, in words. */
export const clipLengthAgainst = (frames: number, beat: Beat): string =>
	`${secondsText(frames / FRAME.fps)} long, for a beat of ${secondsText(framesOf(beat) / FRAME.fps)}`;

/** The clip as it goes on the beat, from its converted copy and what it was made from. */
export const aiBeatClip = (
	original: string,
	copy: {
		readonly file: string;
		readonly hash: string;
		readonly sourceHash: string;
		readonly frames: number;
	},
	hold: boolean,
	ai: AiClip,
): BeatClip => ({
	file: copy.file,
	hash: copy.hash,
	sourceHash: copy.sourceHash,
	source: basename(original),
	from: 0,
	frames: copy.frames,
	// Its sound, if a model made one anyway, is never played.
	hasSound: false,
	focus: CENTRE,
	sound: "mute",
	...(hold ? { hold: true } : {}),
	origin: "ai",
	ai,
});

/**
 * Converts the fetched video and puts it on the beat, under the post's render lock and a render
 * slot. Read again under the lock: another run may have finished it already.
 */
const convertAndAttach = (ctx: Context, slug: string, index: number, mode: RunMode) =>
	withRender(ctx, slug, "clip animate", mode, (inSlot) =>
		Effect.gen(function* () {
			const post = yield* readPost(ctx, slug);
			const beat = yield* beatOf(post, index);
			const request = beat.clipRequest;
			if (request?.attempt === undefined) return post;
			const attempt = request.attempt;
			const original = clipAttemptFile(index, attempt);
			const { copy, fit } = yield* convertAiVideo(ctx, slug, beat, original, inSlot);
			if (fit === "too-short") {
				// The video is kept as an attempt; leaving the request would retry the same clip.
				yield* updatePost(ctx, slug, "clip animate", (current) =>
					Effect.succeed(mapBeats(current, (b) => (b.index === index ? withoutClipRequest(b) : b))),
				);
				return yield* fail(
					"provider",
					`Beat ${index}'s clip came back ${clipLengthAgainst(copy.frames, beat)}, so it isn't on the beat. It's kept in the post's history (attempt ${attempt}).`,
					"Its cost was counted. Try a model that makes longer clips (models list), with --model, or cut the beats so this one is shorter (beat plan).",
				);
			}
			const clip = aiBeatClip(original, copy, fit === "hold", {
				provider: request.provider,
				model: request.model,
				prompt: request.prompt,
				image: request.image,
				attempt,
				askedSec: request.askedSec,
				inputHash: request.inputHash,
			});
			return yield* updatePost(ctx, slug, "clip animate", (current) =>
				Effect.succeed(
					mapBeats(current, (b) =>
						b.index === index && b.clipRequest?.attempt === attempt
							? { ...withoutClipRequest(b), clip }
							: b,
					),
				),
			);
		}),
	);

/** The real run of what a dry run planned: the same call without `dryRun`, with `--yes` if it pays. */
const realRunOf = (
	slug: string,
	input: { readonly model?: string | undefined; readonly reroll: boolean },
	plan: Plan,
) =>
	agentStep(
		"clip_animate",
		{
			post: slug,
			beat: plan.beat.index,
			...(pays(plan) ? { prompt: plan.prompt } : {}),
			...(input.model === undefined ? {} : { model: input.model }),
			...(input.reroll ? { reroll: true } : {}),
		},
		pays(plan)
			? { yes: true, note: "once the user has seen the estimate" }
			: { note: "it spends nothing" },
	);

export const clipAnimate = defineOperation({
	name: "clip_animate",
	description:
		"Turn one beat's image into an AI clip, for a beat the user marked in review (post review --animate). Asks the clip model for the shortest length it makes that covers the beat, converts the video like clip import, and puts it in the beat's clip slot, muted, with origin ai. Resumes a request already paid for at no cost. Spends money: try dryRun first.",
	params: {
		post: p.string("Post slug"),
		beat: p.int("Beat index"),
		prompt: p.optional(p.string('How the shot should move, e.g. "slow push in, hair in the wind"')),
		model: p.optional(
			p.string(
				"Clip model: one the clip provider offers or config.json adds (default: clip.model in config.json, else the provider's)",
			),
		),
		reroll: p.boolean(
			"Make another clip even when one from the same image, model and motion is on the beat",
		),
	},
	output: Schema.Struct({
		beat: Schema.Int,
		model: Schema.String,
		/** The length asked for, in seconds: what's paid for. */
		seconds: Schema.Int,
		action: Action,
		estimateUsd: Schema.Finite,
		dryRun: Schema.Boolean,
		/** On a dry run: whether the estimate fits the caps, and what's left under each. */
		budget: Schema.optionalKey(Budget),
		/** Once on the beat: whether it holds its last frame, being up to half a second short. */
		hold: Schema.optionalKey(Schema.Boolean),
		...NextFields,
	}),
	surface: "cli-and-mcp",
	spends: true,
	// With reroll, calling it twice pays twice, and an MCP client may retry an idempotent tool.
	perPost: ["beat", "prompt"],
	hints: { readonly: false, destructive: false, idempotent: false, openWorld: true },
	run: Effect.fn("clip_animate")(function* (input, ctx, mode: RunMode) {
		const maker = yield* ClipMaker;
		const model = yield* chooseModel(ctx, maker, "clip", input.model);
		const first = yield* readPost(ctx, input.post);
		yield* refuseArchived(first, "clip animate");

		const planNow = (post: Post) =>
			Effect.flatMap(beatOf(post, input.beat), (beat) => planFor(ctx, post, beat, model, input));

		if (mode.dryRun) {
			const plan = yield* planNow(first);
			const estimateUsd = estimateOf(plan);
			const budget = yield* budgetFor(
				ctx,
				{ post: first.slug, usd: estimateUsd },
				{ plannedUsd: mode.plannedUsd, keys: callsProvider(plan) ? maker.keys : [] },
			);
			return {
				beat: plan.beat.index,
				model: plan.model.name,
				seconds: plan.seconds,
				action: plan.action,
				estimateUsd,
				dryRun: true,
				budget,
				...(plan.action === "skip"
					? yield* nextOf(ctx, first)
					: nextAfterDryRun(budget, realRunOf(first.slug, input, plan))),
			};
		}

		const plan = yield* withImagesLock(
			ctx,
			input.post,
			"clip animate",
			Effect.gen(function* () {
				// Read again under the lock: another run may have sent or fetched this beat's clip.
				const plan = yield* planNow(yield* readPost(ctx, input.post));
				yield* checkCanRun(ctx, maker, plan, mode);
				const inSlot = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
					withRequestSlot(ctx, maker.provider, "clip animate", input.post, effect);
				if (plan.action === "generate") {
					yield* inSlot(
						Effect.flatMap(sendClipRequest(ctx, maker, input.post, plan), (request) =>
							fetchClip(ctx, maker, input.post, plan.beat.index, request),
						),
					);
				} else if (plan.action === "resume" && plan.beat.clipRequest !== undefined) {
					yield* inSlot(fetchClip(ctx, maker, input.post, plan.beat.index, plan.beat.clipRequest));
				}
				return plan;
			}),
		);
		const post =
			plan.action === "skip"
				? yield* readPost(ctx, input.post)
				: yield* convertAndAttach(ctx, input.post, plan.beat.index, mode);
		const clip = post.beats?.items.find((b) => b.index === plan.beat.index)?.clip;
		return {
			beat: plan.beat.index,
			model: plan.model.name,
			seconds: plan.seconds,
			action: plan.action,
			estimateUsd: estimateOf(plan),
			dryRun: false,
			...(clip?.ai === undefined ? {} : { hold: clip.hold === true }),
			...(yield* nextOf(ctx, post)),
		};
	}),
	render: (o) => {
		const cost = o.estimateUsd > 0 ? ` (~${usd(o.estimateUsd)})` : "";
		const what = {
			generate: `${o.dryRun ? "Would animate" : "Animated"} beat ${o.beat} with ${o.model}, asking for ${o.seconds} s${cost}.`,
			resume: `${o.dryRun ? "Would fetch" : "Fetched"} beat ${o.beat}'s clip already paid for, at no cost.`,
			convert: `${o.dryRun ? "Would put" : "Put"} beat ${o.beat}'s clip, already fetched, on the beat.`,
			skip: `Beat ${o.beat} already shows a clip from this image, model and motion; --reroll makes another.`,
		}[o.action];
		const hold = o.hold === true ? "\n  Note: it's a little short, so its last frame holds." : "";
		const budget = o.budget === undefined ? "" : `\n${budgetLine(o.budget)}`;
		return `${what}${hold}${budget}\nNext: ${o.next}`;
	},
});
