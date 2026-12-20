// `copy set`: each platform's cover hook, description, hashtags and call to action (and
// YouTube's title), the text the user pastes when posting.
//
// Like `beat set`, it takes one platform by flags, several inline as JSON, or the same JSON from a
// file. A field left out keeps its value and an empty one removes it, so an agent can fix one
// field without repeating the rest. Every run rewrites the post's `copy.md`, ready to paste.

import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { cleanHashtags, copyMarkdown, warningsOf } from "@shorts-studio/domain/copy";
import { fail, type ShortsError } from "@shorts-studio/domain/errors";
import type { PostCopy } from "@shorts-studio/domain/manifest/copy";
import {
	CopyPlatform,
	type PlatformCopy,
	platformsOf,
} from "@shorts-studio/domain/manifest/platforms";
import type { Post } from "@shorts-studio/domain/post";
import { Effect, Schema } from "effect";
import type { Context } from "../context.ts";
import { fileStep, readText, writeFileAtomic } from "../files.ts";
import { inputFile, RELATIVE_PATH } from "../inputs.ts";
import { OutboxField, outboxWarningLines, syncOutbox } from "../manifest/outbox-sync.ts";
import { closedStruct, defineOperation, p } from "../operation.ts";
import { COPY_FILE, postDir, refuseArchived, updatePost } from "../post-store.ts";
import { NextFields, nextOf } from "./post.ts";

const textFields = {
	hook: Schema.optionalKey(Schema.String),
	description: Schema.optionalKey(Schema.String),
	/** As given: with or without `#`, checked when the copy is saved. */
	hashtags: Schema.optionalKey(Schema.Array(Schema.String)),
	cta: Schema.optionalKey(Schema.String),
};

/** One platform's changes: a field left out keeps its value, an empty one removes it. */
type CopyPatch = Schema.Struct.Type<typeof textFields> & { readonly title?: string };
type CopyPatches = { readonly [P in CopyPlatform]?: CopyPatch };

/**
 * Every platform's changes, as `--copy` and `--from` take them; a field a platform doesn't take
 * fails. Typed as plain patches: the closed struct's type adds a `never` index signature.
 */
const CopyPatches: Schema.Codec<CopyPatches, unknown> = closedStruct(
	{
		instagram: Schema.optionalKey(closedStruct(textFields, "Instagram's copy")),
		tiktok: Schema.optionalKey(closedStruct(textFields, "TikTok's copy")),
		youtube: Schema.optionalKey(
			closedStruct({ title: Schema.optionalKey(Schema.String), ...textFields }, "YouTube's copy"),
		),
	},
	"The copy",
);

const COPY_ITEM = `{"tiktok":{"description":"…","hashtags":["travel"],"cta":"…"},"youtube":{"title":"…"}}`;

const FORMS = `Pass one platform with --platform and its fields (--hook, --title, --description, --hashtags, --cta), several inline with --copy '${COPY_ITEM}', or the same JSON from a file with --from <copy.json>.`;

const decodeCopyFile = Schema.decodeUnknownEffect(Schema.fromJsonString(CopyPatches), {
	errors: "all",
});

const readPatches = Effect.fn("readPatches")(function* (path: string) {
	const file = yield* inputFile(
		path,
		"Write the copy to a JSON file first, or pass it with --copy.",
	);
	const text = yield* readText(file, "Write the copy to a JSON file first.");
	return yield* decodeCopyFile(text).pipe(
		Effect.mapError((error) =>
			fail("usage", `${file} isn't a post's copy:\n${error.message}`, `Use ${COPY_ITEM}.`),
		),
	);
});

interface CopySetInput {
	readonly copy: CopyPatches | undefined;
	readonly from: string | undefined;
	readonly platform: CopyPlatform | undefined;
	readonly hook: string | undefined;
	readonly title: string | undefined;
	readonly description: string | undefined;
	readonly hashtags: string | undefined;
	readonly cta: string | undefined;
}

