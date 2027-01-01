// What the Mac's prompt says a batch records: macOS writes `"shorts-studio" is trying to`, then
// these words. They come from the batch the server will record, never from the page, and never
// leave an approval out: every kind of item has words of its own, a decision is said with its own
// post until there are too many to read, and nothing is cut off at the end.

import { listed } from "@shorts-studio/kernel";
import type { BatchItem } from "@shorts-studio/review-contract";

/** Posts named one by one; with more, the words count what is recorded instead. */
const MAX_POSTS_NAMED = 3;
/**
 * A person reads this much before touching the sensor (tried with one person on 2026-12-29). A
 * target, not a limit: past it the words get shorter, and still leave nothing out.
 */
const MAX_WORDS_LENGTH = 260;
const MAX_NAME_LENGTH = 40;

/** A post as the prompt names it: its card's heading on the page. */
export interface NamedPost {
	readonly slug: string;
	readonly title?: string | undefined;
	/** Its script is approved already, so approving it is approving it again. */
	readonly approved?: boolean;
}

/** What one kind of item records, for one of them and for several. */
type Said =
	| { readonly is: "edit"; readonly one: string; readonly many: (n: number) => string }
	| {
			readonly is: "decision";
			/** "your approval of", which several things decided alike can share. */
			readonly verb: string;
			readonly one: string;
			readonly many: (n: number) => string;
			/** "a picture for", not "a picture of": the post isn't what's in it. */
			readonly joins: "of" | "for";
	  };

const PLATFORM = { instagram: "Instagram", tiktok: "TikTok" } as const;

const DECIDED = {
	approve: "your approval of",
	fix: "your request for fixes to",
	reject: "your rejection of",
} as const;

/** `approved`: the item's post has its script approved already. */
const saidOf = (item: BatchItem, approved: boolean): Said => {
	switch (item.kind) {
		case "edit-script":
			return {
				is: "edit",
				one: "your changes to the script",
				many: (n) => `your changes to ${n} scripts`,
			};
		case "edit-hook":
			return {
				is: "edit",
				one: "your change to the hook",
				many: (n) => `your changes to ${n} hooks`,
			};
		case "edit-prompt":
			return {
				is: "edit",
				one: "your change to an image prompt",
				many: (n) => `your changes to ${n} image prompts`,
			};
		case "edit-caption":
			return {
				is: "edit",
				one: "your change to a caption word",
				many: (n) => `your changes to ${n} caption words`,
			};
		case "approve-script":
			return approved
				? {
						is: "decision",
						verb: DECIDED.approve,
						one: "the script again",
						many: (n) => `${n} scripts again`,
						joins: "for",
					}
				: {
						is: "decision",
						verb: DECIDED.approve,
						one: "the script",
						many: (n) => `${n} scripts`,
						joins: "of",
					};
		case "review-draft":
			return {
				is: "decision",
				verb: DECIDED[item.decision],
				one: "the draft video",
				many: (n) => `${n} draft videos`,
				joins: "of",
			};
		case "review-carousel": {
			const platform = PLATFORM[item.platform];
			return {
				is: "decision",
				verb: DECIDED[item.decision],
				one: `the ${platform} slides`,
				many: (n) => `${n} sets of ${platform} slides`,
				joins: "of",
			};
		}
		case "judge-attempt":
			return {
				is: "decision",
				verb: item.verdict === "pick" ? "your pick of" : DECIDED.reject,
				one: "a picture",
				many: (n) => `${n} pictures`,
				joins: "for",
			};
		case "look-pick":
			return {
				is: "decision",
				verb: "your pick of",
				one: `the ${item.world} look`,
				many: (n) => `${n} looks`,
				joins: "for",
			};
	}
};

/** The items of one sort, counted. */
interface Group {
	readonly said: Said;
	readonly n: number;
}

/** What a group of items of one sort is called: "the script", "3 scripts". */
const thingOf = ({ said, n }: Group): string => (n === 1 ? said.one : said.many(n));

/** What `items` say, in order, those of the same sort counted together. */
const groupsOf = (items: ReadonlyArray<Said>): ReadonlyArray<Group> => {
	const groups = new Map<string, Group>();
	for (const said of items) {
		// The words for several name no world, so picks of different looks count as one sort.
		const key = `${said.is === "decision" ? said.verb : ""} ${said.many(2)}`;
		groups.set(key, { said, n: (groups.get(key)?.n ?? 0) + 1 });
	}
	return [...groups.values()];
};

