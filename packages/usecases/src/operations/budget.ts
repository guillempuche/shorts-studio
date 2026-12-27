// `budget show`: what has been spent today, this month and on each post, against the caps, and
// where each cap was set. It reads the ledger, so a paid call that hasn't finished yet counts at
// its estimate. It lists the settings that can't be used, since its caps may then be the
// defaults, and an MCP client sees no stderr warning.

import { existsSync } from "node:fs";
import { join } from "node:path";
import { DEFAULT_BRAND } from "@shorts-studio/domain/manifest/brand-name";
import { agentStep, daysNow, fail, type LocalDays } from "@shorts-studio/kernel";
import { Effect, Schema } from "effect";
import { CapsFrom, type Context, capSetBy, SettingsIssue } from "../context.ts";
import { caps, type LedgerEntry, readLedger, spent } from "../ledger.ts";
import { roundUsd, usd, usdOf } from "../money.ts";
import { defineOperation, p } from "../operation.ts";
import { recordedBrand } from "../post-brand.ts";
import { readPost } from "../post-store.ts";
import { knownWorld } from "../worlds.ts";

const BrandSpend = Schema.Struct({
	brand: Schema.String,
	todayUsd: Schema.Finite,
	monthUsd: Schema.Finite,
});

/**
 * The brand each charge was for: its post's profile, else `default`, as for a saved collection or
 * a post whose post.json is gone or can't be read.
 */
const brandOfCharge = (ctx: Context, post: string) =>
	Effect.map(recordedBrand(ctx, post), (brand) => brand ?? DEFAULT_BRAND);

/** Today's and this month's spending on `posts`, summed by brand, largest month first. */
const spendByBrand = (
	ctx: Context,
	entries: ReadonlyArray<LedgerEntry>,
	posts: ReadonlyArray<string>,
	days: LocalDays,
) =>
	Effect.gen(function* () {
		const totals = new Map<string, { todayUsd: number; monthUsd: number }>();
		for (const post of posts) {
			const brand = yield* brandOfCharge(ctx, post);
			const sum = totals.get(brand) ?? { todayUsd: 0, monthUsd: 0 };
			sum.todayUsd += spent(entries, { post, since: days.startOfToday });
			sum.monthUsd += spent(entries, { post, since: days.startOfMonth });
			totals.set(brand, sum);
		}
		return [...totals]
			.map(([brand, sum]) => ({
				brand,
				todayUsd: roundUsd(sum.todayUsd),
				monthUsd: roundUsd(sum.monthUsd),
			}))
			.sort((a, b) => b.monthUsd - a.monthUsd);
	});

export const budgetShow = defineOperation({
	name: "budget_show",
	description:
		"Show today's spend, this month's and each post's total against the daily, monthly and per-post caps, where each cap was set, and every setting that can't be used. Days and months follow the machine's time zone.",
	params: {
		post: p.optional(p.string("Only this post")),
		by: p.optional(
			p.literals(["brand"], "Also split today's and this month's spending by the posts' brands"),
		),
	},
	output: Schema.Struct({
		day: Schema.String,
		todayUsd: Schema.Finite,
		dailyCapUsd: Schema.Finite,
		month: Schema.String,
		monthUsd: Schema.Finite,
		monthlyCapUsd: Schema.Finite,
		postCapUsd: Schema.Finite,
		posts: Schema.Array(Schema.Struct({ post: Schema.String, usd: Schema.Finite })),
		/** With `by: brand`: each brand's share of today and this month, brand.json's as `default`. */
		brands: Schema.optionalKey(Schema.Array(BrandSpend)),
		capsFrom: CapsFrom,
		settingsIssues: Schema.Array(SettingsIssue),
	}),
	surface: "cli-and-mcp",
	spends: false,
	hints: { readonly: true, destructive: false, idempotent: true, openWorld: false },
	// A deleted post's charges stay in the ledger under its own name. A ledger that can't be read is
	// the run's own failure to report.
	knowsName: (name, ctx) =>
		readLedger(ctx).pipe(
			Effect.map((entries) => entries.some((entry) => entry.post === name)),
			Effect.orElseSucceed(() => false),
		),
	run: Effect.fn("budget_show")(function* (input, ctx) {
		const entries = yield* readLedger(ctx);
		const days = daysNow(ctx);
		const names = [...new Set(entries.map((e) => e.post))].filter(
			(name) => input.post === undefined || name === input.post,
		);
		// A name with nothing spent is still listed, at $0, when it's a post, a saved collection or
		// a world's samples; any other is a typo, which would otherwise read as nothing spent.
		const world = input.post === undefined ? undefined : /^worlds\/(.+)$/.exec(input.post)?.[1];
		if (world !== undefined && names.length === 0) {
			yield* knownWorld(ctx, world, (near) => agentStep("budget_show", { post: `worlds/${near}` }));
			names.push(`worlds/${world}`);
		} else if (input.post !== undefined && names.length === 0) {
			const collection = /^saved\/(.+)$/.exec(input.post)?.[1];
			const folder =
				collection === undefined ? undefined : join(ctx.paths.posts, "saved", collection);
			if (folder !== undefined && !existsSync(folder)) {
				return yield* fail(
					"not-found",
					`No collection at ${folder}, and nothing spent on it.`,
					"Check the collection's name: its folder sits under <posts>/saved/.",
				);
			}
			// Only to fail when it's no post: not-found's fix names the post it may mean.
			if (folder === undefined) yield* readPost(ctx, input.post);
			names.push(input.post);
		}
		const { dailyUsd, monthlyUsd, postUsd } = caps(ctx);
		const brands =
			input.by === "brand" ? yield* spendByBrand(ctx, entries, names, days) : undefined;
		return {
			day: days.today,
			todayUsd: roundUsd(spent(entries, { since: days.startOfToday })),
			dailyCapUsd: roundUsd(dailyUsd),
			month: days.month,
			monthUsd: roundUsd(spent(entries, { since: days.startOfMonth })),
			monthlyCapUsd: roundUsd(monthlyUsd),
			postCapUsd: roundUsd(postUsd),
			posts: names
				.map((post) => ({ post, usd: roundUsd(spent(entries, { post })) }))
				.sort((a, b) => b.usd - a.usd),
			...(brands === undefined ? {} : { brands }),
			capsFrom: ctx.capsFrom,
			settingsIssues: ctx.settingsIssues,
		};
	}),
	render: (o) =>
		[
			`Today (${o.day}): ${usdOf(o.todayUsd, o.dailyCapUsd).join(" of ")} (${capSetBy(o.capsFrom.dailyUsd)})`,
			`This month (${o.month}): ${usdOf(o.monthUsd, o.monthlyCapUsd).join(" of ")} (${capSetBy(o.capsFrom.monthlyUsd)})`,
			`Per post: ${usd(o.postCapUsd)} (${capSetBy(o.capsFrom.postUsd)})`,
			...o.posts.map((row) => {
				const [spentUsd, capUsd] = usdOf(row.usd, o.postCapUsd);
				return `  ${spentUsd.padStart(7)} of ${capUsd}  ${row.post}`;
			}),
			...(o.brands === undefined
				? []
				: [
						"By brand (today, this month):",
						...o.brands.map(
							(row) =>
								`  ${usd(row.todayUsd).padStart(7)}  ${usd(row.monthUsd).padStart(7)}  ${row.brand}`,
						),
					]),
		].join("\n"),
});
