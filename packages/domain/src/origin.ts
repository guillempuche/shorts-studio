import { Schema } from "effect";

/** Who made a post's audio or a beat's clip: the user, someone else (a saved reel), or an AI. */
export const Origin = Schema.Literals(["mine", "others", "ai"]);
export type Origin = typeof Origin.Type;
