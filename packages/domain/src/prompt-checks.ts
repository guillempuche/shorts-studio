// Words in an image prompt that image models' makers call useless or harmful, said as warnings:
// a prompt is still saved, since the user may know better. The evidence is in
// docs/research/image-prompting.md.

/** Tags that add nothing to a modern model's image, per Black Forest Labs' guide. */
export const QUALITY_TAGS: ReadonlyArray<string> = [
	"masterpiece",
	"best quality",
	"high quality",
	"8k",
	"4k",
	"highly detailed",
	"ultra detailed",
	"ultra-detailed",
	"ultra realistic",
	"ultra-realistic",
	"ultrarealistic",
	"hyperrealistic",
	"hyper-realistic",
	"trending on artstation",
];

/** Each match once, as first written, however its case differs later. */
const firstOfEach = (matches: Iterable<RegExpMatchArray>): ReadonlyArray<string> => {
	const seen = new Map<string, string>();
	for (const [match] of matches) {
		if (!seen.has(match.toLowerCase())) seen.set(match.toLowerCase(), match);
	}
	return [...seen.values()];
};

const escaped = (words: string): string => words.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");

// Whole tags only: the lookarounds keep "8k" out of "48k" and "masterpiece" out of "masterpieces".
const QUALITY_TAG = new RegExp(
	`(?<![\\w-])(${QUALITY_TAGS.map(escaped).join("|")})(?![\\w-])`,
	"giu",
);

// "no people", "without text": a model that misreads exclusions draws what they name.
const NEGATIVE_PHRASE = /(?<![\w-])(?:no|without)\s+[\p{L}\d][\p{L}\d-]*/giu;

/** How many words `text` has. */
export const wordCount = (text: string): number =>
	text.split(/\s+/u).filter((word) => word !== "").length;

/** What a prompt is checked against: the image model in use. */
export interface PromptCheckModel {
	/** The prompt length its maker advises, when one is given. */
	readonly maxWords?: number | undefined;
	/**
	 * Whether it draws what "no …" names. Models that read exclusions, such as GPT Image and Nano
	 * Banana, keep those things out; FLUX draws them. Unknown counts as drawing them.
	 */
	readonly drawsNegatives?: boolean | undefined;
}

/** What to change in a prompt or style for `model`, one sentence each, or none. */
export const promptWarnings = (
	text: string,
	{ maxWords, drawsNegatives = true }: PromptCheckModel = {},
): ReadonlyArray<string> => {
	const warnings: Array<string> = [];
	const tags = firstOfEach(text.matchAll(QUALITY_TAG));
	if (tags.length > 0) {
		warnings.push(
			`${tags.map((tag) => `"${tag}"`).join(", ")} ${tags.length === 1 ? "adds" : "add"} nothing: name the light, lens or film instead.`,
		);
	}
	const negatives = drawsNegatives ? firstOfEach(text.matchAll(NEGATIVE_PHRASE)) : [];
	if (negatives.length > 0) {
		warnings.push(
			`${negatives.map((phrase) => `"${phrase}"`).join(", ")} may draw what ${negatives.length === 1 ? "it names" : "they name"}: say what the image shows instead, e.g. "an empty street" for "no people".`,
		);
	}
	const words = wordCount(text);
	if (maxWords !== undefined && words > maxWords) {
		warnings.push(
			`${words} words, over the ${maxWords} its model reads best: keep the subject, the light and the framing.`,
		);
	}
	return warnings;
};
