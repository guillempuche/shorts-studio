// How a picture that isn't 9:16 fills the frame: cropped around its focus, never stretched. What
// the crop leaves out is worked out here, for the answers that tell the user about it.

import type { PictureSize } from "@shorts-studio/kernel";
import { type Focus, FRAME } from "@shorts-studio/manifest";
import { isNineBySixteen } from "./midjourney.ts";

/** Whether a picture shown at `size` has to be cropped to fill the frame. */
export const needsCrop = ({ width, height }: PictureSize): boolean =>
	!isNineBySixteen(width, height);

/** The size, in the picture's own pixels, of the part that fills the frame. */
export const shownPart = ({ width, height }: PictureSize): PictureSize => ({
	width: Math.min(width, (height * FRAME.width) / FRAME.height),
	height: Math.min(height, (width * FRAME.height) / FRAME.width),
});

/** How much of a picture a crop leaves out on each side, in whole percent of the picture. */
export interface LeftOut {
	readonly left: number;
	readonly right: number;
	readonly top: number;
	readonly bottom: number;
}

/** What cropping a picture of `size` around `focus` leaves out. */
export const leftOutBy = (size: PictureSize, focus: Focus): LeftOut => {
	const part = shownPart(size);
	// The total is rounded once, so the two sides always add up to it.
	const sides = (whole: number, shown: number, focusAt: number): readonly [number, number] => {
		const total = Math.round(100 * (1 - shown / whole));
		const before = Math.round(total * focusAt);
		return [before, total - before];
	};

	const [left, right] = sides(size.width, part.width, focus.x);
	const [top, bottom] = sides(size.height, part.height, focus.y);
	return { left, right, top, bottom };
};

/** `58% of it is left out: 29% at the left and 29% at the right`. */
export const leftOutWords = (leftOut: LeftOut): string => {
	const sides = (["left", "right", "top", "bottom"] as const).filter((side) => leftOut[side] > 0);
	const total = sides.reduce((sum, side) => sum + leftOut[side], 0);
	const [only] = sides;
	return sides.length === 1
		? `${total}% of it is left out, at the ${only}`
		: `${total}% of it is left out: ${sides.map((side) => `${leftOut[side]}% at the ${side}`).join(" and ")}`;
};
