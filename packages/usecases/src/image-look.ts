// What a beat's image request says besides its own prompt: the role of each picture sent with it,
// its world's style, the brand's style and what to avoid. One place builds both what is sent and
// what is recorded, so the attempt's record is exactly the request.
//
// Whether an image or a saved request still fits its beat is decided by the beat's own inputs:
// its prompt, its seed and its approved pictures. A new style, world text or model never makes a
// paid image be paid for again: `--reroll` and `--try` do that, when the user asks.

import { ownerOf, sameReferences } from "@shorts-studio/domain/characters";
import {
	type ExportedLook,
	LINE_PARAMETERS,
	lostInPaste,
	pasteable,
} from "@shorts-studio/domain/images/midjourney";
import type { Reference } from "@shorts-studio/domain/manifest/characters";
import type { WorldName } from "@shorts-studio/domain/manifest/world";
import type { Model } from "@shorts-studio/domain/models";
import type { Beat } from "@shorts-studio/domain/post";
import { avoidPhrase } from "@shorts-studio/domain/world";
import type { Context } from "./context.ts";
import type { UsableWorld } from "./worlds.ts";

/** The part of a world a request carries, as it was when the request was planned. */
export interface SentWorld {
	readonly name: WorldName;
	readonly style: string;
	readonly avoid: ReadonlyArray<string>;
}

export const sentWorldOf = ({ name, world }: UsableWorld): SentWorld => ({
	name,
	style: world.style.trim(),
	avoid: world.avoid ?? [],
});

/**
 * How a world's avoid list reaches a model: in its negative-prompt field, as a "Leave out:"
 * sentence for a model that reads exclusions, or not at all. Most models draw what a prompt names,
 * even to forbid it (docs/research/image-prompting.md), so a list they'd misread isn't sent.
 */
export type AvoidRoute = "negative" | "exclude" | "omitted";

export const avoidRouteOf = (model: Pick<Model, "negativePrompt" | "avoid">): AvoidRoute =>
	model.negativePrompt !== undefined
		? "negative"
		: model.avoid === "exclude"
			? "exclude"
			: "omitted";

/** The text of one image request. */
export interface ImageText {
	readonly prompt: string;
	readonly negativePrompt?: string | undefined;
}

/** The pictures a request is sent with, in the order sent, and the traits of their characters. */
export interface SentPictures {
	readonly references: ReadonlyArray<Reference>;
	/** Each character's traits, by name, for those that have some. */
	readonly traits: ReadonlyMap<string, string>;
}

const NO_PICTURES: SentPictures = { references: [], traits: new Map() };

const brandStyle = (ctx: Context): string | undefined =>
	ctx.brand.imagePrompt?.suffix?.trim() || undefined;

/** "Image 3" or "Images 1–2", counting from 1 in the order the pictures are sent. */
const imagesLabel = (first: number, count: number): string =>
	count === 1 ? `Image ${first}` : `Images ${first}–${first + count - 1}`;

/**
 * One line per character, one for the world's pictures, then one for the beat before's image,
 * giving each run of pictures its
 * role. Every image model's maker asks for this: unnamed, a style picture gets copied as content.
 */
const pictureLines = ({ references, traits }: SentPictures): ReadonlyArray<string> => {
	const lines: Array<string> = [];
	let index = 0;
	while (index < references.length) {
		const first = references[index] as Reference;
		let count = 1;
		while (
			index + count < references.length &&
			ownerOf(references[index + count] as Reference) === ownerOf(first)
		) {
			count += 1;
		}
		const label = imagesLabel(index + 1, count);
		if ("character" in first) {
			const characterTraits = traits.get(first.character);
			const who =
				characterTraits === undefined ? first.character : `${first.character} (${characterTraits})`;
			lines.push(
				`${label} ${count === 1 ? "shows" : "show"} ${who}: keep how they look, do not redesign them`,
			);
		} else if ("beat" in first) {
			lines.push(
				`${label} is the moment just before this one: carry on from it, keeping the same people, place and light`,
			);
		} else {
			lines.push(
				`${label} ${count === 1 ? "sets" : "set"} the look only: take the light, colour and texture, not what ${count === 1 ? "it shows" : "they show"}`,
			);
		}
		index += count;
	}
	return lines;
};

/** A part as a sentence: trimmed, with a full stop unless it already ends a sentence. */
const sentence = (part: string): string => {
	// A prompt written as a list often ends in a comma: "a red door," must not become "a red door,."
	const trimmed = part.trim().replace(/[\s,;:]+$/u, "");
	return /[.!?]$/u.test(trimmed) ? trimmed : `${trimmed}.`;
};

/**
 * The beat's prompt, then a line giving each picture its role, then its world's style and the
 * brand's, each its own sentence, and what to avoid where the model reads exclusions. Model makers
 * ask for a described scene with the subject first, not a list of keywords. The brand's style
 * stays last among the looks: it's the brand's own rules, kept whatever world a post is in. With
 * nothing to add, the beat's prompt is sent exactly as written.
 */
