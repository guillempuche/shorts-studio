// The page's posts as reads bring them in: all at once when the page connects, one at a time when
// the change stream names a post. Each read has a number, so an older answer that arrives last
// never replaces a newer one, whether it read one post or all. Plain functions, tested under Node.

import type { PostChange, PostOnPage } from "@shorts-studio/review-contract";

export interface PostsState {
	/** The posts in the server's order. */
	readonly posts: ReadonlyArray<PostOnPage>;
	/** The number of the read each post came from. */
	readonly readBy: Readonly<Record<string, number>>;
	/** When each post was read, so only its pictures are fetched again. */
	readonly readAt: Readonly<Record<string, number>>;
}

export const NO_POSTS: PostsState = { posts: [], readBy: {}, readAt: {} };

/** Whether read `n` is newer than the one `slug` came from. */
const newer = (state: PostsState, slug: string, n: number) => n > (state.readBy[slug] ?? -1);

/**
 * Every post, as read `n` gave them at `at`: the page's posts become these, in their order, each
 * one a newer read already brought in kept as it is.
 */
export const withAll = (
	state: PostsState,
	posts: ReadonlyArray<PostOnPage>,
	n: number,
	at: number,
): PostsState => {
	const kept = new Map(state.posts.map((post) => [post.slug, post]));
	const readBy: Record<string, number> = {};
	const readAt: Record<string, number> = {};
	const merged = posts.map((post) => {
		const keptIsNewer = !newer(state, post.slug, n);
		readBy[post.slug] = keptIsNewer ? (state.readBy[post.slug] ?? n) : n;
		readAt[post.slug] = keptIsNewer ? (state.readAt[post.slug] ?? at) : at;
		return keptIsNewer ? (kept.get(post.slug) ?? post) : post;
	});
	return { posts: merged, readBy, readAt };
};

/** One post, as read `n` gave it at `at`, in its place; added at the end when it's new. */
export const withOne = (state: PostsState, post: PostOnPage, n: number, at: number): PostsState => {
	if (!newer(state, post.slug, n)) return state;
	const known = state.posts.some((p) => p.slug === post.slug);
	return {
		posts: known
			? state.posts.map((p) => (p.slug === post.slug ? post : p))
			: [...state.posts, post],
		readBy: { ...state.readBy, [post.slug]: n },
		readAt: { ...state.readAt, [post.slug]: at },
	};
};

/** The page without `slug`, a post that left the folder. */
export const without = (state: PostsState, slug: string): PostsState => {
	const { [slug]: _by, ...readBy } = state.readBy;
	const { [slug]: _at, ...readAt } = state.readAt;
	return { posts: state.posts.filter((post) => post.slug !== slug), readBy, readAt };
};

/** What a change message asks the page to read: the posts it names, and those that are gone. */
export interface Reads {
	readonly changed: ReadonlyArray<string>;
	readonly gone: ReadonlyArray<string>;
}

/**
 * A change message's posts, or undefined when it can't be read as one, which reads everything:
 * the stream sends the contract's `PostChange`s.
 */
export const readsOf = (data: string): Reads | undefined => {
	let parsed: unknown;
	try {
		parsed = JSON.parse(data);
	} catch {
		return undefined;
	}
	if (!Array.isArray(parsed)) return undefined;
	const changed: Array<string> = [];
	const gone: Array<string> = [];
	for (const change of parsed as ReadonlyArray<Partial<PostChange> | null>) {
		if (typeof change?.slug !== "string" || !Array.isArray(change.parts)) return undefined;
		(change.parts.includes("gone") ? gone : changed).push(change.slug);
	}
	return { changed, gone };
};
