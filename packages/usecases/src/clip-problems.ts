// What's wrong with a beat's clip, and how to fix it, in the words `draft render`, `capcut export`
// and next steps share.

import type { Beat } from "@shorts-studio/domain/post";
import type { ClipWhy, Freshness } from "./freshness.ts";

/** The `clip import` that puts a beat's clip back, with what it was imported with. */
const importAgain = (slug: string, beat: Beat, extra = ""): string =>
	`clip import --post ${slug} --beat ${beat.index} --file <video> --origin ${beat.clip?.origin ?? "mine"}${extra}`;

/** One beat's clip problem: what's wrong, and the fix. */
const clipProblem = (
	slug: string,
	beat: Beat,
	why: ClipWhy,
): { readonly what: string; readonly fix: string } =>
	why === "file-gone"
		? {
				what: `beat ${beat.index}'s clip (${beat.clip?.source ?? "its video"}) has no working copy any more`,
				fix: `import it again: ${importAgain(slug, beat)}`,
			}
		: {
				what: `beat ${beat.index} is now longer than its clip (${beat.clip?.source ?? "its video"})`,
				fix: `import it again with an earlier --from, or with --hold to keep its last frame (${importAgain(slug, beat, " --hold")}), or cut the beats so it's shorter (beat plan)`,
			};

/** The problem of each of `clips` whose beat is among `beats`. */
export const clipProblems = (
	slug: string,
	beats: ReadonlyArray<Beat>,
	clips: Freshness["clips"],
): ReadonlyArray<{ readonly what: string; readonly fix: string }> =>
	clips.flatMap(({ beat, why }) => {
		const item = beats.find((b) => b.index === beat);
		return item === undefined ? [] : [clipProblem(slug, item, why)];
	});
