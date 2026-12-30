// `caption fix` and `caption break`: small edits to a post's captions, so an agent fixes what a
// preview or `draft check` named without touching anything else. A word keeps its timing; only
// its caption, and where captions break, change.
//
// Edits are kept apart from the transcript, keyed to it (see domain/caption-edits.ts). They stop
// once the user approved the draft: that approval covers these captions, and `post review
// --decision fix` is how the user reopens it.

import {
	CaptionText,
	captionOf,
	type EditedCaption,
	editedCaptions,
	isEmpty,
	NO_EDITS,
	staleEdits,
	withBreak,
	withJoin,
	withWordEdit,
} from "@shorts-studio/domain/caption-edits";
import type { CaptionEdits } from "@shorts-studio/domain/manifest/caption-edits";
import { currentReview, type Post, type Word } from "@shorts-studio/domain/post";
import { captionLimitProblems, captionWhere } from "@shorts-studio/domain/story/caption-checks";
import {
	fail,
	Problem,
	problemLines,
	type ShortsError,
	schemaIssues,
	typed,
} from "@shorts-studio/kernel";
import { Effect, Schema, Struct } from "effect";
import type { Context } from "../context.ts";
import { defineOperation, p } from "../operation.ts";
import { readTranscriptWithHash } from "../post-captions.ts";
import { readPost, refuseArchived, updatePost } from "../post-store.ts";
import { viaOf } from "../review-page/decider.ts";
import { NextFields, nextOf } from "./post.ts";

/**
 * Refuses an edit the user's decision already covers: an approved draft, or a post finalized,
 * published or archived. Before the review, after a fix request and after a rejection it goes on.
 * The user may still edit an approved draft's captions on the review page, signed: that edit
 * reopens the draft's review (`reopenedBy`).
 */
const refuseDecided = (post: Post, command: string, onPage: boolean) =>
	Effect.gen(function* () {
		yield* refuseArchived(post, command);
		const decided =
			post.published !== undefined && post.published.length > 0
				? "is published"
				: post.final !== undefined
					? "has its final video"
					: currentReview(post)?.decision === "approve" && !onPage
						? "has a draft the user approved"
						: undefined;
		if (decided === undefined) return;
		return yield* fail(
			"conflict",
			`${post.slug} ${decided}, and that decision covers its captions, so ${command} didn't run.`,
			`Ask the user. If they want the captions changed, they reopen the draft: ${typed(`post review --post ${post.slug} --decision fix --note "<what to change>"`)}`,
		);
	});

/** `post` with its approval of the draft taken back, when the review page's edit changes it. */
const reopenedBy = (ctx: Context, post: Post): Post =>
	viaOf(ctx).via === "page" && currentReview(post)?.decision === "approve"
		? Struct.omit(post, ["review"])
		: post;

/** A caption as results show it: where it is, and its text. */
const shown = (caption: EditedCaption) => ({ where: captionWhere(caption), text: caption.text });
const ShownCaption = Schema.Struct({ where: Schema.String, text: Schema.String });

/** The post's transcript and its hash, or why there are no caption words to edit. */
const spokenWords = (ctx: Context, post: Post) => {
	if (post.audio?.kind === "speech" && post.transcript !== undefined)
		return readTranscriptWithHash(ctx, post.slug);
	const music = post.audio?.kind === "music";
	return Effect.fail(
		fail(
			"usage",
			`${post.slug} has no transcript words to edit${music ? ": it's music" : ""}.`,
			music
				? "Music has no captions."
				: `Transcribe it first: audio transcribe --post ${post.slug} --dry-run`,
		),
	);
};

/**
 * Reads the post's transcript under its lock and applies `change` to its edits, starting a new set
 * when the old one was made on another transcript. Saves the result, or no field when it's empty.
 */
const editCaptions = <A>(
	ctx: Context,
	slug: string,
	command: string,
	change: (
		words: ReadonlyArray<Word>,
		edits: CaptionEdits,
	) => Effect.Effect<{ readonly edits: CaptionEdits; readonly result: A }, ShortsError>,
) =>
	Effect.gen(function* () {
		// `updatePost` returns only the post it saved, so the change's result comes out through
		// this; it's set whenever `updatePost` succeeds.
		let outcome: { readonly result: A; readonly dropped: number } | undefined;
		const written = yield* updatePost(ctx, slug, command, (current) =>
			Effect.gen(function* () {
				yield* refuseDecided(current, command, viaOf(ctx).via === "page");
				const { transcript, hash } = yield* spokenWords(ctx, current);
				const dropped = staleEdits(current.captionEdits, hash);
				const before = dropped === 0 ? (current.captionEdits ?? NO_EDITS(hash)) : NO_EDITS(hash);
				const { edits, result } = yield* change(transcript.words, before);
				outcome = { result, dropped };
				// A signed edit of an approved draft's captions takes the approval back: the draft
				// is rendered again, and the user reviews what it became.
				const open = reopenedBy(ctx, current);
				return isEmpty(edits)
					? Struct.omit(open, ["captionEdits"])
					: { ...open, captionEdits: edits };
			}),
		);
		return { ...(outcome as NonNullable<typeof outcome>), written };
	});

