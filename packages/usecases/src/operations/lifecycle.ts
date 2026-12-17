// After the draft: the user's evening review, the finished video, where it was published, and
// archiving. The review is the user's decision, so it is CLI-only. Saving the final file,
// recording where it was published and archiving are bookkeeping, which an agent may do when
// told to.

import { randomUUID } from "node:crypto";
import { copyFileSync, existsSync, readdirSync, renameSync, rmSync } from "node:fs";
import { extname, join } from "node:path";
import { aiPartsOf, describeAiParts, hasAiParts } from "@shorts-studio/domain/ai-parts";
import { attemptsOf, currentIds, keptIds } from "@shorts-studio/domain/attempts";
import { fail, type ShortsError } from "@shorts-studio/domain/errors";
import {
	AiLabel,
	currentReview,
	Decision,
	type Mark,
	markOf,
	Platform,
	type Post,
	Stage,
	stageOf,
	withWaitingNotes,
} from "@shorts-studio/domain/post";
import {
	type DraftNote,
	noteLine,
	parseTimedNotes,
	takeIn,
} from "@shorts-studio/domain/review-notes";
import { Effect, Schema } from "effect";

import type { Context } from "../context.ts";
import { fileHash, fileStep } from "../files.ts";
import { readHistory } from "../history.ts";
import {
	confirmByUser,
	inputFile,
	parseBeatList,
	parseNumberedNotes,
	RELATIVE_PATH,
	requireUser,
} from "../inputs.ts";
import { LengthWarningsField, lengthWarningLines, postLengthWarnings } from "../length-warnings.ts";
import { defineOperation, type InputOf, p } from "../operation.ts";
import { OutboxField, outboxWarningLines, syncOutbox } from "../outbox.ts";
import { MediaTools } from "../ports.ts";
import {
	postDir,
	readPost,
	refuseArchived,
	refuseUnknownKeys,
	updatePost,
	withImagesLock,
} from "../post-store.ts";
import { notesSignedFor, viaOf } from "../review-page/decider.ts";
import { draftNoteAt } from "../review-page/notes.ts";
import { agentStep, userStep } from "../steps.ts";
import { clipRequestHeld } from "./clip.ts";
import { fetchSavedFix } from "./image-requests.ts";
import { NextFields, nextOf, nextStep, refuseUnapproved } from "./post.ts";

/** `"3:too dark;5:wrong face"` → per-beat notes. */
const parseBeatNotes = (value: string | undefined) =>
	Effect.map(parseNumberedNotes(value, "beat", '"3:too dark;5:wrong face"'), (notes) =>
		notes.map(({ number, note }) => ({ beat: number, note })),
	);

/** A platform may be recorded for an approved draft, a final video, or a post already published. */
const publishable = (post: Post): boolean =>
	(post.published ?? []).length > 0 ||
	post.final !== undefined ||
	currentReview(post)?.decision === "approve";

/**
 * Why the post no longer allows `command`, checked again under its lock: another command may have
 * archived it, or a new render dropped its review, after the first read.
 */
