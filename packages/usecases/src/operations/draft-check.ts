// `draft check`: every problem with a post's draft that can be found without rendering it, as
// data an agent fixes one by one. Captions over their reading limits after every edit, text past
// its box (measured with Takumi), beats with nothing to show, captions across a cut close to their
// edges, and emoji ASS can't draw. Exits 1 when it finds any.

import { failWithProblems, Problem, problemLines } from "@shorts-studio/kernel";
import { defineOperation, p, readPost } from "@shorts-studio/manifest";
import { Effect, Schema } from "effect";
import { draftProblems } from "../draft-problems.ts";
import { LengthWarningsField, lengthWarningLines, postLengthWarnings } from "../length-warnings.ts";
import { Renderer } from "../render/ports.ts";
import { draftTextAndCaptions } from "./draft.ts";

export const draftCheck = defineOperation({
	name: "draft_check",
	description:
		"Check a post's draft without rendering it, and list every problem as {where, what, amount, unit}: captions over their reading limits after every caption fix and break, text past its box, words that had to be cut, or any word wider than its box when render.text is ass (measured with Takumi), beats with no image or clip, pictures stretched because they aren't 9:16 (image crop fixes them), captions running across a cut under 0.3 s from their edges, and emoji in captions or the hook when render.text is ass. A post longer than a platform's limit is a warning (lengthWarnings), never a problem. Captions are named by their words and start time, words and beats numbered from 0. Fails with code problems (exit 1) when it finds any.",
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
		const shown = yield* draftTextAndCaptions(ctx, post);
		// Without Takumi the other checks still run, and the result says what wasn't measured.
		const {
			problems,
			steps,
			notChecked: skipped,
		} = yield* draftProblems(ctx, post, shown, renderer.text);
		if (problems.length > 0) {
			return yield* failWithProblems(
				`${post.slug} has ${problems.length} ${problems.length === 1 ? "problem" : "problems"}:\n${problemLines(problems)}${skipped.length === 0 ? "" : `\nNot checked: ${skipped.join("; ")}`}`,
				`Fix each where it says: caption fix --post ${post.slug} --word <n> --text "<word>" or --drop, caption break --post ${post.slug} --after-word <n> [--join], script set --post ${post.slug} --file <its script.md> --hook "<hook>" for the hook, image import or image generate for a beat with nothing (with --reroll, or a new prompt from beat set, when post show says the safety checker flagged it), image crop for a stretched picture, beat plan to move a cut. Then check again. A problem the user has seen and is happy with can stay.`,
				problems,
				steps,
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
