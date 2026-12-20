// post review: the user approves a draft, or asks for fixes with notes on its beats and frames.
// The review context owns the decision, from the terminal as from the review page.

import { fail } from "@shorts-studio/domain/errors";
import {
	Decision,
	type Mark,
	markOf,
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
import { parseBeatList, parseNumberedNotes } from "../inputs.ts";
import { OutboxField, outboxWarningLines, syncOutbox } from "../manifest/outbox-sync.ts";
import { confirmByUser, requireUser } from "../manifest/user-decisions.ts";
import { defineOperation, p } from "../operation.ts";
import { readPost, refuseArchived, updatePost } from "../post-store.ts";
import { notesSignedFor, viaOf } from "../review-page/decider.ts";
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
	const sameFrames = (a: Mark, b: Mark) =>
		a.firstFrame === b.firstFrame && a.lastFrame === b.lastFrame;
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
