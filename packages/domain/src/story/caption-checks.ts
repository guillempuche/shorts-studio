// Captions that break story's limits (too many words or characters, too fast to read), and where
// in the post they are.

import { type Problem, wordsWhere } from "@shorts-studio/kernel";
import { type EditedCaption, overLimits } from "../caption-edits.ts";

/** Where a caption is: its first and last word as the transcript numbers them, and its start. */
export const captionWhere = (caption: EditedCaption): string =>
	wordsWhere(caption.words[0]?.index ?? 0, caption.words.at(-1)?.index ?? 0, caption.start);

/** Every caption over its words or characters limit, by how much. */
export const captionLimitProblems = (captions: ReadonlyArray<EditedCaption>): Array<Problem> =>
	captions.flatMap((caption) =>
		overLimits(caption.words).map((over) => ({ where: captionWhere(caption), ...over })),
	);
