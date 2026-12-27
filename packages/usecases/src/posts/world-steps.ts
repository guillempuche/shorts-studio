// The next steps while a world the post uses can't be read: its fix goes in front of the first step
// that needs it. Which steps need a world is decided here alone, from the finished steps.

import { modeOf } from "@shorts-studio/domain/mode";
import {
	beatsInWords,
	lookFixWords,
	otherLookWords,
	sameLookWords,
} from "@shorts-studio/domain/plain-words";
import type { Post } from "@shorts-studio/domain/post";
import { agentStep, beatsNamed, type NextStep } from "@shorts-studio/kernel";
import type { WorldToFix } from "../manifest/freshness.ts";
import type { PostStatus } from "../manifest/post-status.ts";
import { isScriptApproval } from "../manifest/user-decisions.ts";
import { worldFixNote, worldFixStep, worldRemakeStep } from "../worlds.ts";

/** The beats of an `image_generate` step: every beat of the post when it names none. */
const beatsOfStep = (post: Post, { args }: NextStep): ReadonlyArray<number> => {
	const beat = args?.["beat"];
	return beat === undefined
		? (post.beats?.items ?? []).map(({ index }) => index)
		: String(beat).split(",").map(Number);
};

/** Those of `beats` whose paid image can be fetched without their world. */
const fetchableOf = (fresh: PostStatus, beats: ReadonlyArray<number>): ReadonlyArray<number> =>
	fresh.images
		.filter(({ beat, fetchable }) => fetchable === true && beats.includes(beat))
		.map(({ beat }) => beat);

/** The unreadable worlds an image run of `beats` needs: not those of the beats it only fetches. */
const worldsForImages = (
	fresh: PostStatus,
	beats: ReadonlyArray<number>,
): ReadonlyArray<WorldToFix> => {
	const fetchable = fetchableOf(fresh, beats);
	const needsItsWorld = (beat: number) => beats.includes(beat) && !fetchable.includes(beat);
	return fresh.unreadableWorlds.filter((world) => world.beats.some(needsItsWorld));
};

/**
 * Those of `beats` to fetch in a step of their own while a world stops the others, before the
 * provider drops images already paid for. None when no world does: one run then does it all.
 */
export const fetchedBeforeWorlds = (
	fresh: PostStatus,
	beats: ReadonlyArray<number>,
): ReadonlyArray<number> =>
	worldsForImages(fresh, beats).length === 0 ? [] : fetchableOf(fresh, beats);

/** The unreadable worlds `step` needs: with one in the way, its command would refuse to run. */
const worldsInTheWay = (
	post: Post,
	fresh: PostStatus,
	step: NextStep,
): ReadonlyArray<WorldToFix> => {
	switch (step.tool) {
		case "draft_render":
		case "capcut_export":
			return fresh.unreadableWorlds;
		// Whether the approved draft is still the post's can't be told without the world.
		case "post_finalize":
			return fresh.canJudgeDraft ? [] : fresh.unreadableWorlds;
		case "image_generate":
			return worldsForImages(fresh, beatsOfStep(post, step));
		default:
			return isScriptApproval(step, post.slug) ? fresh.unreadableWorlds : [];
	}
};

/** What to do about a world that can't be read: its fix, then what else helps when it's gone. */
const worldSteps = (post: Post, world: WorldToFix): ReadonlyArray<NextStep> => {
	const plain = modeOf(post) === "storyteller";
	const usedBy = plain ? beatsInWords(world.beats) : beatsNamed(world.beats);
	const fix = worldFixStep(
		world,
		plain ? lookFixWords(world, usedBy) : worldFixNote(world, usedBy),
	);
	switch (world.why) {
		case "gone": {
			const hasDraft = post.draft !== undefined;
			const item = `each as {"beat": ${world.beats[0]}, "world": "<world>"}`;
			return [
				fix,
				worldRemakeStep(
					world.name,
					plain
						? sameLookWords(hasDraft)
						: `makes it again, with the style the user says or confirms, never one you invent: post history has the style of each image made in ${world.name}, with the brand's own at its end, its model, and the avoid list if that model was sent it. Pass the avoid list and model too if the world had them, and ask about its draft hints and test scenes, which aren't recorded. Images already made stay${hasDraft ? ", and so does the draft if its draft hints are the same" : ""}; if it had reference pictures and they're gone too, the script needs the user's approval again, and its images may be made and paid for again`,
				),
				agentStep(
					"beat_set",
					{ post: post.slug, beats: "<beats>" },
					{
						or: true,
						note: plain
							? otherLookWords(usedBy, item, hasDraft)
							: `once the user chose another world for ${usedBy} (world list), ${item}: the script then needs the user's approval again, and images made in ${world.name} are made and paid for again, except imported ones. One the user picked stays only if neither world has reference pictures and the image it carries on from stays too${hasDraft ? ". If any image or draft hint changes, the draft needs a new render and review" : ""}`,
					},
				),
			];
		}
		case "broken":
		case "unopenable":
			return [fix];
	}
};

/**
 * `steps` with the fix of each unreadable world before the first step that needs one, so nobody is
 * sent to a command that can only fail. A step marked `or` replaces the one before it, so the fix
 * goes before the whole group. Every step stays: a later one may not need the world.
 */
export const withWorldSteps = (
	post: Post,
	fresh: PostStatus,
	steps: ReadonlyArray<NextStep>,
): ReadonlyArray<NextStep> => {
	const blockedAt = steps.findIndex((step) => worldsInTheWay(post, fresh, step).length > 0);
	const blockedStep = steps[blockedAt];
	if (blockedStep === undefined) return steps;

	const groupStart = steps.slice(0, blockedAt + 1).findLastIndex(({ or }) => or !== true);
	return [
		...steps.slice(0, groupStart),
		...worldsInTheWay(post, fresh, blockedStep).flatMap((world) => worldSteps(post, world)),
		...steps.slice(groupStart),
	];
};