/** The flags' one platform, as a patch. `--hashtags ""` is an empty list, which removes them. */
const flagPatch = (input: CopySetInput): Effect.Effect<CopyPatches, ShortsError> => {
	const { platform, hook, title, description, hashtags, cta } = input;
	if (platform === undefined) {
		return Effect.fail(
			fail("usage", "--hook, --title, --description, --hashtags and --cta need --platform.", FORMS),
		);
	}
	if (title !== undefined && platform !== "youtube") {
		return Effect.fail(
			fail(
				"usage",
				`--title is YouTube's; ${platform} has no title.`,
				"Leave --title out, or use --platform youtube.",
			),
		);
	}
	const patch: CopyPatch = {
		...(hook === undefined ? {} : { hook }),
		...(title === undefined ? {} : { title }),
		...(description === undefined ? {} : { description }),
		...(hashtags === undefined
			? {}
			: { hashtags: hashtags.split(",").filter((tag) => tag.trim() !== "") }),
		...(cta === undefined ? {} : { cta }),
	};
	return Effect.succeed({ [platform]: patch });
};

/** The changes to save, from exactly one of the three shapes. */
const patchesOf = (input: CopySetInput): Effect.Effect<CopyPatches, ShortsError> => {
	const anyField = [input.hook, input.title, input.description, input.hashtags, input.cta].some(
		(field) => field !== undefined,
	);
	const byFlags = input.platform !== undefined || anyField;
	const shapes = [input.copy !== undefined, input.from !== undefined, byFlags].filter(Boolean);
	if (shapes.length === 0) return Effect.fail(fail("usage", "Nothing to set.", FORMS));
	if (shapes.length > 1) {
		return Effect.fail(
			fail("usage", "--copy, --from and --platform each set copy; pass only one of them.", FORMS),
		);
	}
	if (input.copy !== undefined) return Effect.succeed(input.copy);
	if (input.from !== undefined) return readPatches(input.from);
	if (!anyField) {
		return Effect.fail(fail("usage", `Nothing to set for ${input.platform}.`, FORMS));
	}
	return flagPatch(input);
};

/** Fails naming every hashtag that isn't one word, before anything is saved. */
const checkHashtags = (
	patches: CopyPatches,
	byFlags: boolean,
): Effect.Effect<void, ShortsError> => {
	const bad = Object.values(patches).flatMap((patch) => cleanHashtags(patch?.hashtags ?? []).bad);
	if (bad.length === 0) return Effect.void;
	// The fix offers the bad ones split into words, which is usually what was meant, in the shape
	// the copy came in, so following it doesn't mix two shapes.
	const words = bad
		.flatMap((tag) => tag.split(/[^\p{L}\p{M}\p{N}_]+/u))
		.filter((word) => word !== "");
	const fix = byFlags
		? `Give each hashtag on its own, separated by commas: --hashtags "${words.join(",")}".`
		: `Give each hashtag as its own string: "hashtags": ${JSON.stringify(words)}.`;
	return Effect.fail(
		fail(
			"usage",
			`Hashtags are single words (letters, digits, _): ${bad.map((tag) => JSON.stringify(tag)).join(", ")} isn't.`,
			fix,
		),
	);
};

/** A field's new value: left out keeps the old one, empty removes it. */
const merged = <A extends string | ReadonlyArray<string>>(
	old: A | undefined,
	given: A | undefined,
): A | undefined => (given === undefined ? old : given.length === 0 ? undefined : given);

const applyPatch = (old: PlatformCopy, patch: CopyPatch): PlatformCopy => {
	const hook = merged(old.hook, patch.hook?.trim());
	const title = merged(old.title, patch.title?.trim());
	const description = merged(old.description, patch.description?.trim());
	const hashtags = merged(
		old.hashtags,
		patch.hashtags === undefined ? undefined : cleanHashtags(patch.hashtags).tags,
	);
	const cta = merged(old.cta, patch.cta?.trim());
	// Only what's set goes in post.json.
	return {
		...(hook === undefined ? {} : { hook }),
		...(title === undefined ? {} : { title }),
		...(description === undefined ? {} : { description }),
		...(hashtags === undefined ? {} : { hashtags }),
		...(cta === undefined ? {} : { cta }),
	};
};

