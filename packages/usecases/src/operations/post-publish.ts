// post finalize and post publish: the final video, checked against each platform it is for, and
// where it, or the post's carousel, went live. Publishing owns both: they are what leaves the studio.

import { randomUUID } from "node:crypto";
import { copyFileSync, rmSync } from "node:fs";
import { extname, join } from "node:path";
import {
	agentStep,
	definedArgs,
	fail,
	fileHash,
	fileStep,
	inputFile,
	MediaTools,
	type NextStep,
	RELATIVE_PATH,
	type ShortsError,
	userStep,
} from "@shorts-studio/kernel";
import type { Context } from "@shorts-studio/manifest";
import {
	AiLabel,
	aiPartsOf,
	CarouselPlatform,
	currentReview,
	defineOperation,
	describeAiParts,
	freshnessOf,
	hasAiParts,
	type InputOf,
	isCarouselOnly,
	needsLabel,
	OutboxField,
	outboxWarningLines,
	Platform,
	type Post,
	Publishable,
	type PublishedCarousel,
	type PublishedEntry,
	p,
	pageFirst,
	postDir,
	publishedCarouselOn,
	readPost,
	refuseArchived,
	slidesByAi,
	soundOfFinal,
	syncOutbox,
	updatePost,
} from "@shorts-studio/manifest";
import { Effect, Schema } from "effect";
import { carouselFor, recordedStatusOf } from "../carousel-checks.ts";
import { platformSteps } from "../carousel-steps.ts";
import { LengthWarningsField, lengthWarningLines, postLengthWarnings } from "../length-warnings.ts";
import { NextFields, nextOf, nextText, refuseUnapproved } from "./post.ts";

/** The video's platform may be recorded for an approved draft, a final video, or a post already published. */
export const publishable = (post: Post): boolean =>
	(post.published ?? []).length > 0 ||
	post.final !== undefined ||
	currentReview(post)?.decision === "approve";

/**
 * Why the post no longer allows `command`, checked again under its lock: another command may have
 * archived it, or a new render dropped its review, after the first read.
 */
export const changedMeanwhile = (
	post: Post,
	command: string,
	allowed: (post: Post) => boolean,
): ShortsError | undefined => {
	if (post.archivedAt !== undefined) {
		return fail(
			"conflict",
			`${post.slug} was archived while ${command} ran, so nothing was recorded.`,
			"An archived post no longer changes.",
		);
	}
	return allowed(post)
		? undefined
		: fail(
				"conflict",
				`${post.slug} changed while ${command} ran, so nothing was recorded.`,
				`Show what it needs now with: post show --post ${post.slug}`,
			);
};

