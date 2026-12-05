// `layout list` and `layout check`: the layouts text can be drawn in, and whether one holds the
// longest text it's meant to, in every script, at every size it's drawn at. A fork's broken
// layout fails here, not in a daily post.

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { SLIDE_SIZES } from "@shorts-studio/domain/direction";
import { fail } from "@shorts-studio/domain/errors";
import {
	type BoxRole,
	type Layout,
	LayoutKind,
	layoutShapeProblems,
	sizesOf,
} from "@shorts-studio/domain/layouts";
import { resolveLook } from "@shorts-studio/domain/look";
import { Problem } from "@shorts-studio/domain/problems";
import { Effect, Schema } from "effect";
import { fileStep } from "../files.ts";
import { loadTextFonts } from "../fonts.ts";
import { loadLayouts } from "../layouts.ts";
import { defineOperation, p } from "../operation.ts";
import { LayoutDrawer, type PictureJob } from "../ports.ts";

/**
 * The longest text each box is meant to hold, in scripts that break lines differently: Latin
 * with wide letters, a long German compound, Japanese (no spaces) and Arabic (right to left).
 * Titles and bodies are at carousel's limits (direction.ts TEXT_LIMITS), captions at theirs.
 */
export const SAMPLE_TEXTS: ReadonlyArray<{
	readonly script: string;
	readonly text: { readonly [Role in BoxRole]: string };
}> = [
	{
		script: "Latin",
		text: {
			title: "WHY MORNING WALKS MAKE EVERY HOUR OF WORK MORE FOCUSED",
			body: "Twenty minutes of daylight before nine sets your body clock, lifts your mood and makes the afternoon slump smaller. Try it for a week.",
			caption: "WHAT NOBODY WARNED ME ABOUT",
			hook: "The habit that changed my whole week",
		},
	},
	{
		script: "German",
		text: {
			title: "Donaudampfschifffahrtsgesellschaft erklärt",
			body: "Rechtsschutzversicherungsgesellschaften und Kraftfahrzeughaftpflichtversicherung, einfach erklärt in drei Minuten.",
			caption: "Geschwindigkeitsbegrenzungen",
			hook: "Warum Morgenspaziergänge alles verändern",
		},
	},
	{
		script: "Japanese",
		text: {
			title: "朝の散歩が一日の集中力を高める本当の理由を知っていますか",
			body: "九時前に二十分ほど日の光を浴びると、体内時計が整い、気分が上がり、午後の眠気も小さくなります。一週間試してみてください。",
			caption: "誰も教えてくれなかったこと",
			hook: "一週間を変えた習慣",
		},
	},
	{
		script: "Arabic",
		text: {
			title: "لماذا يجعل المشي الصباحي كل ساعة عمل أكثر تركيزا",
			body: "عشرون دقيقة من ضوء النهار قبل التاسعة تضبط ساعتك البيولوجية وترفع مزاجك وتقلل خمول الظهيرة. جربها لمدة أسبوع.",
			caption: "ما لم يحذرني منه أحد",
			hook: "العادة التي غيرت أسبوعي كله",
		},
	},
];

const ListedLayout = Schema.Struct({
	name: Schema.String,
	kind: LayoutKind,
	description: Schema.String,
	source: Schema.Literals(["shipped", "brand"]),
	file: Schema.optionalKey(Schema.String),
});

export const layoutList = defineOperation({
	name: "layout_list",
	description:
		"List the layouts text can be drawn in: captions (the look's captionLayout), carousel slides and covers. Pick one by name; never write CSS. Shipped layouts first, then the fork's own from the data folder's layouts/, with any file there that can't be used.",
	params: {},
	output: Schema.Struct({ layouts: Schema.Array(ListedLayout), problems: Schema.Array(Problem) }),
	surface: "cli-and-mcp",
	spends: false,
	hints: { readonly: true, destructive: false, idempotent: true, openWorld: false },
	run: Effect.fn("layout_list")(function* (_input, ctx) {
		const set = yield* loadLayouts(ctx);
		return {
			layouts: set.layouts.map(({ layout, file }) => ({
				name: layout.name,
				kind: layout.kind,
				description: layout.description,
				source: file === undefined ? ("shipped" as const) : ("brand" as const),
				...(file === undefined ? {} : { file }),
			})),
			problems: set.problems,
		};
	}),
	render: (o) =>
		[
			...o.layouts.map(
				(l) => `${l.name} (${l.kind}${l.source === "brand" ? ", layouts/" : ""}): ${l.description}`,
			),
			...o.problems.map((problem) => `Can't use ${problem.where}: ${problem.what}`),
		].join("\n"),
});

