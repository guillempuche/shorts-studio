// What the review page sends to record: one batch of decisions and edits, signed together with
// one passkey touch. Each item names the version of what it decides on, as the page showed it,
// so a batch made on something that changed since is refused whole.

import { Decision } from "@shorts-studio/domain/decision";
import { CarouselPlatform } from "@shorts-studio/domain/manifest/carousel";
import { WorldName } from "@shorts-studio/domain/manifest/world";
import { Slug } from "@shorts-studio/domain/post";
import { Schema } from "effect";

const Text = Schema.String.check(Schema.isMaxLength(20_000));
const Line = Schema.String.check(Schema.isMaxLength(2_000));
/** A note on one beat or slide: the commands join them with ";", so one can't hold it. */
const NumberedNote = Line.check(Schema.isPattern(/^[^;]*$/u, { message: "A note can't hold ;" }));
const Index = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));
const Version = Schema.NonEmptyString.check(Schema.isMaxLength(200));
/** Waiting notes the summary listed: the decision takes in only these. */
const NoteIds = Schema.Array(Schema.NonEmptyString).check(Schema.isMaxLength(200));

const item = <const Kind extends string, Fields extends Schema.Struct.Fields>(
	kind: Kind,
	fields: Fields,
) => Schema.Struct({ kind: Schema.tag(kind), post: Slug, version: Version, ...fields });

/** Approve the script, its prompts, worlds and pictures as the page showed them. */
export const ApproveScript = item("approve-script", {});

/** Review the draft the page played. */
export const ReviewDraft = item("review-draft", {
	decision: Decision,
	note: Schema.optionalKey(Line),
	beatNotes: Schema.optionalKey(
		Schema.Array(Schema.Struct({ beat: Index, note: NumberedNote })).check(Schema.isMaxLength(200)),
	),
	notes: NoteIds,
});

/** Review one platform's carousel; `version` is its render. */
export const ReviewCarousel = item("review-carousel", {
	platform: CarouselPlatform,
	decision: Decision,
	note: Schema.optionalKey(Line),
	slideNotes: Schema.optionalKey(
		Schema.Array(
			Schema.Struct({
				slide: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
				note: NumberedNote,
			}),
		).check(Schema.isMaxLength(50)),
	),
	notes: NoteIds,
});

/** Pick or reject an attempt; `version` is the attempt its beat showed. */
export const JudgeAttempt = item("judge-attempt", {
	attempt: Schema.NonEmptyString,
	verdict: Schema.Literals(["pick", "reject"]),
	reason: Schema.optionalKey(Line),
});

/** Replace the script's text. */
export const EditScript = item("edit-script", { text: Text.check(Schema.isNonEmpty()) });

/** Replace the hook, the on-screen title; "" removes it. */
export const EditHook = item("edit-hook", { hook: Line });

/** Replace one beat's image prompt; it stays approved, and its image goes out of date. */
export const EditPrompt = item("edit-prompt", {
	beat: Index,
	prompt: Line.check(Schema.isNonEmpty()),
});

/** Respell one caption word, or drop it. */
export const EditCaption = item("edit-caption", {
	word: Index,
	text: Schema.optionalKey(Line),
	drop: Schema.optionalKey(Schema.Literal(true)),
});

/** Pick the look offered in `world` for the opening; `version` is the looks the page showed. */
export const PickLook = item("look-pick", { world: WorldName });

export const BatchItem = Schema.Union([
	EditScript,
	EditHook,
	EditPrompt,
	EditCaption,
	ApproveScript,
	ReviewDraft,
	ReviewCarousel,
	JudgeAttempt,
	PickLook,
]);
export type BatchItem = typeof BatchItem.Type;

/** Edits apply before decisions, so "rewrite the script and approve it" is one touch. */
export const EDIT_KINDS: ReadonlySet<BatchItem["kind"]> = new Set([
	"edit-script",
	"edit-hook",
	"edit-prompt",
	"edit-caption",
]);

export const Batch = Schema.Struct({
	items: Schema.Array(BatchItem).check(Schema.isMinLength(1), Schema.isMaxLength(500)),
});
export type Batch = typeof Batch.Type;

/** The batch as the page sends it: JSON text, which is what the passkey signed. */
export const BatchText = Schema.fromJsonString(Batch);

/** Input from the page is decoded whole and strictly: every problem named, no key unknown. */
export const STRICT = { errors: "all", onExcessProperty: "error" } as const;

/** The items in the order they apply: edits first, then decisions, each kind as sent. */
export const inApplyOrder = (items: ReadonlyArray<BatchItem>): ReadonlyArray<BatchItem> => [
	...items.filter((it) => EDIT_KINDS.has(it.kind)),
	...items.filter((it) => !EDIT_KINDS.has(it.kind)),
];
