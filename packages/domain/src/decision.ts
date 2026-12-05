// The user's decision on what they review: a post's draft, or one platform's carousel. Its own
// file, so the post and the carousel can share it without importing each other.

import { Schema } from "effect";

export const Decision = Schema.Literals(["approve", "fix", "reject"]);
export type Decision = typeof Decision.Type;