const changedMeanwhile = (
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

/**
 * `post` with a mark for each of `beats` as they're cut now, added to the marks it has. A beat
 * marked again with the same frames keeps one mark.
 */
const withMarks = (post: Post, beats: ReadonlyArray<number>, at: string): Post => {
	if (beats.length === 0) return post;
	const added = (post.beats?.items ?? [])
		.filter((beat) => beats.includes(beat.index))
		.map((beat) => markOf(beat, at));
	const sameFrames = (a: Mark, b: Mark) =>
		a.firstFrame === b.firstFrame && a.lastFrame === b.lastFrame;
	const kept = (post.marks ?? []).filter((mark) => !added.some((m) => sameFrames(m, mark)));
	return { ...post, marks: [...kept, ...added] };
};

/** `--note-at`'s notes, each with the frame it names in the post's draft. */
const timedNotes = (value: string | undefined, post: Post) => {
	if (value === undefined) return Effect.succeed([]);
	if (post.draft === undefined) {
		return Effect.fail(
			fail(
				"not-found",
				`${post.slug} has no draft to take notes on.`,
				"Wait for the agent to render it.",
			),
		);
	}
	const parsed = parseTimedNotes(value, post.draft.durationSec);
	return "refused" in parsed
		? Effect.fail(fail("usage", parsed.refused, 'Use --note-at "0:12 too dark;0:20.5 cut sooner".'))
		: Effect.succeed(parsed.notes);
};

/** What `post review` prints before recording: every waiting draft note it takes in. */
const waitingNoteLines = (
	notes: ReadonlyArray<DraftNote>,
	draftHash: string | undefined,
): ReadonlyArray<string> => {
	if (notes.length === 0) return [];
	const lines = notes.map(
		(note) => `  ${noteLine(note.draftHash === draftHash ? note : { ...note, earlier: true })}`,
	);
	return [
		`Taking in ${notes.length} ${notes.length === 1 ? "note" : "notes"} from the review page:`,
		...lines,
	];
};

export const postReview = defineOperation({
	name: "post_review",
	description:
		"Record the user's evening check of the current draft: approve, fix (with notes) or reject. CLI only: the decision is the user's.",
	params: {
		post: p.string("Post slug"),
		decision: p.literals(Decision.literals, "approve, fix or reject"),
		note: p.optional(p.string("What to change, or why")),
		beatNotes: p.optional(p.string('Notes per beat: "3:too dark;5:wrong face"')),
		animate: p.optional(
			p.string(
				"Beats to turn into AI video with clip animate, comma-separated (e.g. 0,7); kept while each beat keeps its frames",
			),
		),
		noteAt: p.optional(
			p.string(
				'Notes at a moment of the draft, each tied to the beat on screen then: "0:12 too dark;0:20.5 cut sooner" (a note can\'t hold ;)',
			),
		),
	},
	output: Schema.Struct({
		stage: Stage,
		/** Notes from the review page that came in after they were listed: still waiting. */
		notesLeft: Schema.optionalKey(Schema.Int),
		...OutboxField,
		...NextFields,
	}),
	surface: "cli-only",
	spends: false,
	perPost: ["note", "beatNotes", "noteAt", "animate"],
	hints: { readonly: false, destructive: false, idempotent: true, openWorld: false },
	run: Effect.fn("post_review")(function* (input, ctx) {
		const command = `post review --post ${input.post} --decision ${input.decision}`;
		yield* requireUser(ctx, command, undefined, { ask: false });
		const beatNotes = yield* parseBeatNotes(input.beatNotes);
		const animate = yield* parseBeatList(input.animate);
		// Read before the post's lock: the change made under it can't ask for services.
		const before = yield* readPost(ctx, input.post);
		yield* refuseArchived(before, "post review");
		const noDraftFix = yield* nextStep(ctx, before);
		const typedNotes = yield* timedNotes(input.noteAt, before);
		// Every note the review takes in is listed before anything is recorded, whoever wrote it.
		const shown = notesSignedFor(ctx, before.waitingNotes?.draft ?? []);
		const noteLines = waitingNoteLines(shown, before.draft?.hash);
		for (const line of noteLines) ctx.log(line);
		// Asked once the input is checked and the notes listed: they're what the user confirms.
		yield* confirmByUser(ctx, command, undefined, shown.length === 0 ? [] : noteLines);
		const shownIds = new Set(shown.map((note) => note.id));
		const post = yield* updatePost(ctx, input.post, "post review", (current) => {
			if (current.draft === undefined) {
				return Effect.fail(fail("not-found", `${input.post} has no draft to review.`, noDraftFix));
			}
			// `--note-at`'s times name moments of the draft the user watched, not of a newer one.
			if (typedNotes.length > 0 && current.draft.hash !== before.draft?.hash) {
				return Effect.fail(
					fail(
						"stale",
						`${input.post}'s draft was rendered again since post review started, so nothing was recorded.`,
						"Watch the new draft, then run post review again.",
					),
				);
			}
			const known = new Set((current.beats?.items ?? []).map((b) => b.index));
			const unknown = [...beatNotes.map((n) => n.beat), ...animate].filter(
				(beat) => !known.has(beat),
			);
			if (unknown.length > 0) {
				return Effect.fail(
					fail(
						"usage",
						`No beat ${unknown.join(", ")} in ${input.post}.`,
						`See them with: post show --post ${input.post}`,
					),
				);
			}
			const at = ctx.now().toISOString();
			const draft = current.draft;
			const { taken, left } = takeIn(current.waitingNotes?.draft ?? [], shownIds, draft.hash);
			const notes = [
				...taken,
				...typedNotes.map(({ frame, text }) => {
					// Only a waiting note needs an id; a reviewed one is stored without it.
					const { id: _, ...note } = draftNoteAt(ctx, { ...current, draft }, frame, text);
					return note;
				}),
			];
			return Effect.succeed({
				...withWaitingNotes(withMarks(current, animate, at), "draft", left),
				review: {
					decision: input.decision,
					at,
					draftHash: draft.hash,
					...(input.note !== undefined ? { note: input.note } : {}),
					...(beatNotes.length > 0 ? { beatNotes } : {}),
					...(notes.length > 0 ? { notes } : {}),
					...viaOf(ctx),
				},
			});
		});
		// Whatever still waits came in after the list was printed.
		const notesLeft = post.waitingNotes?.draft?.length ?? 0;
		return {
			stage: stageOf(post),
			...(notesLeft > 0 ? { notesLeft } : {}),
			...(yield* syncOutbox(ctx, input.post, "post review")),
			...(yield* nextOf(ctx, post)),
		};
	}),
	render: (o) =>
		[
			`Review recorded: ${o.stage}.`,
			...(o.notesLeft === undefined
				? []
				: [
						`${o.notesLeft} more ${o.notesLeft === 1 ? "note" : "notes"} came in from the review page while this ran; ${o.notesLeft === 1 ? "it waits" : "they wait"} for your next review.`,
					]),
			...outboxWarningLines(o.outboxWarning),
			`Next: ${o.next}`,
		].join("\n"),
});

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
const isAddress = (text: string): boolean => {
	const url = URL.parse(text);
	return (
		url !== null && (url.protocol === "https:" || url.protocol === "http:") && url.hostname !== ""
	);
};

const publishParams = {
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
const missingAiLabel = (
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

/** Slide pictures in `images/` no slide shows: copies made for slides since changed or dropped. */
const unusedSlideCopies = (ctx: Context, post: Post): ReadonlyArray<string> => {
	const images = join(postDir(ctx, post.slug), "images");
	const shown = new Set((post.carousel?.slides ?? []).flatMap((slide) => slide.photo?.file ?? []));
	return existsSync(images)
		? readdirSync(images)
				.filter((name) => name.startsWith("slide-"))
				.map((name) => `images/${name}`)
				.filter((file) => !shown.has(file))
		: [];
};

/**
 * Removes the files of the post's attempts the user didn't keep and no beat shows, and the slide
 * pictures no slide shows, and says which it removed. Attempt lines stay, so any of them can be
 * made again. A file it can't remove is named on stderr and left: the post is archived all the
 * same.
 */
const removeUnkept = Effect.fn("removeUnkept")(function* (ctx: Context, post: Post) {
	const lines = yield* readHistory(ctx, post.slug);
	const kept = keptIds(lines, post);
	// What the beats show now: their images, and the videos their AI clips were made from.
	const current = currentIds(post);
	const shown = new Set((post.beats?.items ?? []).flatMap((beat) => beat.image?.file ?? []));
	const unkept = attemptsOf(lines)
		.filter((attempt) => !kept.has(attempt.id) && !current.has(attempt.id))
		.map((attempt) => attempt.file)
		.filter((file) => !shown.has(file));
	const removed: Array<string> = [];
	for (const relative of [...unkept, ...unusedSlideCopies(ctx, post)]) {
		const file = join(postDir(ctx, post.slug), relative);
		if (!existsSync(file)) continue;
		try {
			rmSync(file);
			removed.push(relative);
		} catch (error) {
			ctx.log(`Couldn't remove ${file}: ${error instanceof Error ? error.message : String(error)}`);
		}
	}
	return removed;
});

/**
 * Fails while a beat's request is paid for and not fetched: once archived, nothing fetches it.
 * A post archived already is left as it is.
 */
const refuseSavedRequests = (ctx: Context, post: Post): Effect.Effect<void, ShortsError> => {
	if (post.archivedAt !== undefined) return Effect.void;
	const beats = post.beats?.items ?? [];
	const animating = beats.find((beat) => beat.clipRequest !== undefined);
	if (animating !== undefined) {
		return Effect.fail(clipRequestHeld(post.slug, animating, "post archive"));
	}
	const waiting = beats.filter((beat) => beat.pending !== undefined);
	if (waiting.length === 0) return Effect.void;
	const fetch = fetchSavedFix(ctx, post, waiting);
	return Effect.fail(
		fail(
			"conflict",
			`${post.slug} has images paid for and not fetched yet, so it wasn't archived: an archived post can't fetch them.`,
			`Run ${fetch.cli} first: it ${fetch.what}. Then archive it.`,
		),
	);
};

export const postArchive = defineOperation({
	name: "post_archive",
	description:
		"Archive a post. It no longer shows in post list, unless you list by stage archived. Removes the image files of attempts the user didn't keep; their history stays, and the rest of the post's files stay where they are.",
	params: { post: p.string("Post slug") },
	output: Schema.Struct({
		archivedAt: Schema.String,
		/** Attempts' image files it removed, relative to the post's folder. */
		removed: Schema.Array(Schema.String),
		...OutboxField,
		...NextFields,
	}),
	surface: "cli-and-mcp",
	spends: false,
	hints: { readonly: false, destructive: true, idempotent: true, openWorld: false },
	run: Effect.fn("post_archive")(function* (input, ctx) {
		// Read first outside the lock: a post that isn't there has no folder to lock. Archiving an
		// archived post again is fine, so only keys the write would drop refuse it.
		yield* refuseUnknownKeys(yield* readPost(ctx, input.post), "post archive");
		// Under the images lock, so no run is making an image while the others are removed.
		const { post, removed } = yield* withImagesLock(
			ctx,
			input.post,
			"post archive",
			Effect.gen(function* () {
				// Archiving again keeps the first time.
				const post = yield* updatePost(ctx, input.post, "post archive", (current) =>
					refuseSavedRequests(ctx, current).pipe(
						Effect.as({ ...current, archivedAt: current.archivedAt ?? ctx.now().toISOString() }),
					),
				);
				return { post, removed: yield* removeUnkept(ctx, post) };
			}),
		);
		// After the images lock: removing the post's copies can take a while on a synced folder.
		return {
			archivedAt: post.archivedAt ?? "",
			removed,
			...(yield* syncOutbox(ctx, input.post, "post archive")),
			...(yield* nextOf(ctx, post)),
		};
	}),
	render: (o) =>
		[
			`Archived at ${o.archivedAt}.`,
			...(o.removed.length === 0
				? []
				: [
						`Removed ${o.removed.length} file${o.removed.length === 1 ? "" : "s"} nothing kept or shows: ${o.removed.join(", ")}.`,
					]),
			...outboxWarningLines(o.outboxWarning),
			`Next: ${o.next}`,
		].join("\n"),
});
