// What a beat's image request says besides its own prompt: its world's style, the brand's style
// and what to avoid. One place builds both what is sent and what is recorded, so the attempt's
// record is exactly the request.
//
// Whether an image or a saved request still fits its beat is decided by the beat's own inputs:
// its prompt, its seed and its approved pictures. A new style, world text or model never makes a
// paid image be paid for again: `--reroll` and `--try` do that, when the user asks.

import { type Reference, sameReferences } from "@shorts-studio/domain/characters";
import type { Model } from "@shorts-studio/domain/models";
import type { Beat } from "@shorts-studio/domain/post";
import { avoidPhrase, type WorldName } from "@shorts-studio/domain/world";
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

/** How a world's avoid list reaches a model: in its negative-prompt field, or as "no …" words. */
export type AvoidRoute = "prompt" | "negative";

export const avoidRouteOf = (model: Pick<Model, "negativePrompt">): AvoidRoute =>
	model.negativePrompt === undefined ? "prompt" : "negative";

/** The text of one image request. */
export interface ImageText {
	readonly prompt: string;
	readonly negativePrompt?: string | undefined;
}

const brandStyle = (ctx: Context): string | undefined =>
	ctx.brand.imagePrompt?.suffix?.trim() || undefined;

/**
 * The beat's prompt, then its world's style, then the brand's, then what to avoid when the model
 * has no field for it. The brand's style stays last among the positive phrases: it's the brand's
 * own rules, kept whatever world a post is in. With no world, exactly what was sent before worlds.
 */
export const imageTextOf = (
	ctx: Context,
	prompt: string,
	world: SentWorld | undefined,
	model: Pick<Model, "negativePrompt">,
): ImageText => {
	const avoid = world === undefined || world.avoid.length === 0 ? undefined : world.avoid;
	const avoidInPrompt = avoid !== undefined && avoidRouteOf(model) === "prompt";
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