export const postFinalize = defineOperation({
	name: "post_finalize",
	description:
		"Record the finished video (usually exported from CapCut) as the post's final.mp4. The draft should be approved first. Warns (lengthWarnings) when it runs past a platform's limit.",
	params: {
		post: p.string("Post slug"),
		file: p.string(`Path to the finished video; ${RELATIVE_PATH}`),
	},
	output: Schema.Struct({
		file: Schema.String,
		durationSec: Schema.Finite,
		...LengthWarningsField,
		...OutboxField,
		...NextFields,
	}),
	surface: "cli-and-mcp",
	spends: false,
	perPost: ["file"],
	hints: { readonly: false, destructive: false, idempotent: true, openWorld: false },
	needsFullSlug: (_, post) =>
		post.final === undefined ? undefined : "it already has a final video",
	run: Effect.fn("post_finalize")(function* (input, ctx) {
		const source = yield* inputFile(
			input.file,
			"Export the video from CapCut first, then pass its path.",
		);
		const before = yield* readPost(ctx, input.post);
		yield* refuseArchived(before, "post finalize");
		const platforms = (before.published ?? []).map((entry) => entry.platform);
		if (platforms.length > 0) {
			return yield* fail(
				"conflict",
				`${input.post} is already published on ${platforms.join(", ")}, so its final video stays as it is.`,
				`Record another platform with: post publish --post ${input.post} --platform <platform> --url <url>`,
			);
		}
		// A final video replaces the one before; the first needs the user's approval.
		if (before.final === undefined) yield* refuseUnapproved(ctx, before, "post finalize");
		const finalizable = (post: Post) =>
			(post.published ?? []).length === 0 &&
			(post.final !== undefined || currentReview(post)?.decision === "approve");
		const file = `final${extname(source) || ".mp4"}`;
		const target = join(postDir(ctx, input.post), file);
		// A copy of its own, which takes the final file's place together with its record, so a
		// refused, failed or stopped finalize leaves the final file matching post.json.
		const staged = `${target}.${randomUUID()}.tmp`;
		const media = yield* MediaTools;
		const durationSec = yield* media.duration(source);
		const post = yield* Effect.gen(function* () {
			yield* fileStep(
				() => copyFileSync(source, staged),
				`Check that ${target} can be written, then run it again.`,
			);
			const hash = yield* fileHash(staged);
			return yield* updatePost(
				ctx,
				input.post,
				"post finalize",
				(current) => {
					const changed = changedMeanwhile(current, "post finalize", finalizable);
					if (changed !== undefined) return Effect.fail(changed);
					const sound = soundOfFinal(current, hash);
					return Effect.succeed({
						...current,
						final: {
							file,
							hash,
							at: ctx.now().toISOString(),
							durationSec,
							...(sound === undefined ? {} : { sound }),
						},
					});
				},
				[{ staged, file: target }],
			);
		}).pipe(Effect.ensuring(Effect.sync(() => rmSync(staged, { force: true }))));
		return {
			file: target,
			durationSec,
			...postLengthWarnings(post),
			...(yield* syncOutbox(ctx, input.post, "post finalize")),
			...(yield* nextOf(ctx, post)),
		};
	}),
	render: (o) =>
		[
			`Final video saved: ${o.file} (${o.durationSec.toFixed(1)} s)`,
			...lengthWarningLines(o.lengthWarnings),
			...outboxWarningLines(o.outboxWarning),
			`Next: ${o.next}`,
		].join("\n"),
});

/** An http or https address with a host: `https://` alone isn't one. */
export const isAddress = (text: string): boolean => {
	const url = URL.parse(text);
	return (
		url !== null && (url.protocol === "https:" || url.protocol === "http:") && url.hostname !== ""
	);
};

export const publishParams = {
	post: p.string("Post slug"),
	platform: p.literals(Platform.literals, "Where it was published"),
	what: p.optional(
		p.literals(
			Publishable.literals,
			"What went up there: the post's video or its carousel. Needed when it could be either",
		),
	),
	url: p.string("The post's public URL"),
	aiLabel: p.optional(
		p.literals(
			AiLabel.literals,
			"Whether the user turned on the platform's AI label: on or off. Needed when the video has parts made by AI, or when AI made a slide's picture or nobody said",
		),
	),
};
type PublishInput = InputOf<typeof publishParams>;

const isCarouselPlatform = Schema.is(CarouselPlatform);

/** The same `post_publish` call for `what`, complete: the label is the user's answer, when it's due. */
const publishAs = (
	post: Post,
	input: PublishInput,
	what: Publishable,
	options?: { or?: boolean },
): NextStep => {
	const labelDue =
		what === "video"
			? hasAiParts(aiPartsOf(post))
			: needsLabel(slidesByAi(post)) && publishedCarouselOn(post, input.platform) === undefined;
	return agentStep(
		"post_publish",
		definedArgs({
			post: input.post,
			platform: input.platform,
			what,
			url: input.url,
			aiLabel: input.aiLabel ?? (labelDue ? "<on|off>" : undefined),
		}),
		{
			note: `if it was the ${what}${input.aiLabel === undefined && labelDue ? "; ask the user too whether they turned the platform's AI label on" : ""}`,
			...options,
		},
	);
};

