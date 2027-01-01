// What the page sends the server, decoded there whole and strictly (`STRICT`).

import { CarouselPlatform, NoteText } from "@shorts-studio/manifest";
import { Schema } from "effect";

/** A note on the draft, as the page sends it: the paused time, the text, the draft it was on. */
export const DraftNoteBody = Schema.Struct({
	seconds: Schema.Finite.check(
		Schema.isGreaterThanOrEqualTo(0, { message: "A moment can't come before the start" }),
	),
	text: NoteText,
	draftHash: Schema.NonEmptyString,
});
export type DraftNoteBody = typeof DraftNoteBody.Type;

/** A note on one platform's slide, from the render the page showed. */
export const SlideNoteBody = Schema.Struct({
	platform: CarouselPlatform,
	slide: Schema.Int.check(
		Schema.isGreaterThanOrEqualTo(1, { message: "Slides are counted from 1" }),
	),
	render: Schema.NonEmptyString,
	text: NoteText,
});
export type SlideNoteBody = typeof SlideNoteBody.Type;

/** Bytes as WebAuthn's JSON carries them. */
export const Base64Url = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_-]+$/u));

/** A passkey's assertion as the page sends it (`AuthenticationResponseJSON`). */
const Assertion = Schema.Struct({
	id: Base64Url,
	rawId: Base64Url,
	type: Schema.Literal("public-key"),
	authenticatorAttachment: Schema.optionalKey(Schema.Literals(["platform", "cross-platform"])),
	clientExtensionResults: Schema.Struct({}),
	response: Schema.Struct({
		clientDataJSON: Base64Url,
		authenticatorData: Base64Url,
		signature: Base64Url,
		userHandle: Schema.optionalKey(Base64Url),
	}),
});

/** What the page posts to record a batch: the nonce, the batch's text, and the signature over both. */
export const Submission = Schema.Struct({
	nonce: Schema.NonEmptyString,
	batch: Schema.String.check(Schema.isMaxLength(256_000)),
	assertion: Assertion,
});
export type Submission = typeof Submission.Type;

/** What the page posts for the Mac to confirm: the same, with no signature. */
export const Unsigned = Schema.Struct({
	nonce: Submission.fields.nonce,
	batch: Submission.fields.batch,
});
export type Unsigned = typeof Unsigned.Type;
