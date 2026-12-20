// A post's beats as a renderer takes them: each an image that moves, or a clip cropped as set,
// with its world's finish and cut.

import { soundOf } from "@shorts-studio/domain/clip";
import type { Finish } from "@shorts-studio/domain/manifest/beat-media";
import type { DraftHints } from "@shorts-studio/domain/manifest/world-file";
import type { Beat } from "@shorts-studio/domain/post";
import type { RenderBeat } from "@shorts-studio/domain/render/numbers";
import { motionOf } from "@shorts-studio/domain/story/numbers";

/** A beat's finish from its hints, or undefined when it draws nothing: none, or only `neutral`. */
export const finishOf = (hints: DraftHints | undefined): Finish | undefined => {
	if (hints === undefined) return undefined;
	const finish: Finish = {
		...(hints.grade === undefined || hints.grade === "neutral" ? {} : { grade: hints.grade }),
		...(hints.grain === undefined ? {} : { grain: hints.grain }),
		...(hints.glow === undefined ? {} : { glow: hints.glow }),
	};
	return Object.keys(finish).length === 0 ? undefined : finish;
};

/** The finish and cut a render beat carries, left out when there's none, so its args stay as they were. */
const worldLookOf = (hints: DraftHints | undefined) => {
	const finish = finishOf(hints);
	const cut = hints?.cut;
	return {
		...(finish === undefined ? {} : { finish }),
		...(cut === undefined || cut === "hard" ? {} : { cut }),
	};
};

/**
 * What `beat` shows: its clip when it has one, else its image with its moment's motion at its
 * world's speed. With `muteClipSound` (`capcut export --mute`), no clip plays its own sound.
 */
export const renderBeatOf = (
	beat: Beat,
	muteClipSound: boolean,
	hints: DraftHints | undefined,
): RenderBeat =>
	beat.clip === undefined
		? {
				start: beat.start,
				end: beat.end,
				image: beat.image?.file ?? "",
				motion: motionOf(beat.moment, beat.motion, hints?.motionSpeed),
				...worldLookOf(hints),
			}
		: {
				start: beat.start,
				end: beat.end,
				clip: {
					file: beat.clip.file,
					focus: beat.clip.focus,
					sound: soundOf(beat.clip, muteClipSound),
					hold: beat.clip.hold === true,
				},
				...worldLookOf(hints),
			};
