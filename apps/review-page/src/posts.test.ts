// The page's posts as reads bring them in: one post read again when it changed, a gone one
// dropped, and an older answer never replacing a newer one.

import type { PostOnPage } from "@shorts-studio/review-contract";
import { describe, expect, it } from "vitest";
import { NO_POSTS, readsOf, withAll, withOne, without } from "./posts.ts";

/** A post as the server sends it, told apart by its next step. */
const post = (slug: string, next = "first"): PostOnPage =>
	({ slug, next }) as unknown as PostOnPage;

const nextOf = (p: PostOnPage | undefined) => (p as unknown as { next: string } | undefined)?.next;

describe("the page's posts", () => {
	it("should read one changed post again, and leave the others as they are", () => {
		// GIVEN five posts read at once
		const all = withAll(
			NO_POSTS,
			["a", "b", "c", "d", "e"].map((slug) => post(slug)),
			1,
			100,
		);

		// WHEN post c is read again
		const after = withOne(all, post("c", "second"), 2, 200);

		// THEN only c is new, in its place, with its own read time
		expect(after.posts.map((p) => p.slug)).toEqual(["a", "b", "c", "d", "e"]);
		expect(after.posts.map(nextOf)).toEqual(["first", "first", "second", "first", "first"]);
		expect(after.readAt).toMatchObject({ a: 100, c: 200 });
	});

	it("should never let an older answer replace a newer one", () => {
		// GIVEN post a read again by read 3
		const fresh = withOne(withAll(NO_POSTS, [post("a")], 1, 100), post("a", "third"), 3, 300);

		// WHEN read 2 of everything, started earlier, answers last, and so does an old read of a alone
		const late = withOne(
			withAll(fresh, [post("a", "second"), post("b")], 2, 250),
			post("a", "old"),
			2,
			260,
		);

		// THEN a stays as read 3 gave it, and b comes in
		expect(late.posts.map(nextOf)).toEqual(["third", "first"]);
		expect(late.readAt).toMatchObject({ a: 300, b: 250 });
	});

	it("should drop a post that left, and add one that came", () => {
		// GIVEN two posts
		const all = withAll(NO_POSTS, [post("a"), post("b")], 1, 100);

		// WHEN a leaves and c comes
		const after = withOne(without(all, "a"), post("c"), 2, 200);

		// THEN the page shows b and c
		expect(after.posts.map((p) => p.slug)).toEqual(["b", "c"]);
		expect(after.readBy).toEqual({ b: 1, c: 2 });
	});
});

describe("a change message", () => {
	it("should name the posts to read again and those that are gone", () => {
		// GIVEN the stream's message
		const data = JSON.stringify([
			{ slug: "a", parts: ["post"] },
			{ slug: "b", parts: ["gone"] },
		]);

		// THEN it reads a again and drops b
		expect(readsOf(data)).toEqual({ changed: ["a"], gone: ["b"] });
	});

	it.each(["not json", "{}", '[{"slug": 3}]'])("should read everything for %s", (data) => {
		// GIVEN a message that isn't the stream's shape
		// WHEN the page reads it
		const reads = readsOf(data);

		// THEN it reads every post again
		expect(reads).toBeUndefined();
	});
});