/** Where a check of `layout` at `size` writes its picture: the machine's cache. */
const pictureFile = (cache: string, layout: Layout, size: PictureJob["size"]): string =>
	join(cache, "layout-check", `${layout.name}-${size.width}x${size.height}.png`);

/** Every box that overflows with any sample text, at `size`. */
const overflowsAt = (job: Omit<PictureJob, "text">) =>
	Effect.gen(function* () {
		const drawer = yield* LayoutDrawer;
		const problems: Array<Problem> = [];
		for (const sample of SAMPLE_TEXTS) {
			const fits = yield* drawer.measure({ ...job, text: sample.text });
			for (const fit of fits) {
				if (fit.overflow > 0) {
					problems.push({
						where: `${job.layout.name} at ${job.size.width}×${job.size.height}, ${fit.role} box, ${sample.script} text`,
						what: `the text takes ${fit.lines} ${fit.lines === 1 ? "line" : "lines"}, more than its box holds`,
						amount: fit.overflow,
						unit: "px",
					});
				}
			}
		}
		return problems;
	});

export const layoutCheck = defineOperation({
	name: "layout_check",
	description:
		"Check a layout before a post uses it: draw it with the longest text each box is meant to hold (Latin, German, Japanese, Arabic), in the brand's look, at every size it's drawn at, and report every box that overflows as data. Writes one picture per size to look at. Fails when anything overflows or leaves the frame.",
	params: { name: p.string("The layout, as layout list names it") },
	output: Schema.Struct({
		layout: Schema.String,
		sizes: Schema.Array(Schema.String),
		pictures: Schema.Array(Schema.String),
	}),
	surface: "cli-and-mcp",
	spends: false,
	hints: { readonly: false, destructive: false, idempotent: true, openWorld: false },
	run: Effect.fn("layout_check")(function* (input, ctx) {
		const set = yield* loadLayouts(ctx);
		const known = set.layouts.find((candidate) => candidate.layout.name === input.name);
		if (known === undefined) {
			const broken = set.problems.find((problem) => problem.where.endsWith(`${input.name}.json`));
			return yield* fail(
				"usage",
				broken === undefined
					? `There's no layout called "${input.name}".`
					: `${broken.where} ${broken.what}.`,
				`Use one of: ${set.layouts.map((l) => l.layout.name).join(", ")}.`,
			);
		}
		const { layout } = known;
		const look = resolveLook(ctx.brand.look);
		const fonts = yield* loadTextFonts(ctx, look);
		const drawer = yield* LayoutDrawer;
		const sizes = sizesOf(layout.kind, SLIDE_SIZES);
		const problems: Array<Problem> = [];
		const pictures: Array<string> = [];
		for (const size of sizes) {
			const shape = layoutShapeProblems(layout, look.textSize, size);
			problems.push(
				...shape.map((what) => ({ where: `${layout.name} at ${size.width}×${size.height}`, what })),
			);
			if (shape.length > 0) continue;
			const job = { layout, look, fonts, size };
			problems.push(...(yield* overflowsAt(job)));
			const png = yield* drawer.draw({ ...job, text: SAMPLE_TEXTS[0]?.text ?? {} });
			const file = pictureFile(ctx.paths.cache, layout, size);
			yield* fileStep(() => {
				mkdirSync(join(file, ".."), { recursive: true });
				writeFileSync(file, png);
			}, `Check that ${ctx.paths.cache} can be written.`);
			pictures.push(file);
		}
		if (problems.length > 0) {
			return yield* fail(
				"failed",
				`The layout "${layout.name}" doesn't hold its text:\n${problems
					.map(
						(problem) =>
							`- ${problem.where}: ${problem.what}${problem.amount === undefined ? "" : ` by ${problem.amount} ${problem.unit}`}`,
					)
					.join("\n")}`,
				known.file === undefined
					? "Report it: a shipped layout should hold its longest text."
					: `Make the boxes in ${known.file} taller (maxLines) or the text smaller (size), then check again.`,
			);
		}
		return {
			layout: layout.name,
			sizes: sizes.map((size) => `${size.width}×${size.height}`),
			pictures,
		};
	}),
	render: (o) =>
		[
			`${o.layout} holds its text at ${o.sizes.join(", ")}.`,
			...o.pictures.map((file) => `Picture: ${file}`),
		].join("\n"),
});
