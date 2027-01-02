// post show and post list: what a post is now, gathered from every context (its script, beats,
// images, worlds, carousel, covers, copy and next steps). A read model of the whole app, so it sits
// above the contexts it joins.

import { staleEdits } from "@shorts-studio/domain/caption-edits";
import { CarouselStatuses, carouselStatusesOf } from "@shorts-studio/domain/carousel";
import { captionOf, lengthOf, warningsOf } from "@shorts-studio/domain/copy";
import { motionOf } from "@shorts-studio/domain/story/numbers";
import {
	beatsNamed,
	ErrorReport,
	reportOf,
	UnknownKey,
	unknownKeyLine,
} from "@shorts-studio/kernel";
import type { Via } from "@shorts-studio/manifest";
import {
	AiParts,
	aiPartsOf,
	attemptsOf,
	beatCalled,
	beatWords,
	characterStates,
	clipsFromOthers,
	currentReview,
	DEFAULT_MODE,
	defineOperation,
	describeAiParts,
	draftSoundWarning,
	freshnessOf,
	hasAiParts,
	isScriptApproved,
	Mode,
	modeOf,
	needsLabel,
	noteLine,
	type Post,
	p,
	platformsOf,
	postDir,
	readHistory,
	readPost,
	readPosts,
	SoundWarningField,
	Stage,
	slidesByAi,
	soundWarningLines,
	stageOf,
	unknownKeysOf,
} from "@shorts-studio/manifest";
import { Effect, Schema } from "effect";
import { renderMatches } from "../carousel-checks.ts";
import { CoverStates, coverStates } from "../covers.ts";
import { worldStates } from "../images/world-states.ts";
import { LengthWarningsField, lengthWarningLines, postLengthWarnings } from "../length-warnings.ts";
import { statusOf } from "../post-status.ts";
import { nextOfFresh, PricedNextFields, withPrice } from "./post.ts";

/** One line per platform with copy: its cover hook and how long its caption is. */
export const copyLines = (post: Post): ReadonlyArray<string> =>
	platformsOf(post.copy ?? {}).map(([platform, copy]) => {
		const caption = lengthOf(captionOf(copy));
		const parts = [
			...(copy.title === undefined ? [] : [`title "${copy.title}"`]),
			copy.hook === undefined ? "no hook" : `hook "${copy.hook}"`,
			caption === 0 ? "no caption" : `caption ${caption} characters`,
		];
		return `  ${platform} copy: ${parts.join(", ")}`;
	});

/** The carousel, for `post show`'s text: its slides, and each platform's status and render. */
export const carouselLines = (
	post: Post,
	statuses: CarouselStatuses | undefined,
): ReadonlyArray<string> => {
	const carousel = post.carousel;
	if (carousel === undefined || statuses === undefined) return [];
	return [
		`  carousel: ${carousel.slides.length} slides`,
		...carousel.platforms.map((platform) => {
			const render = carousel[platform]?.render;
			const drawn =
				render === undefined
					? ""
					: `, render ${render.id} at ${render.width}×${render.height} in carousel/${platform}/`;
			return `    ${platform}: ${statuses[platform] ?? "written"}${drawn}`;
		}),
	];
};

/** Each recorded cover, for `post show`'s text: its hook, and what changed since it was drawn. */
export const coverLines = (covers: typeof CoverStates.Type | undefined): ReadonlyArray<string> =>
	Object.entries(covers ?? {}).map(([platform, cover]) => {
		const stale =
			cover.stale.length === 0
				? ""
				: ` (out of date: ${cover.stale.join(", ")}; cover render --platform ${platform})`;
		return `  ${platform} cover: "${cover.hook}"${stale}`;
	});

/** Each platform the post went up on, with the user's AI label decision, for `post show`'s text. */
export const publishedLines = (post: Post): ReadonlyArray<string> => {
	// A post nothing AI made never needed a label, so a missing one isn't worth a word.
	const labelWanted = hasAiParts(aiPartsOf(post));
	return (post.published ?? []).map((entry) => {
		const label =
			entry.aiLabel !== undefined
				? `, AI label ${entry.aiLabel}`
				: labelWanted
					? ", AI label not recorded"
					: "";
		return `  published on ${entry.platform}: ${entry.url}${label}`;
	});
};

