// What's wrong with a beat's clip, and how to fix it, in the words `draft render`, `capcut export`
// and next steps share. An AI clip's fix makes it again with `clip animate`.

import type { Beat } from "@shorts-studio/domain/post";
import { cliOf } from "@shorts-studio/kernel";
import type { ClipWhy, Freshness } from "./manifest/freshness.ts";

/** The `clip import` that puts a beat's clip back, with what it was imported with. */
const importAgain = (slug: string, beat: Beat, extra = ""): string =>
	`clip import --post ${slug} --beat ${beat.index} --file <video> --origin ${beat.clip?.origin ?? "mine"}${extra}`;

/** The `clip animate` that makes a beat's AI clip again, from the image it shows now. */
const animateAgain = (slug: string, beat: Beat): string =>
	cliOf("clip_animate", {
		post: slug,
		beat: beat.index,
		prompt: beat.clip?.ai?.prompt ?? "<motion>",
		dryRun: true,
	});

/** One beat's clip problem: what's wrong, and the fix. */
const clipProblem = (
	slug: string,
	beat: Beat,
	why: ClipWhy,
): { readonly what: string; readonly fix: string } => {
	const source = beat.clip?.source ?? "its video";
	// An AI clip is made again from the beat's image; any other is imported again.
	const imported = beat.clip?.ai === undefined;
	const remake = imported ? importAgain(slug, beat) : animateAgain(slug, beat);
	switch (why) {
		case "file-gone":
			return {
				what: `beat ${beat.index}'s clip (${source}) has no working copy any more`,
				fix: imported ? `import it again: ${remake}` : `make it again: ${remake}`,
			};
		case "too-short":
			return {
				what: `beat ${beat.index} is now longer than its clip (${source})`,
				fix: imported
					? `import it again with an earlier --from, or with --hold to keep its last frame (${importAgain(slug, beat, " --hold")}), or cut the beats so it's shorter (beat plan)`
					: `animate it again for its new length (${remake}), or cut the beats so it's shorter (beat plan)`,
			};
		case "image-changed":
			return {
				what: `beat ${beat.index}'s AI clip was made from an image the beat no longer shows`,
				fix: `animate it again from the new image (${remake}), or take the clip off with clip remove --post ${slug} --beat ${beat.index}`,
			};
	}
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