/** Every group of `items` in its own words, and the word that joins them to their post. */
const phrasesOf = (items: ReadonlyArray<Said>) => {
	const groups = groupsOf(items);
	const last = groups.at(-1)?.said;
	return {
		text: listed(
			groups.map((group) =>
				group.said.is === "edit" ? thingOf(group) : `${group.said.verb} ${thingOf(group)}`,
			),
		),
		joins: last?.is === "decision" ? last.joins : "of",
	};
};

const editsCounted = (n: number): string => (n === 1 ? "your edit" : `your ${n} edits`);

/** One post's items said shorter: its edits only counted, what was decided alike named together. */
const shortPhrasesOf = (items: ReadonlyArray<Said>) => {
	const edits = items.filter((said) => said.is === "edit").length;
	const byVerb = new Map<string, ReadonlyArray<string>>();
	let joins: "of" | "for" | "to" = "to";
	for (const group of groupsOf(items)) {
		if (group.said.is === "edit") continue;
		const { verb } = group.said;
		byVerb.set(verb, [...(byVerb.get(verb) ?? []), thingOf(group)]);
		joins = group.said.joins;
	}
	return {
		text: listed([
			...(edits === 0 ? [] : [editsCounted(edits)]),
			...[...byVerb].map(([verb, things]) => `${verb} ${listed(things)}`),
		]),
		joins,
	};
};

/**
 * `name` as the prompt can show it between quotes: on one line, with no quotes of its own, nor
 * marks that look like them, and no control or direction characters, which could make it read as
 * other words.
 */
const plainName = (name: string): string => {
	const line = name
		// Characters no font draws, which would also tell two names apart that look the same.
		.replace(/\p{Default_Ignorable_Code_Point}+/gu, "")
		.replace(/[\p{C}\p{Z}\s]+/gu, " ")
		.replace(/[\p{Quotation_Mark}″‶‴ʺˮ❝❞❠]/gu, "'")
		.trim();
	const letters = [...line];
	return letters.length <= MAX_NAME_LENGTH
		? line
		: `${letters
				.slice(0, MAX_NAME_LENGTH - 1)
				.join("")
				.trimEnd()}…`;
};

/** Each post's name in quotes, with its slug beside it when another post shares it. */
export const namesOf = (posts: ReadonlyArray<NamedPost>): ReadonlyMap<string, string> => {
	const named = posts.map(({ slug, title }) => ({ slug, name: plainName(title ?? "") || slug }));
	return new Map(
		named.map(({ slug, name }) => {
			const shared = named.some((other) => other.slug !== slug && other.name === name);
			return [slug, shared ? `“${name}” (${slug})` : `“${name}”`];
		}),
	);
};

/**
 * The words for `items`, which `posts` names: every post there is, so a name two of them share is
 * told apart even when only one is in the batch. A decision keeps its own post beside it, so
 * approving one and approving another never read the same; only edits are counted instead, until
 * more posts are decided than a person would read.
 */
export const promptWords = (
	items: ReadonlyArray<BatchItem>,
	posts: ReadonlyArray<NamedPost>,
): string => {
	const names = namesOf(posts);
	const slugs = [...new Set(items.map((item) => item.post))];
	const approved = new Set(posts.flatMap((post) => (post.approved === true ? [post.slug] : [])));
	const saidIn = (batchItems: ReadonlyArray<BatchItem>) =>
		batchItems.map((item) => saidOf(item, approved.has(item.post)));
	const ofPost = (slug: string) => saidIn(items.filter((item) => item.post === slug));
	const said = (slug: string, phrases: typeof phrasesOf | typeof shortPhrasesOf) => {
		const { text, joins } = phrases(ofPost(slug));
		return `${text} ${joins} ${names.get(slug) ?? `“${slug}”`}`;
	};

	const few = slugs.length <= MAX_POSTS_NAMED;
	const words = `record ${listed(slugs.map((slug) => said(slug, phrasesOf)))}`;
	if (few && words.length <= MAX_WORDS_LENGTH) return words;

	const decided = slugs.filter((slug) => ofPost(slug).some((said) => said.is === "decision"));
	if (few || (decided.length > 0 && decided.length <= MAX_POSTS_NAMED)) {
		const named = few ? slugs : decided;
		const others = slugs.filter((slug) => !named.includes(slug));
		const edits = items.filter((item) => others.includes(item.post)).length;
		return `record ${listed([
			...named.map((slug) => said(slug, shortPhrasesOf)),
			...(others.length === 0
				? []
				: [
						`${editsCounted(edits)} to ${others.length} other post${others.length === 1 ? "" : "s"}`,
					]),
		])}`;
	}
	return `record ${phrasesOf(saidIn(items)).text}, across ${slugs.length} posts`;
};