/** Each platform the carousel went up on, with the user's AI label decision, for `post show`'s text. */
export const publishedCarouselLines = (post: Post): ReadonlyArray<string> =>
	(post.publishedCarousels ?? []).map((entry) => {
		const { carousel } = post;
		const slidesAsPosted =
			carousel?.[entry.platform]?.render?.id === entry.render &&
			renderMatches(carousel, entry.platform);
		// Slides changed since say nothing of the pictures that went up.
		const labelMissing = slidesAsPosted && needsLabel(slidesByAi(post));
		const label =
			entry.aiLabel !== undefined
				? `, AI label ${entry.aiLabel}`
				: labelMissing
					? ", AI label not recorded"
					: "";
		const changed =
			carousel === undefined
				? " (the slides were removed since)"
				: slidesAsPosted
					? ""
					: " (the slides changed since)";
		return `  carousel published on ${entry.platform}: ${entry.url}${label}${changed}`;
	});

/** Where a decision came from, as `post show`'s text says it; nothing for one made before it was recorded. */
export const whereFrom = (via: Via | undefined): string =>
	via === undefined ? "" : via === "page" ? " (on the review page)" : " (in the terminal)";

/** The current review, for `post show`'s text: its decision and time, its note, each beat's note. */
export const reviewLines = (post: Post): ReadonlyArray<string> => {
	const review = currentReview(post);
	if (review === undefined) return [];
	return [
		`  review: ${review.decision}, ${review.at}${whereFrom(review.via)}`,
		...(review.note === undefined ? [] : [`    note: ${review.note}`]),
		...(review.beatNotes ?? []).map(({ beat, note }) => `    beat ${beat}: ${note}`),
		...(review.notes ?? []).map((note) => `    ${noteLine(note)}`),
	];
};

/** Notes from the review page still waiting for the user's review, for `post show`'s text. */
export const waitingLines = (post: Post): ReadonlyArray<string> => {
	const waiting = [...(post.waitingNotes?.draft ?? []), ...(post.waitingNotes?.slides ?? [])];
	return waiting.length === 0
		? []
		: [
				`  ${waiting.length} ${waiting.length === 1 ? "note waits" : "notes wait"} for the user's review`,
			];
};

export const PostSummary = Schema.Struct({
	slug: Schema.String,
	stage: Stage,
	title: Schema.optionalKey(Schema.String),
	/** Its brand profile; absent for brand.json. */
	brand: Schema.optionalKey(Schema.String),
	/** Each carousel platform's status, apart from the video's stage. */
	carousel: Schema.optionalKey(CarouselStatuses),
	/** Keys in its post.json that no field takes; commands that change it refuse it until fixed. */
	unknownKeys: Schema.optionalKey(Schema.Array(UnknownKey)),
});

/**
 * A post in a list: from post.json alone, so `post list` reads no other file. A carousel's render
 * counts as matching while its slides are those it was drawn from; `post show` also checks files.
 */
export const summary = (post: Post): typeof PostSummary.Type => {
	const carousel = post.carousel;
	const unknownKeys = unknownKeysOf(post);
	return {
		slug: post.slug,
		stage: stageOf(post),
		...(unknownKeys.length === 0 ? {} : { unknownKeys }),
		...(post.brief?.title !== undefined ? { title: post.brief.title } : {}),
		...(post.brand === undefined ? {} : { brand: post.brand }),
		...(carousel === undefined
			? {}
			: {
					carousel: carouselStatusesOf(carousel, (platform) => renderMatches(carousel, platform)),
				}),
	};
};