export const imageTextOf = (
	ctx: Context,
	prompt: string,
	world: SentWorld | undefined,
	model: Pick<Model, "negativePrompt" | "avoid">,
	pictures: SentPictures = NO_PICTURES,
): ImageText => {
	const avoid = world === undefined || world.avoid.length === 0 ? undefined : world.avoid;
	const route = avoid === undefined ? undefined : avoidRouteOf(model);
	const worldStyle = world?.style === undefined || world.style === "" ? undefined : world.style;
	const brand = brandStyle(ctx);
	const extras = [
		...pictureLines(pictures),
		...(worldStyle === undefined ? [] : [`Style: ${worldStyle}`]),
		...(brand === undefined ? [] : [brand]),
		...(route === "exclude" && avoid !== undefined ? [`Leave out: ${avoid.join(", ")}`] : []),
	];
	return {
		prompt: extras.length === 0 ? prompt : [prompt, ...extras].map(sentence).join(" "),
		...(route === "negative" && avoid !== undefined ? { negativePrompt: avoid.join(", ") } : {}),
	};
};

/** A beat's line for Midjourney, pasted by the user into its own app. */
export interface MidjourneyLine {
	/** What it shows, without parameters: what a download's written prompt is matched against. */
	readonly text: string;
	/** The whole line to paste: the text, `--no` with the avoid list, then the pinned parameters. */
	readonly line: string;
	/** Whether `--` or `::` was taken out of the beat's own words. */
	readonly cleaned: boolean;
	/** The look it was written with, for the record of the images made from it. */
	readonly look: ExportedLook;
}

/**
 * The beat's prompt as a Midjourney line: the prompt, each character's traits, the world's style
 * and the brand's, each its own sentence, then `--no` with the world's avoid list, which Midjourney
 * reads as exclusions. No picture roles: pictures uploaded on its site have no positions. The
 * prompt always ends in a full stop, so a download's written prompt shows where it ends.
 */
export const midjourneyLineOf = (
	ctx: Context,
	prompt: string,
	world: SentWorld | undefined,
	traits: ReadonlyMap<string, string>,
): MidjourneyLine => {
	const worldStyle = world?.style === undefined || world.style === "" ? undefined : world.style;
	const brand = brandStyle(ctx);
	const written = [
		prompt,
		...[...traits].map(([name, description]) => `${name}: ${description}`),
		...(worldStyle === undefined ? [] : [`Style: ${worldStyle}`]),
		...(brand === undefined ? [] : [brand]),
	]
		.map(sentence)
		.join(" ");
	const text = pasteable(written);
	const avoid = (world?.avoid ?? []).map(pasteable).filter((item) => item !== "");
	return {
		text,
		line: [text, ...(avoid.length === 0 ? [] : [`--no ${avoid.join(", ")}`]), LINE_PARAMETERS].join(
			" ",
		),
		cleaned: lostInPaste(written),
		look: lookRecordOf(ctx, world),
	};
};

/**
 * The text as built before prompts became sentences, kept only for the hashes that name a request
 * (`imageInputHash`, a world sample's): a new wording must not make paid images or tries look new
 * and be bought again.
 */
export const legacyImageText = (
	ctx: Context,
	prompt: string,
	world: SentWorld | undefined,
	model: Pick<Model, "negativePrompt">,
): ImageText => {
	const avoid = world === undefined || world.avoid.length === 0 ? undefined : world.avoid;
	const avoidInPrompt = avoid !== undefined && model.negativePrompt === undefined;
	const phrases = [
		prompt,
		world?.style,
		brandStyle(ctx),
		...(avoidInPrompt ? [avoidPhrase(avoid)] : []),
	].filter((phrase) => phrase !== undefined && phrase !== "");
	return {
		prompt: phrases.join(", "),
		...(avoid !== undefined && !avoidInPrompt ? { negativePrompt: avoid.join(", ") } : {}),
	};
};

/** The styles added to the prompt, for the record: the world's, then the brand's. */
export const styleOf = (ctx: Context, world?: SentWorld): string | undefined =>
	[world?.style, brandStyle(ctx)]
		.filter((style) => style !== undefined && style !== "")
		.join(", ") || undefined;

/** The look of an image made in `world`, as its attempt records it: empty with no look at all. */
export const lookRecordOf = (ctx: Context, world?: SentWorld): ExportedLook => {
	const style = styleOf(ctx, world);
	return {
		...(world === undefined ? {} : { world: world.name }),
		...(style === undefined ? {} : { style }),
		...(world === undefined || world.avoid.length === 0 ? {} : { avoid: world.avoid }),
	};
};

/** What an image or a saved request was made from, as it records it. */
export interface MadeFrom {
	/** The world it was made in; none before worlds. */
	readonly world?: string | undefined;
	readonly prompt?: string | undefined;
	readonly seed: number;
	readonly references?: ReadonlyArray<Reference> | undefined;
}

/**
 * Whether an image or request made from `made` still fits `beat` made with `seed` and
 * `references` in `world`: the same prompt, seed, pictures and world. A world's text may have
 * changed since, which doesn't count; a beat moved to another world does. One made before prompts
 * were recorded is judged by `legacyFits`, its hash as earlier versions computed it.
 */
export const fitsBeat = (
	made: MadeFrom,
	beat: Beat,
	seed: number,
	references: ReadonlyArray<Reference>,
	world: string | undefined,
	legacyFits: () => boolean,
): boolean =>
	made.prompt === undefined
		? legacyFits()
		: made.world === world &&
			made.prompt === beat.prompt &&
			made.seed === seed &&
			sameReferences(made.references, references);