/** Fails unless `word` numbers one of `count` transcript words. */
const checkWord = (word: number, count: number, flag: string) =>
	word >= 0 && word < count
		? Effect.void
		: Effect.fail(
				fail(
					"usage",
					`${flag} ${word} isn't a word of the transcript: its words are numbered 0 to ${count - 1}.`,
					"Name a word by its number in transcript.json, as draft check and previews do.",
				),
			);

/** Fails unless `text` can be a caption word, naming every rule it breaks. */
const checkText = (text: string) =>
	Schema.decodeUnknownEffect(CaptionText, { errors: "all" })(text).pipe(
		Effect.mapError((error) =>
			fail(
				"usage",
				schemaIssues(error)
					.map(({ message }) => message)
					.join(" "),
				"Give the word as it should read.",
			),
		),
	);

const droppedNote = (dropped: number): ReadonlyArray<string> =>
	dropped === 0
		? []
		: [
				`Dropped ${dropped} caption ${dropped === 1 ? "edit" : "edits"} made on an earlier transcript.`,
			];

/** Fails unless exactly one of the new spelling and `drop` is given. */
const refuseTextAndDrop = (input: {
	readonly post: string;
	readonly word: number;
	readonly text?: string | undefined;
	readonly drop: boolean;
}) =>
	(input.text === undefined) === input.drop
		? Effect.void
		: Effect.fail(
				fail(
					"usage",
					"caption fix takes either --text or --drop.",
					`caption fix --post ${input.post} --word ${input.word} --text "<the word>", or --drop`,
				),
			);

export const captionFix = defineOperation({
	name: "caption_fix",
	description:
		"Fix one word of the captions, keeping its timing: its spelling with --text, or drop it (a filler word) with --drop. Words are numbered from 0, as in transcript.json and draft check. Only that word's caption changes; draft render shows it. Refused once the user approved the draft.",
	params: {
		post: p.string("Post slug"),
		word: p.int("The word's number in the transcript, from 0"),
		text: p.optional(p.string("The word as it should read")),
		drop: p.boolean("Remove the word from the captions instead"),
	},
	output: Schema.Struct({
		word: Schema.Int,
		/** The caption that shows the word now; absent when dropping it left its caption empty. */
		caption: Schema.optionalKey(ShownCaption),
		/** Edits made on an earlier transcript, which this edit replaced. */
		droppedEdits: Schema.optionalKey(Schema.Int),
		...NextFields,
	}),
	surface: "cli-and-mcp",
	spends: false,
	perPost: ["word", "text", "drop"],
	hints: { readonly: false, destructive: false, idempotent: true, openWorld: false },
	run: Effect.fn("caption_fix")(function* (input, ctx) {
		yield* refuseTextAndDrop(input);
		if (input.text !== undefined) yield* checkText(input.text);
		yield* readPost(ctx, input.post);
		const change = input.text === undefined ? ({ drop: true } as const) : { text: input.text };
		const { result, dropped, written } = yield* editCaptions(
			ctx,
			input.post,
			"caption fix",
			(words, before) =>
				Effect.gen(function* () {
					yield* checkWord(input.word, words.length, "--word");
					const word = { ...(words[input.word] as Word), index: input.word };
					const edits = withWordEdit(before, word, change);
					return { edits, result: captionOf(editedCaptions(words, edits), input.word) };
				}),
		);
		return {
			word: input.word,
			...(result === undefined ? {} : { caption: shown(result) }),
			...(dropped === 0 ? {} : { droppedEdits: dropped }),
			...(yield* nextOf(ctx, written)),
		};
	}),
	render: (o) =>
		[
			...droppedNote(o.droppedEdits ?? 0),
			o.caption === undefined
				? `Word ${o.word} is no longer shown.`
				: `${o.caption.where}: ${o.caption.text}`,
			`Next: ${o.next}`,
		].join("\n"),
});

/** Fails when `caption fix` from the review page would refuse this edit of `post` as it is now. */
export const checkCaptionEdit = (
	ctx: Context,
	post: Post,
	edit: {
		readonly word: number;
		readonly text?: string | undefined;
		readonly drop?: boolean | undefined;
	},
) =>
	Effect.gen(function* () {
		yield* refuseTextAndDrop({ post: post.slug, ...edit, drop: edit.drop === true });
		if (edit.text !== undefined) yield* checkText(edit.text);
		yield* refuseDecided(post, "caption fix", true);
		const { transcript } = yield* spokenWords(ctx, post);
		yield* checkWord(edit.word, transcript.words.length, "--word");
	});

