// `draft check`: every problem with a post's draft that can be found without rendering it, as
// data an agent fixes one by one. Captions over their reading limits after every edit, text past
// its box (measured with Takumi), beats with nothing to show, captions across a cut close to their
// edges, and emoji ASS can't draw. Exits 1 when it finds any.

import type { EditedCaption } from "@shorts-studio/domain/caption-edits";
import { failWithProblems } from "@shorts-studio/domain/errors";
import { FRAME } from "@shorts-studio/domain/manifest/numbers";
import { Problem, problemLines } from "@shorts-studio/domain/problems";
import { captionWhere } from "@shorts-studio/domain/story/caption-checks";
import { shownHook } from "@shorts-studio/domain/text-timeline";
import { Effect, Schema } from "effect";
import { cheapProblems, checkedBeats } from "../draft-problems.ts";
import { LengthWarningsField, lengthWarningLines, postLengthWarnings } from "../length-warnings.ts";
import { defineOperation, p } from "../operation.ts";
import { readPost } from "../post-store.ts";
import { type DraftText, LayoutDrawer, Renderer } from "../render/ports.ts";
import { draftTextAndCaptions } from "./draft.ts";

/**
 * Text past its box in the caption layout, measured with Takumi for either text renderer: the
 * hook once, and each caption. With ASS it's Takumi's reading of libass's wrapping, from the same
 * font files and sizes.
 */
const overflowProblems = (text: DraftText, captions: ReadonlyArray<EditedCaption>) =>
	Effect.gen(function* () {
		const drawer = yield* LayoutDrawer;
		const job = { layout: text.layout, look: text.look, fonts: text.fonts, size: FRAME };
		const hook = shownHook(text.hook);
		const measured = [
			...(hook === undefined ? [] : [{ where: "the hook", text: { hook } }]),
			...captions.map((caption) => ({
				where: captionWhere(caption),
				text: { caption: caption.text },
			})),
		];
		const problems: Array<Problem> = [];
		for (const { where, text: boxText } of measured) {
			for (const fit of yield* drawer.measure({ ...job, text: boxText })) {
				if (fit.overflow > 0) {
					problems.push({
						where,
						what: `takes ${fit.lines} lines, more than its box holds (measured with Takumi)`,
						amount: Math.ceil(fit.overflow),
						unit: "px",
					});
				}
			}
		}
		return problems;
	});

export const draftCheck = defineOperation({
	name: "draft_check",
	description:
		"Check a post's draft without rendering it, and list every problem as {where, what, amount, unit}: captions over their reading limits after every caption fix and break, text past its box (measured with Takumi), beats with no image or clip, captions running across a cut under 0.3 s from their edges, and emoji in captions or the hook when render.text is ass. A post longer than a platform's limit is a warning (lengthWarnings), never a problem. Captions are named by their words and start time, words and beats numbered from 0. Fails with code problems (exit 1) when it finds any.",
	params: { post: p.string("Post slug") },
	output: Schema.Struct({
		/** Empty: a check that finds problems fails with them, in the error's `problems`. */
		problems: Schema.Array(Problem),
		/** Checks that couldn't run here, and why. */
		skipped: Schema.Array(Schema.String),
		...LengthWarningsField,
	}),
	surface: "cli-and-mcp",
	spends: false,
	hints: { readonly: true, destructive: false, idempotent: true, openWorld: false },
	run: Effect.fn("draft_check")(function* (input, ctx) {
		const post = yield* readPost(ctx, input.post);
		const renderer = yield* Renderer;
		const { text, captions } = yield* draftTextAndCaptions(ctx, post);
		// Without Takumi the other checks still run, and the result says what wasn't measured.
		const measured = yield* overflowProblems(text, captions).pipe(
			Effect.match({
				onSuccess: (problems) => ({ problems, skipped: [] as ReadonlyArray<string> }),
				onFailure: (error) => ({ problems: [], skipped: [`text past its box: ${error.message}`] }),
			}),
		);
		const skipped = measured.skipped;
		const problems = [
			...cheapProblems(captions, text.hook, checkedBeats(ctx, post), renderer.text),
			...measured.problems,
		];
		if (problems.length > 0) {
			return yield* failWithProblems(
				`${post.slug} has ${problems.length} ${problems.length === 1 ? "problem" : "problems"}:\n${problemLines(problems)}${skipped.length === 0 ? "" : `\nNot checked: ${skipped.join("; ")}`}`,
				`Fix each where it says: caption fix --post ${post.slug} --word <n> --text "<word>" or --drop, caption break --post ${post.slug} --after-word <n> [--join], image import or image generate for a beat with nothing (with --reroll, or a new prompt from beat set, when post show says the safety checker flagged it), beat plan to move a cut. Then check again.`,
				problems,
			);
		}
		return { problems: [], skipped, ...postLengthWarnings(post) };
	}),
	render: (o) =>
		[
			"No problems found.",
			...o.skipped.map((why) => `Not checked: ${why}`),
			...lengthWarningLines(o.lengthWarnings),
		].join("\n"),
});
