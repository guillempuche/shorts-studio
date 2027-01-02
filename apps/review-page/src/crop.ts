// Where the page crops a picture to 9:16: `object-fit: cover` in page.css fills the frame, and this
// puts the crop where the draft has it.

import type { BoardBeat } from "@shorts-studio/review-contract";

/** The style of a picture cropped at `focus`; none when it isn't cropped. */
export const cropStyle = (focus: BoardBeat["focus"]) =>
	focus && { objectPosition: `${focus.x * 100}% ${focus.y * 100}%` };
