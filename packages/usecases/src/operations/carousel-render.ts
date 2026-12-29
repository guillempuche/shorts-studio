// `carousel render`: draws one platform's slides as PNGs in `carousel/<platform>/`, with each
// photo's clean crop (no text) in `clean/` and the slides' text in `slides.md`, so a typo can be
// fixed in the app. It draws into a temporary folder and swaps it in whole: going from 10 slides
// to 6 leaves no old slide behind, and a render cut short leaves the last one as it was.

import {
	existsSync,
	lstatSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	renameSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { join, posix, relative, sep } from "node:path";
import {
	CarouselStatus,
	carouselStatusOf,
	currentCarouselReview,
} from "@shorts-studio/domain/carousel";
import type { Focus } from "@shorts-studio/domain/manifest/beat-media";
import {
	Aspect,
	type Carousel,
	CarouselPlatform,
	type CarouselRender,
	type SlidePhoto,
} from "@shorts-studio/domain/manifest/carousel";
import type { Post } from "@shorts-studio/domain/post";
import { CENTRE } from "@shorts-studio/domain/render/numbers";
import {
	agentStep,
	definedArgs,
	fail,
	failWithProblems,
	fileHash,
	fileStep,
	hashBytes,
	hashOf,
	Problem,
	problemLines,
} from "@shorts-studio/kernel";
import { Effect, Schema } from "effect";
import {
	aspectFor,
	type CarouselPlan,
	carouselFor,
	carouselOf,
	planCarousel,
	textOf,
} from "../carousel-checks.ts";
import { cutWordSteps, slideFixSteps } from "../carousel-steps.ts";
import type { Context } from "../context.ts";
import { OutboxField, outboxWarningLines, syncOutbox } from "../manifest/outbox-sync.ts";
import { defineOperation, p } from "../operation.ts";
import { postDir, readPost, refuseArchived, updatePost } from "../post-store.ts";
import { LayoutDrawer } from "../render/ports.ts";
import { outgrownNote } from "../render/wide-words.ts";
import { type InRenderSlot, withRender } from "../slots.ts";
import { NextFields, nextFields, nextOf } from "./post.ts";

/** `slide-03.png`: slides numbered from 1, two digits so they sort as they're swiped. */
const slideFile = (index: number): string => `slide-${String(index + 1).padStart(2, "0")}.png`;

/** The only files a render writes: anything else in the folder is the user's. */
const RENDERED = /^(?:slides\.md|slide-\d{2}\.png|clean\/slide-\d{2}\.png)$/u;

/** Every file under `dir`, relative to it. */
const filesUnder = (dir: string): ReadonlyArray<string> =>
	readdirSync(dir, { recursive: true, withFileTypes: true })
		.filter((entry) => !entry.isDirectory())
		// With `/` on every system, as RENDERED and post.json write them.
		.map((entry) => relative(dir, join(entry.parentPath, entry.name)).split(sep).join("/"));

/** The text of each slide, to paste or to fix a typo in the app. */
const slidesMarkdown = (post: Post, plan: CarouselPlan): string => {
	const parts = [
		`# ${post.slug}: ${plan.platform} carousel, ${plan.size.width}×${plan.size.height}`,
		...plan.slides.flatMap((slide, i) => [
			`## Slide ${i + 1} (${slide.role})`,
			slide.title,
			...(slide.body === undefined ? [] : [slide.body]),
		]),
	];
	return `${parts.join("\n\n")}\n`;
};

/**
 * The folders a render works with: the platform's, and its temporary and set-aside neighbours.
 * The pid follows the repo's naming of temporary files; it doesn't keep renders apart. The post's
 * render lock does that, on a synced folder too, and `prepareFolder` clears any process's leftovers.
 */
const foldersOf = (ctx: Context, slug: string, platform: CarouselPlatform) => {
	const root = join(postDir(ctx, slug), "carousel");
	return {
		root,
		final: join(root, platform),
		fresh: join(root, `.${platform}-new-${process.pid}`),
		aside: join(root, `.${platform}-old-${process.pid}`),
	};
};

/**
 * Gets the platform's folder ready to be replaced. Refuses a symlink, whose target would be
 * renamed and deleted, and files a render didn't write, which would go with the old folder. A
 * swap cut short between its two renames is finished first.
 */
const prepareFolder = (ctx: Context, slug: string, platform: CarouselPlatform) =>
	fileStep(
		() => {
			const { root, final } = foldersOf(ctx, slug, platform);
			for (const dir of [root, final]) {
				if (existsSync(dir) && lstatSync(dir).isSymbolicLink()) {
					return fail(
						"conflict",
						`${dir} is a link to somewhere else, so nothing was rendered.`,
						`Replace it with a plain folder, or remove it, then render again.`,
					);
				}
			}
			mkdirSync(root, { recursive: true });
			const leftovers = readdirSync(root).filter((name) => name.startsWith(`.${platform}-`));
			const setAside = leftovers.find((name) => name.startsWith(`.${platform}-old-`));
			if (!existsSync(final) && setAside !== undefined) renameSync(join(root, setAside), final);
			for (const name of readdirSync(root).filter((n) => n.startsWith(`.${platform}-`))) {
				rmSync(join(root, name), { recursive: true, force: true });
			}
			const stray = existsSync(final)
				? filesUnder(final).filter((file) => !RENDERED.test(file))
				: [];
			return stray.length === 0
				? undefined
				: fail(
						"conflict",
						`${final} holds files a render didn't write: ${stray.join(", ")}. Rendering would delete them, so nothing was rendered.`,
						"Move them out of the folder, then render again.",
					);
		},
		`Check that ${postDir(ctx, slug)}/carousel can be written.`,
	).pipe(Effect.flatMap((refusal) => (refusal === undefined ? Effect.void : Effect.fail(refusal))));

/** Draws every slide and its clean crop into `dir`. Returns each slide's file and hash. */
const drawSlides = (ctx: Context, post: Post, plan: CarouselPlan, dir: string) =>
	Effect.gen(function* () {
		const drawer = yield* LayoutDrawer;
		const drawn: Array<{ file: string; hash: string }> = [];
		yield* fileStep(
			() => mkdirSync(join(dir, "clean"), { recursive: true }),
			`Check that ${dir} can be written.`,
		);
		for (const [i, slide] of plan.slides.entries()) {
			const layout = plan.layouts.get(slide.layout);
			if (layout === undefined) continue;
			const photo =
				slide.photo === undefined
					? undefined
					: yield* readPhoto(ctx, post, slide.photo, slide.focus);
			const png = yield* drawer.draw({
				layout,
				look: plan.look,
				fonts: plan.fonts,
				text: textOf(slide),
				size: plan.size,
				...(photo === undefined ? {} : { photo }),
			});
			const clean = photo === undefined ? undefined : yield* drawer.drawPhoto(photo, plan.size);
			const name = slideFile(i);
			yield* fileStep(() => {
				writeFileSync(join(dir, name), png);
				if (clean !== undefined) writeFileSync(join(dir, "clean", name), clean);
			}, `Check that ${dir} can be written, and that the disk isn't full.`);
			drawn.push({ file: name, hash: hashBytes(png) });
		}
		yield* fileStep(
			() => writeFileSync(join(dir, "slides.md"), slidesMarkdown(post, plan)),
			`Check that ${dir} can be written.`,
		);
		return drawn;
	});

/** A slide's photo as the drawer takes it: its bytes, and where its crop sits. */
const readPhoto = (ctx: Context, post: Post, photo: SlidePhoto, focus: Focus | undefined) =>
	fileStep(
		() => ({
			bytes: new Uint8Array(readFileSync(join(postDir(ctx, post.slug), photo.file))),
			position: focus ?? CENTRE,
		}),
		`Set the slide's image again: ${photo.file} can't be read.`,
	);

/** Puts the freshly drawn folder in place of the old one, then deletes the old one. */
const swapIn = (folders: ReturnType<typeof foldersOf>) =>
	fileStep(() => {
		if (existsSync(folders.final)) renameSync(folders.final, folders.aside);
		renameSync(folders.fresh, folders.final);
		rmSync(folders.aside, { recursive: true, force: true });
	}, `Check that ${folders.root} can be written.`);

/** What a render run does: draw the slides, or leave the last render up to date or kept. */
type Outcome = "rendered" | "up-to-date" | "kept";

/**
 * Whether the platform's last render can stand: up to date, or kept because the user already
 * decided on it and only the look changed (rendering would need a new review). A fix request
 * renders again: the look may be the fix.
 */
const outcomeOf = (
	carousel: Carousel,
	plan: CarouselPlan,
	lastAsDrawn: boolean,
	force: boolean,
): Outcome => {
	const last = carousel[plan.platform]?.render;
	if (force || last === undefined || !lastAsDrawn || last.inputHash !== plan.inputHash)
		return "rendered";
	if (last.look === plan.lookHash) return "up-to-date";
	const decision = currentCarouselReview(carousel, plan.platform)?.decision;
	return decision === "approve" || decision === "reject" ? "kept" : "rendered";
};

/**
 * Every picture of `render` still there and still the one it drew. A slide edited or replaced
 * on disk draws again, since `carousel review` refuses pictures the render didn't make.
 */
const filesAsDrawn = (ctx: Context, post: Post, render: CarouselRender | undefined) =>
	render === undefined
		? Effect.succeed(false)
		: Effect.forEach(render.slides, (slide) =>
				fileHash(join(postDir(ctx, post.slug), slide.file)).pipe(
					Effect.map((hash) => hash === slide.hash),
					Effect.orElseSucceed(() => false),
				),
			).pipe(Effect.map((matches) => matches.every(Boolean)));

/** The render to record: its id names exactly these pictures. */
const renderOf = (
	plan: CarouselPlan,
	platformDir: string,
	drawn: ReadonlyArray<{ file: string; hash: string }>,
	at: string,
): CarouselRender => ({
	id: hashOf(drawn.map((slide) => slide.hash)).slice(0, 8),
	width: plan.size.width,
	height: plan.size.height,
	...(plan.aspect === undefined ? {} : { aspect: plan.aspect }),
	inputHash: plan.inputHash,
	look: plan.lookHash,
	slides: drawn.map((slide) => ({ file: posix.join(platformDir, slide.file), hash: slide.hash })),
	at,
});

const runCarouselRender = (
	ctx: Context,
	input: { readonly post: string; readonly platform: CarouselPlatform; readonly force: boolean },
	aspect: Aspect | undefined,
	inSlot: InRenderSlot,
) =>
	Effect.gen(function* () {
		const before = yield* readPost(ctx, input.post);
		yield* refuseArchived(before, "carousel render");
		const carousel = yield* carouselFor(before, input.platform);
		const lastRender = carousel[input.platform]?.render;
		// Only Instagram has an aspect, so only its approval can be for another shape.
		if (
			!input.force &&
			lastRender?.aspect !== aspect &&
			currentCarouselReview(carousel, input.platform)?.decision === "approve"
		) {
			return yield* fail(
				"conflict",
				`The user approved ${input.post}'s Instagram slides at ${lastRender?.aspect}, so nothing was rendered at ${aspect}.`,
				`Ask the user first; render at ${aspect} anyway with --force (it needs a new review).`,
			);
		}
		const plan = yield* planCarousel(ctx, before, input.platform, aspect);
		const asDrawn = yield* filesAsDrawn(ctx, before, lastRender);
		const outcome = outcomeOf(carousel, plan, asDrawn, input.force);
		// Slides the user decided on aren't drawn again, so a new problem doesn't stop anything.
		if (outcome === "kept") return { post: before, plan, outcome };
		if (plan.problems.length > 0) {
			return yield* failWithProblems(
				`${input.post}'s ${input.platform} slides can't be rendered:\n${problemLines(plan.problems)}${outgrownNote(plan.outgrown, "slide")}`,
				`Fix each one (slide set --post ${input.post} --slide <n> …), then render again.`,
				plan.problems,
				[
					...slideFixSteps(input.post, plan.problems),
					agentStep(
						"carousel_render",
						definedArgs({
							post: input.post,
							platform: input.platform,
							aspect,
							force: input.force || undefined,
						}),
					),
				],
			);
		}
		if (outcome !== "rendered") return { post: before, plan, outcome };
		yield* prepareFolder(ctx, input.post, input.platform);
		const folders = foldersOf(ctx, input.post, input.platform);
		// Once swapped in, the fresh folder is gone; before that, it's removed whatever happened.
		const drawn = yield* inSlot(drawSlides(ctx, before, plan, folders.fresh)).pipe(
			Effect.tap(() => swapIn(folders)),
			Effect.ensuring(Effect.sync(() => rmSync(folders.fresh, { recursive: true, force: true }))),
		);
		// `/` whatever the system, so a post.json synced to another machine still names its files.
		const render = renderOf(
			plan,
			posix.join("carousel", input.platform),
			drawn,
			ctx.now().toISOString(),
		);
		const post = yield* updatePost(ctx, input.post, "carousel render", (current) =>
			Effect.gen(function* () {
				const latest = yield* carouselOf(current);
				return {
					...current,
					carousel: { ...latest, [input.platform]: { ...latest[input.platform], render } },
				};
			}),
		);
		return { post, plan, outcome };
	});

export const carouselRender = defineOperation({
	name: "carousel_render",
	description:
		"Draw a post's carousel for one platform as PNG slides in carousel/<platform>/ (slide-01.png onwards), each photo's clean crop without text in clean/, and the slides' text in slides.md. TikTok is 1080×1920; Instagram needs aspect 4:5 (1080×1350) or 3:4 (1080×1440). Refuses, listing them, on the problems carousel check finds. The user reviews the slides afterwards in their terminal. Slides the user approved or rejected are kept when only the brand's look changed, unless force.",
	params: {
		post: p.string("Post slug"),
		platform: p.literals(CarouselPlatform.literals, "instagram or tiktok"),
		aspect: p.optional(
			p.literals(Aspect.literals, "Instagram's shape: 4:5 (1080×1350) or 3:4 (1080×1440)"),
		),
		force: p.boolean("Render even slides the user already reviewed (they need a new review)"),
	},
	output: Schema.Struct({
		platform: CarouselPlatform,
		size: Schema.String,
		dir: Schema.String,
		slides: Schema.Array(Schema.String),
		/** Names this render: the user's review step passes it, so they approve what they saw. */
		render: Schema.String,
		status: CarouselStatus,
		skipped: Schema.Boolean,
		/** The user already decided on these slides; only the look changed since. */
		lookChanged: Schema.Boolean,
		warnings: Schema.Array(Problem),
		...OutboxField,
		...NextFields,
	}),
	surface: "cli-and-mcp",
	spends: false,
	hints: { readonly: false, destructive: false, idempotent: true, openWorld: false },
	run: Effect.fn("carousel_render")(function* (input, ctx, mode) {
		const aspect = yield* aspectFor(input.platform, input.aspect, "carousel render");
		// Read first outside the lock: a post that isn't there has no folder to lock.
		yield* readPost(ctx, input.post);
		const { post, plan, outcome } = yield* withRender(
			ctx,
			input.post,
			"carousel render",
			mode,
			(inSlot) => runCarouselRender(ctx, input, aspect, inSlot),
		);
		const carousel = yield* carouselOf(post);
		const render = carousel[input.platform]?.render;
		const status = carouselStatusOf(carousel, input.platform, render?.inputHash === plan.inputHash);
		const outboxFields = yield* syncOutbox(ctx, post.slug, "carousel render");
		const next = yield* nextOf(ctx, post);
		return {
			platform: input.platform,
			size: `${plan.size.width}×${plan.size.height}`,
			dir: join(postDir(ctx, post.slug), "carousel", input.platform),
			slides: (render?.slides ?? []).map((slide) => join(postDir(ctx, post.slug), slide.file)),
			render: render?.id ?? "",
			status,
			skipped: outcome !== "rendered",
			lookChanged: outcome === "kept",
			// Fixing kept slides would undo the user's decision on them, and they weren't drawn like this.
			warnings: outcome === "kept" ? [] : plan.warnings,
			...outboxFields,
			...nextFields([...cutWordSteps(post.slug, plan.cutWords, status), ...next.nextSteps]),
		};
	}),
	render: (o) =>
		[
			o.lookChanged
				? `Kept the ${o.platform} slides the user already decided on, though the look changed since (--force renders them again, and they need a new review).`
				: o.skipped
					? `The ${o.platform} slides are up to date.`
					: `Rendered ${o.slides.length} ${o.platform} slides at ${o.size} in ${o.dir} (render ${o.render}).`,
			...(o.warnings.length === 0 ? [] : ["Warnings:", problemLines(o.warnings)]),
			...outboxWarningLines(o.outboxWarning),
			`Next: ${o.next}`,
		].join("\n"),
});
