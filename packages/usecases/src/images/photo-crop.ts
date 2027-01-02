// Which part of a picture shows when it isn't 9:16, as `image import` and `image crop` take it and
// say it: the focus the user gives, what that leaves out, and the call that moves it.

import { type LeftOut, leftOutWords } from "@shorts-studio/domain/images/crop";
import { agentStep, fail, type NextStep, type ShortsError } from "@shorts-studio/kernel";
import { CENTRE, type Focus } from "@shorts-studio/manifest";
import { Effect, Schema } from "effect";

/** What a focus's two numbers mean, for the agent that has to choose them. */
export const FOCUS_WORDS = "0 is the left or top edge, 0.5 the centre, 1 the right or bottom";

/** `--focus x,y`: fractions of the picture's width and height, 0.5,0.5 at the centre. */
export const focusOf = (text: string | undefined): Effect.Effect<Focus, ShortsError> => {
	if (text === undefined) return Effect.succeed(CENTRE);
	const parts = text.split(",").map((part) => part.trim());
	const [x, y, ...rest] = parts.map(Number);
	const isFraction = (n: number | undefined): n is number =>
		n !== undefined && Number.isFinite(n) && n >= 0 && n <= 1;
	// An empty part would read as 0, the edge.
	return isFraction(x) && isFraction(y) && rest.length === 0 && !parts.includes("")
		? Effect.succeed({ x, y })
		: Effect.fail(
				fail(
					"usage",
					`--focus ${text} isn't two fractions of the picture, like 0.5,0.5.`,
					`Give x,y between 0 and 1: ${FOCUS_WORDS}.`,
				),
			);
};

/** What a crop leaves out, in whole percent of the picture. */
export const LeftOutField = Schema.Struct({
	left: Schema.Int,
	right: Schema.Int,
	top: Schema.Int,
	bottom: Schema.Int,
});

/** The call that moves beat `beat`'s crop, for a picture whose crop hides what matters. */
export const moveCropStep = (slug: string, beat: number): NextStep =>
	agentStep(
		"image_crop",
		{ post: slug, beat, focus: "<x,y>" },
		{
			note: `only if the crop hides what matters (draft preview --sheet shows it): ${FOCUS_WORDS}`,
		},
	);

/** What the user is told about a picture just cropped, with the call that moves it. */
export const croppedNote = (slug: string, beat: number, name: string, leftOut: LeftOut): string =>
	`${name} isn't 9:16, so ${leftOutWords(leftOut)}. Tell the user. If that hides what matters, move it: image crop --post ${slug} --beat ${beat} --focus <x,y> (${FOCUS_WORDS}).`;