/** The post's copy with `patches` applied; a platform left with no fields is dropped. */
const withPatches = (copy: PostCopy, patches: CopyPatches): PostCopy => {
	const next: Record<string, PlatformCopy> = { ...copy };
	for (const platform of CopyPlatform.literals) {
		const patch = patches[platform];
		if (patch === undefined) continue;
		const updated = applyPatch(copy[platform] ?? {}, patch);
		if (Object.keys(updated).length === 0) delete next[platform];
		else next[platform] = updated;
	}
	return next;
};

const withCopy = (post: Post, copy: PostCopy): Post => {
	if (Object.keys(copy).length > 0) return { ...post, copy };
	const { copy: _dropped, ...rest } = post;
	return rest;
};

/**
 * Rewrites `copy.md` from the saved copy, or removes it when there's none. Written after
 * post.json, outside its lock: a run racing another may leave the other's copy.md, which the next
 * `copy set` rewrites.
 */
const writeCopyFile = (
	ctx: Context,
	post: Post,
): Effect.Effect<string | undefined, ShortsError> => {
	const file = join(postDir(ctx, post.slug), COPY_FILE);
	if (post.copy === undefined) {
		return fileStep(() => {
			if (existsSync(file)) rmSync(file);
		}, `Remove ${file} by hand.`).pipe(Effect.as(undefined));
	}
	return writeFileAtomic(file, copyMarkdown(post.copy)).pipe(Effect.as(file));
};

export const copySet = defineOperation({
	name: "copy_set",
	description: `Set each platform's copy: the cover's hook, the description, hashtags and call to action, and YouTube's title. ${FORMS} A field left out keeps its value; an empty one removes it. Text over a platform's limits is saved, with a warning. Every run rewrites the post's copy.md, ready to paste.`,
	params: {
		post: p.string("Post slug"),
		copy: p.optional(p.json(CopyPatches, `The copy by platform: ${COPY_ITEM}`)),
		from: p.optional(p.string(`JSON file holding the copy, like --copy; ${RELATIVE_PATH}`)),
		platform: p.optional(p.literals(CopyPlatform.literals, "The platform the field flags set")),
		hook: p.optional(p.string("The cover's hook text, for --platform")),
		title: p.optional(p.string("The Short's title, for --platform youtube")),
		description: p.optional(p.string("The description, for --platform")),
		hashtags: p.optional(
			p.string(
				'Hashtags separated by commas, with or without #, e.g. "travel,budget", for --platform',
			),
		),
		cta: p.optional(p.string("The call to action, pasted after the description, for --platform")),
	},
	output: Schema.Struct({
		platforms: Schema.Array(CopyPlatform),
		/** What goes over a platform's limits: saved all the same. */
		warnings: Schema.Array(Schema.String),
		copyFile: Schema.optionalKey(Schema.String),
		...OutboxField,
		...NextFields,
	}),
	surface: "cli-and-mcp",
	spends: false,
	perPost: ["copy", "from", "hook", "title", "description", "hashtags", "cta"],
	hints: { readonly: false, destructive: false, idempotent: true, openWorld: false },
	run: Effect.fn("copy_set")(function* (input, ctx) {
		const patches = yield* patchesOf(input);
		yield* checkHashtags(patches, input.platform !== undefined);
		const post = yield* updatePost(ctx, input.post, "copy set", (current) =>
			refuseArchived(current, "copy set").pipe(
				Effect.as(withCopy(current, withPatches(current.copy ?? {}, patches))),
			),
		);
		const copyFile = yield* writeCopyFile(ctx, post);
		return {
			platforms: platformsOf(post.copy ?? {}).map(([platform]) => platform),
			warnings: warningsOf(post.copy),
			...(copyFile === undefined ? {} : { copyFile }),
			...(yield* syncOutbox(ctx, post.slug, "copy set")),
			...(yield* nextOf(ctx, post)),
		};
	}),
	render: (o) =>
		[
			o.platforms.length === 0 ? "No copy left." : `Copy for: ${o.platforms.join(", ")}.`,
			...o.warnings.map((warning) => `Warning: ${warning}`),
			...(o.copyFile === undefined ? [] : [`Ready to paste: ${o.copyFile}`]),
			...outboxWarningLines(o.outboxWarning),
			`Next: ${o.next}`,
		].join("\n"),
});
