// post finalize and post publish: the final video, checked against each platform it is for, and
// where it went live. Publishing owns both: they are what leaves the studio.

import { randomUUID } from "node:crypto";
import { copyFileSync, renameSync, rmSync } from "node:fs";
import { extname, join } from "node:path";
import { aiPartsOf, describeAiParts, hasAiParts } from "@shorts-studio/domain/ai-parts";
import { AiLabel, currentReview, Platform, type Post } from "@shorts-studio/domain/post";
import {
	agentStep,
	fail,
	fileHash,
	fileStep,
	inputFile,
	MediaTools,
	RELATIVE_PATH,
	type ShortsError,
	userStep,
} from "@shorts-studio/kernel";
import { Effect, Schema } from "effect";
import { LengthWarningsField, lengthWarningLines, postLengthWarnings } from "../length-warnings.ts";
import { OutboxField, outboxWarningLines, syncOutbox } from "../manifest/outbox-sync.ts";
import { defineOperation, type InputOf, p } from "../operation.ts";
import { postDir, readPost, refuseArchived, updatePost } from "../post-store.ts";
import { NextFields, nextOf, refuseUnapproved } from "./post.ts";

/** A platform may be recorded for an approved draft, a final video, or a post already published. */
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
		// A copy of its own, moved over the final file only once the post still allows it, so a
		// refused or stopped finalize leaves the final file matching post.json.
		const staged = `${target}.${randomUUID()}.tmp`;
		const media = yield* MediaTools;
		const durationSec = yield* media.duration(source);
		const writable = `Check that ${target} can be written, then run it again.`;
		const post = yield* Effect.gen(function* () {
			yield* fileStep(() => copyFileSync(source, staged), writable);
			const hash = yield* fileHash(staged);
			return yield* updatePost(ctx, input.post, "post finalize", (current) => {
				const changed = changedMeanwhile(current, "post finalize", finalizable);
				if (changed !== undefined) return Effect.fail(changed);
				return fileStep(() => renameSync(staged, target), writable).pipe(
					Effect.as({
						...current,
						final: { file, hash, at: ctx.now().toISOString(), durationSec },
					}),
				);
			});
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
	url: p.string("The post's public URL"),
	aiLabel: p.optional(
		p.literals(
			AiLabel.literals,
			"Whether the user turned on the platform's AI label: on or off. Needed when the post has parts made by AI",
		),
	),
};

/**
 * Why `post` can't be recorded as published yet: it has parts AI made and no AI label decision.
 * Turning the label on is the user's act in the platform's app, so the agent asks them.
 */
export const missingAiLabel = (
	post: Post,
	input: InputOf<typeof publishParams>,
): ShortsError | undefined => {
	const parts = aiPartsOf(post);
	if (input.aiLabel !== undefined || !hasAiParts(parts)) return undefined;
	const ask = `ask the user whether they turned on ${input.platform}'s AI label when they uploaded`;
	const publish = agentStep("post_publish", {
		post: input.post,
		platform: input.platform,
		url: input.url,
		aiLabel: "<on|off>",
	});
	return fail(
		"usage",
		`${input.post} has parts made by AI (${describeAiParts(parts)}), so recording it as published needs --ai-label on|off. Nothing was recorded.`,
		`First ${ask}, then run: ${publish.cli}`,
		[userStep(undefined, ask), publish],
	);
};

export const postPublish = defineOperation({
	name: "post_publish",
	description:
		"Record where the post was published (platform and URL). Run once per platform. A post with parts made by AI also needs aiLabel: whether the user turned on the platform's AI label when they uploaded. It's the user's answer, so ask them; shorts-studio never sets the label.",
	params: publishParams,
	output: Schema.Struct({ platforms: Schema.Array(Platform), ...NextFields }),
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
		// An approved draft may be published as it is; a final video, or a platform already recorded,
		// passed that check before.
		const before = yield* readPost(ctx, input.post);
		yield* refuseArchived(before, "post publish");
		if (!publishable(before)) yield* refuseUnapproved(ctx, before, "post publish");
		const post = yield* updatePost(ctx, input.post, "post publish", (current) => {
			const refused =
				changedMeanwhile(current, "post publish", publishable) ?? missingAiLabel(current, input);
			if (refused !== undefined) return Effect.fail(refused);
			const others = (current.published ?? []).filter((entry) => entry.platform !== input.platform);
			// Recorded again, say for a corrected URL: it keeps the day it went up, and so the age of
			// its readings.
			const earlier = current.published?.find((entry) => entry.platform === input.platform);
			const entry = {
				platform: input.platform,
				url: input.url,
				at: earlier?.at ?? ctx.now().toISOString(),
				...(input.aiLabel === undefined ? {} : { aiLabel: input.aiLabel }),
				...(earlier?.stats === undefined ? {} : { stats: earlier.stats }),
			};
			return Effect.succeed({ ...current, published: [...others, entry] });
		});
		return {
			platforms: (post.published ?? []).map((entry) => entry.platform),
			...(yield* nextOf(ctx, post)),
		};
	}),
	render: (o) => `Published on: ${o.platforms.join(", ")}.\nNext: ${o.next}`,
});