/**
 * Whether what went up on `platform` may have been the carousel: it's recorded there, or the user
 * approved the slides. Of an earlier render too, since slides may change between the upload and
 * this.
 */
const mayBeCarousel = (post: Post, platform: CarouselPlatform): boolean =>
	publishedCarouselOn(post, platform) !== undefined ||
	post.carousel?.[platform]?.review?.decision === "approve";

/** Asks the user which one they posted, with the calls this post would take. */
const askWhich = (post: Post, input: PublishInput, platform: CarouselPlatform): ShortsError => {
	const ask = `ask the user which one they posted on ${platform}: the video or the carousel`;
	const carousel = slidesReady(platform)(post)
		? publishAs(post, input, "carousel")
		: agentStep(
				"post_show",
				{ post: post.slug },
				{
					note: "if it was the carousel: its slides changed since the user approved them, so follow its steps to have them approved again",
				},
			);
	const video = publishable(post) ? [publishAs(post, input, "video", { or: true })] : [];
	return fail(
		"usage",
		`${post.slug} has a video and a carousel, and either could be what went up on ${platform}. Nothing was recorded.`,
		`First ${ask}. ${[carousel, ...video].map((step) => `${step.note}, run: ${step.cli}`).join(". Or ")}`,
		[userStep(undefined, ask), carousel, ...video],
	);
};

/** Which of the two went up; a carousel only goes on some platforms, so it carries a checked one. */
type Posted =
	| { readonly what: "video" }
	| { readonly what: "carousel"; readonly platform: CarouselPlatform };

const postedOf = Effect.fnUntraced(function* (
	post: Post,
	input: PublishInput,
): Effect.fn.Return<Posted, ShortsError> {
	const { platform } = input;
	if (isCarouselOnly(post) && input.what === "video") {
		return yield* fail(
			"usage",
			`${post.slug} is only a carousel, so it has no video to record. Nothing was recorded.`,
			"Record the carousel with --what carousel, once its slides are approved.",
			// Only a call that would go through; otherwise the post's own steps lead there.
			isCarouselPlatform(platform) && slidesReady(platform)(post)
				? [publishAs(post, input, "carousel")]
				: [agentStep("post_show", { post: post.slug })],
		);
	}
	if (input.what === "carousel" || isCarouselOnly(post)) {
		if (!isCarouselPlatform(platform)) {
			return yield* fail(
				"usage",
				`A carousel is recorded on ${CarouselPlatform.literals.join(" or ")}, not ${platform}. Nothing was recorded.`,
				`Pass --platform ${CarouselPlatform.literals.join(" or ")}.`,
			);
		}
		return { what: "carousel", platform };
	}
	if (input.what === undefined && isCarouselPlatform(platform) && mayBeCarousel(post, platform)) {
		return yield* askWhich(post, input, platform);
	}
	return { what: "video" };
});

/**
 * Why the video can't be recorded as published yet: it has parts AI made and no AI label decision.
 * Turning the label on is the user's act in the platform's app, so the agent asks them.
 */
export const missingAiLabel = (post: Post, input: PublishInput): ShortsError | undefined => {
	const parts = aiPartsOf(post);
	if (input.aiLabel !== undefined || !hasAiParts(parts)) return undefined;
	const ask = `ask the user whether they turned on ${input.platform}'s AI label when they uploaded`;
	const publish = agentStep(
		"post_publish",
		definedArgs({
			post: input.post,
			platform: input.platform,
			what: input.what,
			url: input.url,
			aiLabel: "<on|off>",
		}),
	);
	return fail(
		"usage",
		`${input.post} has parts made by AI (${describeAiParts(parts)}), so recording it as published needs --ai-label on|off. Nothing was recorded.`,
		`First ${ask}, then run: ${publish.cli}`,
		[userStep(undefined, ask), publish],
	);
};

