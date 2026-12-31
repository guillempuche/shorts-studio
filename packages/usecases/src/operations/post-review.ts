// post review: the user approves a draft, or asks for fixes with notes on its beats and frames.
// The review context owns the decision, from the terminal as from the review page.

import { join } from "node:path";
import {
	agentStep,
	fail,
	fileHash,
	parseBeatList,
	parseNumberedNotes,
	typed,
	userStep,
} from "@shorts-studio/kernel";
import {
	beatsCutAgain,
	type Context,
	changedWhileAsked,
	confirmByUser,
	Decision,
	type DraftNote,
	defineOperation,
	draftSoundWarning,
	markOf,
	noteLine,
	notesSignedFor,
	OutboxField,
	outboxWarningLines,
	type Post,
	p,
	parseTimedNotes,
	postDir,
	readPost,
	refuseArchived,
	requireUser,
	Stage,
	sameFrames,
	soundWarningLines,
	stageOf,
	syncOutbox,
	takeIn,
	updatePost,
	viaOf,
	withWaitingNotes,
} from "@shorts-studio/manifest";
import { Effect, Option, Schema } from "effect";
import { draftNoteAt } from "../review-page/notes.ts";
import { NextFields, nextOf, nextStep } from "./post.ts";

/** `"3:too dark;5:wrong face"` → per-beat notes. */
export const parseBeatNotes = (value: string | undefined) =>
	Effect.map(parseNumberedNotes(value, "beat", '"3:too dark;5:wrong face"'), (notes) =>
		notes.map(({ number, note }) => ({ beat: number, note })),
	);

/**
 * `post` with a mark for each of `beats` as they're cut now, added to the marks it has. A beat
 * marked again with the same frames keeps one mark.
 */
export const withMarks = (post: Post, beats: ReadonlyArray<number>, at: string): Post => {
	if (beats.length === 0) return post;
	const added = (post.beats?.items ?? [])
		.filter((beat) => beats.includes(beat.index))
		.map((beat) => markOf(beat, at));
	const kept = (post.marks ?? []).filter((mark) => !added.some((m) => sameFrames(m, mark)));
	return { ...post, marks: [...kept, ...added] };
};

/** `--note-at`'s notes, each with the frame it names in the post's draft. */
export const timedNotes = (value: string | undefined, post: Post) => {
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
export const waitingNoteLines = (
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

/** The command that asks the user again. They may decide otherwise on what's new, so it leaves that open. */
const reviewAgain = (slug: string) => `post review --post ${slug} --decision <decision>`;

/**
 * Fails when the video on disk isn't the draft `post.json` records: a render puts its video in
 * place a moment before it records it, and one killed in between never does. A missing file passes,
 * since it can't be another video.
 */
const refuseOtherVideo = (
	ctx: Context,
	slug: string,
	draft: NonNullable<Post["draft"]>,
	notesLost: string,
) =>
	Effect.gen(function* () {
		const onDisk = yield* Effect.option(fileHash(join(postDir(ctx, slug), draft.file)));
		if (Option.isNone(onDisk) || onDisk.value === draft.hash) return;
		// Forced, since a plain render can take the old record for up to date and skip.
		const renderAgain = agentStep(
			"draft_render",
			{ post: slug, force: true },
			{ note: "only if no render of this post is running; otherwise wait for it to finish" },
		);
		const command = reviewAgain(slug);
		return yield* fail(
			"stale",
			`${slug}'s ${draft.file} isn't the draft recorded for it: a render may be replacing it, or one was stopped halfway. Nothing was recorded.`,
			`Wait for the render to finish, or if none is running, render it again (${renderAgain.cli}). Watch the new draft${notesLost}, then decide: ${typed(command)}`,
			[renderAgain, userStep(command, "the user's decision, once they've seen the new draft")],
		);
	});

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
		// What the user is asked about: compared under the lock with the post as it is then.
		const before = yield* readPost(ctx, input.post);
		yield* refuseArchived(before, "post review");
		const askedDraft = before.draft;
		if (askedDraft === undefined) {
			return yield* fail(
				"not-found",
				`${input.post} has no draft to review.`,
				yield* nextStep(ctx, before),
			);
		}
		const known = new Set((before.beats?.items ?? []).map((b) => b.index));
		// Each once, though a beat can have several notes and a mark.
		const namedBeats = [...new Set([...beatNotes.map((n) => n.beat), ...animate])];
		const unknown = namedBeats.filter((beat) => !known.has(beat));
		if (unknown.length > 0) {
			return yield* fail(
				"usage",
				`No beat ${unknown.join(", ")} in ${input.post}.`,
				`See them with: post show --post ${input.post}`,
			);
		}
		const typedNotes = yield* timedNotes(input.noteAt, before);
		const notesLost =
			input.note === undefined && namedBeats.length === 0 && typedNotes.length === 0
				? ""
				: " (the notes and beats you typed weren't kept)";
		yield* refuseOtherVideo(ctx, input.post, askedDraft, notesLost);
		// Every note the review takes in is listed before anything is recorded, whoever wrote it.
		const shown = notesSignedFor(ctx, before.waitingNotes?.draft ?? []);
		const noteLines = waitingNoteLines(shown, askedDraft.hash);
		for (const line of noteLines) ctx.log(line);
		if (input.decision === "approve") {
			for (const line of soundWarningLines(draftSoundWarning(before).soundWarning)) ctx.log(line);
		}
		// Asked once the input is checked and the notes listed: they're what the user confirms.
		yield* confirmByUser(ctx, command, undefined, shown.length === 0 ? [] : noteLines);
		const shownIds = new Set(shown.map((note) => note.id));
		const post = yield* updatePost(ctx, input.post, "post review", (current) =>
			Effect.gen(function* () {
				yield* refuseArchived(current, "post review");
				const draft = current.draft;
				if (draft?.hash !== askedDraft.hash) {
					return yield* changedWhileAsked({
						changed: `${input.post}'s draft was rendered again`,
						look: `Watch the new draft${notesLost}`,
						command: reviewAgain(input.post),
					});
				}
				yield* refuseOtherVideo(ctx, input.post, draft, notesLost);
				const cutAgain = beatsCutAgain(before, current, namedBeats);
				if (cutAgain.length > 0) {
					return yield* changedWhileAsked({
						changed: `Beat ${cutAgain.join(", ")} of ${input.post} was cut again`,
						look: `See the beats as they are now with post show --post ${input.post}${notesLost}`,
						command: reviewAgain(input.post),
					});
				}
				const at = ctx.now().toISOString();
				const { taken, left } = takeIn(current.waitingNotes?.draft ?? [], shownIds, draft.hash);
				const notes = [
					...taken,
					...typedNotes.map(({ frame, text }) => {
						// Only a waiting note needs an id; a reviewed one is stored without it.
						const { id: _, ...note } = draftNoteAt(ctx, { ...current, draft }, frame, text);
						return note;
					}),
				];
				return {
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
				};
			}),
		);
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
