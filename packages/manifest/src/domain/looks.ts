// The part of render/numbers's schema that post.json stores, kept with the manifest so every context
// that reads a post can decode it. The rules that use it are in packages/domain/src/render/numbers.ts.

import { Schema } from "effect";

export const Grade = Schema.Literals(["neutral", "warm-film", "cool", "faded", "mono"]);

export type Grade = typeof Grade.Type;

export const Grain = Schema.Literals(["fine", "heavy"]);

export type Grain = typeof Grain.Type;

export const Glow = Schema.Literals(["soft", "strong"]);

export type Glow = typeof Glow.Type;