/** The captions around word `word`'s break: the one ending with it and the one after. */
const aroundBreak = (captions: ReadonlyArray<EditedCaption>, word: number) => {
	const at = captions.findIndex((caption) => caption.words.at(-1)?.index === word);
	return at === -1 ? [] : captions.slice(at, at + 2);
};

/**
 * The edits with the break after `afterWord` added, or taken away with `join`, and the captions
 * around it. Splitting where a caption already ends changes nothing.
 */
const editBreak = (
	input: { readonly post: string; readonly afterWord: number; readonly join: boolean },
	words: ReadonlyArray<Word>,
	before: CaptionEdits,
) =>
	Effect.gen(function* () {
		yield* checkWord(input.afterWord, words.length, "--after-word");
		if (input.afterWord === words.length - 1) {
			return yield* fail(
				"usage",
				`Word ${input.afterWord} is the transcript's last: every caption already ends after it.`,
				"Break after an earlier word.",
			);
		}
		const captions = editedCaptions(words, before);
		const holder = captionOf(captions, input.afterWord);
		if (holder === undefined) {
			return yield* fail(
				"usage",
				`Word ${input.afterWord} isn't shown: it was dropped.`,
				`Put it back with caption fix --post ${input.post} --word ${input.afterWord} --text "<the word>", or break after another word.`,
			);
		}
		const endsHere = holder.words.at(-1)?.index === input.afterWord;
		const isLast = holder === captions.at(-1);
		if (input.join && (!endsHere || isLast)) {
			return yield* fail(
				"usage",
				`No caption ends after word ${input.afterWord}: it's in ${captionWhere(holder)}.`,
				"Join after the last word of a caption that has another after it.",
			);
		}
		if (!input.join && endsHere) {
			return {
				edits: before,
				result: { changed: false, captions: aroundBreak(captions, input.afterWord) },
			};
		}
		const next = captions[captions.indexOf(holder) + 1]?.words[0]?.index ?? input.afterWord + 1;
		const edits = input.join
			? withJoin(before, input.afterWord, next)
			: withBreak(before, input.afterWord, false);
		const after = editedCaptions(words, edits);
		const touched = input.join
			? [captionOf(after, input.afterWord) as EditedCaption]
			: aroundBreak(after, input.afterWord);
		return { edits, result: { changed: true, captions: touched } };
	});

export const captionBreak = defineOperation({
	name: "caption_break",
	description:
		"End a caption after word N (a split), or with --join take the break after word N away, joining its caption with the next. To move a break, join then split: the result lists any caption left over its reading limits, and draft check fails until none is. Words are numbered from 0. Refused once the user approved the draft.",
	params: {
		post: p.string("Post slug"),
		afterWord: p.int("The word a caption ends after, numbered from 0"),
		join: p.boolean("Take the break after the word away instead"),
	},
	output: Schema.Struct({
		/** False when the captions already broke there (or didn't, with --join). */
		changed: Schema.Boolean,
		/** The captions on each side of the break, or the joined one. */
		captions: Schema.Array(ShownCaption),
		/** Captions the change left over their reading limits: join then split to move a break. */
		problems: Schema.optionalKey(Schema.Array(Problem)),
		droppedEdits: Schema.optionalKey(Schema.Int),
		...NextFields,
	}),
	surface: "cli-and-mcp",
	spends: false,
	perPost: ["afterWord", "join"],
	hints: { readonly: false, destructive: false, idempotent: true, openWorld: false },
	run: Effect.fn("caption_break")(function* (input, ctx) {
		yield* readPost(ctx, input.post);
		const { result, dropped, written } = yield* editCaptions(
			ctx,
			input.post,
			"caption break",
			(words, before) => editBreak(input, words, before),
		);
		// A join can pass the limits on its way to a move; the split after it brings them back.
		const problems = captionLimitProblems(result.captions);
		return {
			changed: result.changed,
			captions: result.captions.map(shown),
			...(problems.length === 0 ? {} : { problems }),
			...(dropped === 0 ? {} : { droppedEdits: dropped }),
			...(yield* nextOf(ctx, written)),
		};
	}),
	render: (o) =>
		[
			...droppedNote(o.droppedEdits ?? 0),
			o.changed ? "Captions now:" : "The captions already break there:",
			...o.captions.map((caption) => `  ${caption.where}: ${caption.text}`),
			...(o.problems === undefined
				? []
				: [`Over the reading limits, until a split brings it back:\n${problemLines(o.problems)}`]),
			`Next: ${o.next}`,
		].join("\n"),
});