/** A carousel may be recorded once its slides are approved as they are, or when it is already. */
const slidesReady =
	(platform: CarouselPlatform) =>
	(post: Post): boolean =>
		publishedCarouselOn(post, platform) !== undefined ||
		(post.carousel !== undefined && recordedStatusOf(post.carousel, platform) === "approved");

/** Fails while `platform`'s slides aren't approved as they are now, with that platform's steps. */
const refuseUnapprovedSlides = Effect.fnUntraced(function* (
	ctx: Context,
	post: Post,
	platform: CarouselPlatform,
) {
	if (slidesReady(platform)(post)) return;
	const carousel = yield* carouselFor(post, platform);
	const status = recordedStatusOf(carousel, platform);
	// As `post show` works them out, so both send the agent the same way.
	const fresh = (yield* freshnessOf(ctx, post)).carousel[platform];
	const steps = yield* pageFirst(ctx, post, platformSteps(post, carousel, platform, fresh));
	const waitsForUser = status === "rendered" || status === "rejected";
	const why = {
		written: "have to be rendered and approved first",
		rendered: "wait for the user's review",
		"needs-fix": "need the fixes the user asked for",
		rejected: "were rejected by the user",
		approved: "are approved",
	}[status];
	return yield* fail(
		waitsForUser ? "needs-approval" : "conflict",
		`${post.slug}'s ${platform} slides ${why}, so nothing was recorded.`,
		nextText(steps),
		steps,
	);
});

/** `[1]` → "slide 1"; `[1, 3]` → "slides 1, 3". */
const slidesNamed = (slides: ReadonlyArray<number>): string =>
	`slide${slides.length === 1 ? "" : "s"} ${slides.join(", ")}`;

/**
 * Why the carousel can't be recorded as published yet: nobody gave the AI label decision its
 * pictures need. One question covers them all, those nobody said who made included.
 */
const missingSlidesLabel = (
	post: Post,
	input: PublishInput,
	platform: CarouselPlatform,
): ShortsError | undefined => {
	// A corrected address says nothing new of the pictures, and the slides may have changed since.
	if (input.aiLabel !== undefined || publishedCarouselOn(post, platform) !== undefined) {
		return undefined;
	}
	const slides = slidesByAi(post);
	if (!needsLabel(slides)) return undefined;
	const { made, unknown } = slides;
	const ask =
		made.length > 0
			? `ask the user whether they turned on ${platform}'s AI label when they uploaded`
			: `ask the user, once for all the pictures: did AI make any of them, and if so, did they turn on ${platform}'s AI label when they uploaded? It's off when AI made none`;
	const why = [
		...(made.length === 0 ? [] : [`AI made the picture on ${slidesNamed(made)}`]),
		...(unknown.length === 0 ? [] : [`nobody said whether it did on ${slidesNamed(unknown)}`]),
	].join(", and ");
	const publish = agentStep("post_publish", {
		post: post.slug,
		platform,
		what: "carousel",
		url: input.url,
		aiLabel: "<on|off>",
	});
	return fail(
		"usage",
		`Recording ${post.slug}'s carousel needs --ai-label on|off: ${why}. Nothing was recorded.`,
		`First ${ask}. Then run: ${publish.cli}`,
		[userStep(undefined, ask), publish],
	);
};

/** `entries` with `entry` in place of the one on its platform. */
const withEntry = <E extends PublishedEntry>(
	entries: ReadonlyArray<E> | undefined,
	entry: E,
): ReadonlyArray<E> => [
	...(entries ?? []).filter((other) => other.platform !== entry.platform),
	entry,
];