export const postList = defineOperation({
	name: "post_list",
	description:
		"List posts, newest first, with their stage. Archived posts show only with stage archived.",
	params: {
		stage: p.optional(p.literals(Stage.literals, "Only posts at this stage")),
	},
	output: Schema.Struct({
		posts: Schema.Array(PostSummary),
		/** Posts whose post.json can't be read, whatever the stage asked for, each with its error. */
		unreadable: Schema.optionalKey(
			Schema.Array(Schema.Struct({ slug: Schema.String, error: ErrorReport })),
		),
	}),
	surface: "cli-and-mcp",
	spends: false,
	hints: { readonly: true, destructive: false, idempotent: true, openWorld: false },
	run: (input, ctx) =>
		Effect.map(readPosts(ctx), ({ posts, unreadable }) => ({
			// Named by folder, the name every command takes, even when post.json was copied from another.
			posts: posts
				.map(({ slug, post }) => ({ ...summary(post), slug }))
				// Archived posts show only when asked for by stage.
				.filter((post) =>
					input.stage === undefined ? post.stage !== "archived" : post.stage === input.stage,
				),
			...(unreadable.length === 0
				? {}
				: {
						unreadable: unreadable.map(({ slug, error }) => ({ slug, error: reportOf(error) })),
					}),
		})),
	render: (o) => {
		const posts = o.posts.map((post) =>
			[
				`${post.stage.padEnd(16)} ${post.slug}${post.title ? `  ${post.title}` : ""}`,
				...(post.unknownKeys ?? []).map((key) => `  ! ${unknownKeyLine(key)}`),
			].join("\n"),
		);
		const broken = (o.unreadable ?? []).map(
			({ slug, error }) =>
				`${"can't be read".padEnd(16)} ${slug}\n  ✗ ${error.message.split("\n")[0]}\n  → ${error.fix}`,
		);
		return posts.length === 0 && broken.length === 0
			? "No posts yet. Create one with: post create --post <slug>"
			: [...posts, ...broken].join("\n");
	},
});

export const CharacterStateRow = Schema.Struct({
	name: Schema.String,
	beats: Schema.Array(Schema.Int),
	pictures: Schema.Array(Schema.String),
	added: Schema.Int,
	gone: Schema.Int,
});

/** A character's lines: its beats and the pictures it sends, then what approving again changes. */
export const characterLines = (
	characters: ReadonlyArray<typeof CharacterStateRow.Type>,
): ReadonlyArray<string> =>
	characters.flatMap(({ name, beats, pictures, added, gone }) => [
		`  character ${name}, beat${beats.length === 1 ? "" : "s"} ${beats.join(", ")}: sends ${pictures.length} picture${pictures.length === 1 ? "" : "s"}`,
		...pictures.map((file) => `    ${file}`),
		...(added === 0
			? []
			: [
					`    ${added} new picture${added === 1 ? "" : "s"} since the approval: approving again sends ${added === 1 ? "it" : "them"} too`,
				]),
		...(gone === 0
			? []
			: [
					`    warning: ${gone} approved picture${gone === 1 ? " is" : "s are"} gone or changed: the user approves again before its images are made`,
				]),
	]);

export const WorldStateRow = Schema.Struct({
	name: Schema.String,
	beats: Schema.Array(Schema.Int),
	pictures: Schema.Array(Schema.String),
	/** Why runs on the post stop: its file is gone or broken. */
	problem: Schema.optionalKey(Schema.String),
	/** Beats made with the world's older style or another model: still current. */
	restyled: Schema.Array(Schema.Int),
});

/** A world's lines: its beats and pictures, what's wrong with it, and the beats made before an edit. */
export const worldLines = (
	slug: string,
	worlds: ReadonlyArray<typeof WorldStateRow.Type>,
): ReadonlyArray<string> =>
	worlds.flatMap(({ name, beats, pictures, problem, restyled }) => [
		`  world ${name}, beat${beats.length === 1 ? "" : "s"} ${beats.join(", ")}${pictures.length === 0 ? "" : `: ${pictures.length} picture${pictures.length === 1 ? "" : "s"}`}`,
		...pictures.map((file) => `    ${file}`),
		...(problem === undefined ? [] : [`    warning: ${problem}`]),
		...(restyled.length === 0
			? []
			: [
					`    ${beatsNamed(restyled)} ${restyled.length === 1 ? "was" : "were"} made with its older style or another model, and stay${restyled.length === 1 ? "s" : ""} as ${restyled.length === 1 ? "it is" : "they are"}; for the new look: image generate --post ${slug} --beat ${restyled.join(",")} --reroll --dry-run`,
				]),
	]);

/** One beat in plain words: `beatWords` with the beat's number. */
export const BeatWordsRow = Schema.Struct({
	beat: Schema.Int,
	moment: Schema.optionalKey(Schema.String),
	motion: Schema.String,
	continues: Schema.optionalKey(Schema.String),
});

