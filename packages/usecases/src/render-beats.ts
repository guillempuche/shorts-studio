// A post's beats as a renderer takes them: each an image that moves, or a clip cropped as set.

import { soundOf } from "@shorts-studio/domain/clip";
import { motionOf, type RenderBeat } from "@shorts-studio/domain/direction";
import type { Beat } from "@shorts-studio/domain/post";

/**
 * What `beat` shows: its clip when it has one, else its image with its moment's motion. With
 * `muteClipSound` (`capcut export --mute`), no clip plays its own sound.
 */
export const renderBeatOf = (beat: Beat, muteClipSound: boolean): RenderBeat =>
	beat.clip === undefined
		? {
				start: beat.start,
				end: beat.end,
				image: beat.image?.file ?? "",
				motion: motionOf(beat.moment, beat.motion),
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
			};