const withVideo = (ctx: Context, post: Post, input: PublishInput): Post => {
	// Recorded again, say for a corrected URL: it keeps the day it went up, and so the age of
	// its readings.
	const earlier = post.published?.find((entry) => entry.platform === input.platform);
	const entry = {
		platform: input.platform,
		url: input.url,
		at: earlier?.at ?? ctx.now().toISOString(),
		...(input.aiLabel === undefined ? {} : { aiLabel: input.aiLabel }),
		...(earlier?.stats === undefined ? {} : { stats: earlier.stats }),
	};
	return { ...post, published: withEntry(post.published, entry) };
};

const withCarousel = (
	ctx: Context,
	post: Post,
	input: PublishInput,
	platform: CarouselPlatform,
): Post => {
	const label = input.aiLabel === undefined ? {} : { aiLabel: input.aiLabel };
	// Recorded again, it keeps what went up then: the slides may have changed since.
	const earlier = publishedCarouselOn(post, platform);
	const entry: PublishedCarousel =
		earlier === undefined
			? {
					platform,
					url: input.url,
					at: ctx.now().toISOString(),
					...label,
					render: post.carousel?.[platform]?.render?.id ?? "",
					slides: post.carousel?.slides.length ?? 0,
					hook: post.carousel?.slides[0]?.title ?? "",
				}
			: { ...earlier, url: input.url, ...label };
	return { ...post, publishedCarousels: withEntry(post.publishedCarousels, entry) };
};

export const postPublish = defineOperation({
	name: "post_publish",
	description:
		"Record where the post's video or its carousel was published (platform and URL). Run once per platform, and once for each of them on the same one. When a post has both and what is left out, it asks which one: it's the user's answer. A carousel needs its slides approved for that platform. Parts made by AI also need aiLabel: whether the user turned on the platform's AI label when they uploaded. That's the user's answer too, so ask them; shorts-studio never sets the label.",
	params: publishParams,
	output: Schema.Struct({
		what: Publishable,
		/** Where it's up, this platform included. */
		platforms: Schema.Array(Platform),
		...NextFields,
	}),
	surface: "cli-and-mcp",
	spends: false,
	perPost: ["url", "aiLabel"],
	hints: { readonly: false, destructive: false, idempotent: true, openWorld: false },
	needsFullSlug: () => "a publication can't be taken off a post once recorded",
	run: Effect.fn("post_publish")(function* (input, ctx) {
		if (!isAddress(input.url)) {
			return yield* fail(
				"usage",
				`"${input.url}" isn't a full web address.`,
				"Pass the post's full address, e.g. https://www.instagram.com/p/<id>/.",
			);
		}
		const before = yield* readPost(ctx, input.post);
		yield* refuseArchived(before, "post publish");
		const posted = yield* postedOf(before, input);
		if (posted.what === "carousel") {
			yield* refuseUnapprovedSlides(ctx, before, posted.platform);
		} else if (!publishable(before)) {
			// An approved draft may be published as it is; a final video, or a platform already
			// recorded, passed that check before.
			yield* refuseUnapproved(ctx, before, "post publish");
		}
		const allowed = posted.what === "carousel" ? slidesReady(posted.platform) : publishable;
		const post = yield* updatePost(ctx, input.post, "post publish", (current) => {
			const refused =
				changedMeanwhile(current, "post publish", allowed) ??
				(posted.what === "carousel"
					? missingSlidesLabel(current, input, posted.platform)
					: missingAiLabel(current, input));
			if (refused !== undefined) return Effect.fail(refused);
			return Effect.succeed(
				posted.what === "carousel"
					? withCarousel(ctx, current, input, posted.platform)
					: withVideo(ctx, current, input),
			);
		});
		const entries = posted.what === "carousel" ? post.publishedCarousels : post.published;
		return {
			what: posted.what,
			platforms: (entries ?? []).map((entry) => entry.platform),
			...(yield* nextOf(ctx, post)),
		};
	}),
	render: (o) =>
		`${o.what === "carousel" ? "Carousel published" : "Published"} on: ${o.platforms.join(", ")}.\nNext: ${o.next}`,
});