/** Each beat's plain words, its motion as the draft moves it. */
export const wordsOf = (post: Post): ReadonlyArray<typeof BeatWordsRow.Type> =>
	(post.beats?.items ?? []).map((beat) => ({
		beat: beat.index,
		...beatWords({
			moment: beat.moment,
			motion: motionOf(beat.moment, beat.motion).type,
			clip: beat.clip !== undefined,
			continues: beat.continues,
		}),
	}));

/** "    the opening: quick zoom in": the beats as a storyteller post shows them. */
export const plainBeatLines = (post: Post): ReadonlyArray<string> =>
	(post.beats?.items ?? []).map((beat, i) => {
		const words = wordsOf(post)[i];
		// The opening's own name already says it's the hook.
		const what = [
			beat.index === 0 && beat.moment === "hook" ? undefined : words?.moment,
			words?.motion,
			words?.continues,
		]
			.filter((part) => part !== undefined)
			.join(", ");
		return `    ${beatCalled(beat.index)}: ${what}`;
	});

export const postShow = defineOperation({
	name: "post_show",
	description:
		"Show a post's post.json, its stage and the next command to run, and warn when it runs past a platform's limit (lengthWarnings) or plays someone else's sound (soundWarning).",
	params: { post: p.string("Post slug") },
	output: Schema.Struct({
		slug: Schema.String,
		stage: Stage,
		dir: Schema.String,
		/** How the person works on it: storyteller, creator or explorer. */
		mode: Mode,
		/** The post it was forked from (`post fork`), by slug. */
		forkedFrom: Schema.optionalKey(Schema.String),
		/** Each beat in plain words, for an agent to say to someone without film words. */
		words: Schema.optionalKey(Schema.Array(BeatWordsRow)),
		/** How many attempts its history holds; `post history` lists them. */
		attempts: Schema.Int,
		/** Beats whose clip is someone else's video: publishing it is the user's responsibility. */
		clipsFromOthers: Schema.optionalKey(Schema.Array(Schema.Int)),
		/** What AI made, when anything: platforms ask for their AI label on realistic AI content. */
		aiParts: Schema.optionalKey(AiParts),
		/** Where the copy goes over a platform's limits (`copy set` saved it all the same). */
		copyWarnings: Schema.optionalKey(Schema.Array(Schema.String)),
		...LengthWarningsField,
		...SoundWarningField,
		/** Caption edits made on an earlier transcript: they aren't applied to the new words. */
		staleCaptionEdits: Schema.optionalKey(Schema.Int),
		/** Each carousel platform's status, its files on this machine checked too. */
		carousel: Schema.optionalKey(CarouselStatuses),
		/** Keys in post.json that no field takes; commands that change the post refuse it until fixed. */
		unknownKeys: Schema.optionalKey(Schema.Array(UnknownKey)),
		/** Its brand profile; absent for brand.json. `brandGone` when its file was removed since. */
		brand: Schema.optionalKey(Schema.String),
		brandGone: Schema.optionalKey(Schema.Literal(true)),
		/** Each platform's recorded cover, and why it's out of date (`cover render` again). */
		covers: Schema.optionalKey(CoverStates),
		/** Each character the beats name: the pictures it sends, and what changed since approval. */
		characters: Schema.optionalKey(Schema.Array(CharacterStateRow)),
		/** Each world the beats use: its pictures, and the beats made with its older style. */
		worlds: Schema.optionalKey(Schema.Array(WorldStateRow)),
		...PricedNextFields,
		manifest: Schema.Unknown,
	}),
	surface: "cli-and-mcp",
	spends: false,
	hints: { readonly: true, destructive: false, idempotent: true, openWorld: false },
	run: Effect.fn("post_show")(function* (input, ctx) {
		const post = yield* readPost(ctx, input.post);
		const fromOthers = clipsFromOthers(post.beats?.items ?? []);
		const aiParts = aiPartsOf(post);
		const warnings = warningsOf(post.copy);
		const stale = staleEdits(post.captionEdits, post.transcript?.hash ?? "");
		const unknownKeys = unknownKeysOf(post);
		const fresh = yield* freshnessOf(ctx, post);
		const characters = yield* characterStates(ctx, post);
		const attempts = attemptsOf(yield* readHistory(ctx, post.slug));
		const worlds = yield* worldStates(ctx, post, attempts);
		const words = wordsOf(post);
		return {
			slug: post.slug,
			stage: stageOf(post),
			dir: postDir(ctx, post.slug),
			mode: modeOf(post),
			...(post.forkedFrom === undefined ? {} : { forkedFrom: post.forkedFrom }),
			...(words.length === 0 ? {} : { words }),
			attempts: attempts.length,
			...(fromOthers.length > 0 ? { clipsFromOthers: fromOthers } : {}),
			...(hasAiParts(aiParts) ? { aiParts } : {}),
			...(warnings.length > 0 ? { copyWarnings: warnings } : {}),
			...postLengthWarnings(post),
			...draftSoundWarning(post),
			...(stale > 0 ? { staleCaptionEdits: stale } : {}),
			...(unknownKeys.length === 0 ? {} : { unknownKeys }),
			...(post.brand === undefined ? {} : { brand: post.brand }),
			...(ctx.brandProfile?.gone ? { brandGone: true as const } : {}),
			...(post.carousel === undefined
				? {}
				: {
						carousel: carouselStatusesOf(
							post.carousel,
							(platform) => fresh.carousel[platform]?.matches ?? false,
						),
					}),
			...(post.covers === undefined ? {} : { covers: yield* coverStates(ctx, post) }),
			...(characters.length === 0 ? {} : { characters }),
			...(worlds.length === 0 ? {} : { worlds }),
			...(yield* withPrice(ctx, post, yield* nextOfFresh(ctx, post, statusOf(post, fresh)))),
			manifest: post,
		};
	}),
	render: (o) => {
		const post = o.manifest as Post;
		const beats = post.beats?.items ?? [];
		const lines = [
			`${o.slug}  (${o.stage})${o.mode === DEFAULT_MODE ? "" : `  ${o.mode}`}`,
			`  ${o.dir}`,
			...(o.forkedFrom === undefined ? [] : [`  forked from ${o.forkedFrom}`]),
			post.audio
				? `  audio: ${post.audio.file}, ${post.audio.durationSec.toFixed(1)} s, ${post.audio.origin}/${post.audio.kind}`
				: "  audio: none",
			post.transcript
				? `  transcript: ${post.transcript.language}, ${post.transcript.provider}`
				: "  transcript: none",
			`  beats: ${beats.length}, prompts ${beats.filter((b) => b.prompt).length}, images ${beats.filter((b) => b.image).length}, clips ${beats.filter((b) => b.clip).length}`,
			...(o.mode === "storyteller" ? plainBeatLines(post) : []),
			...(o.attempts === 0 ? [] : [`  attempts: ${o.attempts} (post history --post ${o.slug})`]),
			...(o.clipsFromOthers === undefined
				? []
				: [
						`  someone else's video on ${o.clipsFromOthers.length === 1 ? "beat" : "beats"} ${o.clipsFromOthers.join(", ")}: publishing it is the user's responsibility`,
					]),
			...(o.aiParts === undefined ? [] : [`  made by AI: ${describeAiParts(o.aiParts)}`]),
			...(o.staleCaptionEdits === undefined
				? []
				: [
						`  ${o.staleCaptionEdits} caption ${o.staleCaptionEdits === 1 ? "edit was" : "edits were"} made on an earlier transcript and ${o.staleCaptionEdits === 1 ? "isn't" : "aren't"} applied`,
					]),
			post.script
				? `  script: ${isScriptApproved(post) ? `approved${whereFrom(post.script.approvedVia)}` : "not approved"}`
				: "  script: none",
			...characterLines(o.characters ?? []),
			...worldLines(o.slug, o.worlds ?? []),
			post.draft ? `  draft: ${post.draft.file}` : "  draft: none",
			...reviewLines(post),
			...waitingLines(post),
			...publishedLines(post),
			...publishedCarouselLines(post),
			...copyLines(post),
			...(o.copyWarnings ?? []).map((warning) => `  warning: ${warning}`),
			...lengthWarningLines(o.lengthWarnings, "  warning: "),
			...soundWarningLines(o.soundWarning, "  warning: "),
			...(o.unknownKeys ?? []).map((key) => `  warning: ${unknownKeyLine(key)}`),
			...carouselLines(post, o.carousel),
			...coverLines(o.covers),
			`Next: ${o.next}`,
		];
		return lines.join("\n");
	},
});
