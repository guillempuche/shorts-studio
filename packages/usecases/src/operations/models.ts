// `models list`: each job's models, from the provider in use with config.json's changes, with
// their prices and how long ago each price was checked. Prices change without notice, so `doctor`
// warns when the one in use wasn't checked for a while.

import { Job, Unit } from "@shorts-studio/domain/manifest/model-settings";
import { daysBetween, daysNow } from "@shorts-studio/kernel";
import { Effect, Schema } from "effect";
import { SettingsIssue } from "../context.ts";
import { jobOffers } from "../job-offers.ts";
import { modelNameFor, readModels, STALE_PRICE_DAYS } from "../models.ts";
import { defineOperation } from "../operation.ts";

const ModelRow = Schema.Struct({
	job: Job,
	provider: Schema.String,
	name: Schema.String,
	endpoint: Schema.String,
	billedBy: Unit,
	usdPerUnit: Schema.Finite,
	roundUp: Schema.Boolean,
	priceChecked: Schema.String,
	daysSinceChecked: Schema.Int,
	inUse: Schema.Boolean,
	/** For an image model that takes reference pictures: how many at most, and what each adds. */
	references: Schema.optionalKey(
		Schema.Struct({ maxPictures: Schema.Int, usdPerPicture: Schema.Finite }),
	),
});

/** How a model takes reference pictures, for its line: how many, and what each adds. */
const picturesNote = (references: (typeof ModelRow.Type)["references"]): string => {
	if (references === undefined) return "";
	const price = references.usdPerPicture === 0 ? "" : ` at $${references.usdPerPicture} each`;
	return `, up to ${references.maxPictures} reference pictures${price}`;
};

export const modelsList = defineOperation({
	name: "models_list",
	description:
		"List each job's models: the provider in use's own and those config.json adds or changes, with the price per unit, the day each price was checked, which model is in use, and every setting that can't be used. Image models that take reference pictures (for beats with characters) show how many and what each adds.",
	params: {},
	output: Schema.Struct({
		models: Schema.Array(ModelRow),
		staleAfterDays: Schema.Int,
		/** Entries in config.json that aren't whole models, each with what to fix. */
		problems: Schema.Array(Schema.Struct({ message: Schema.String, fix: Schema.String })),
		/** Settings that can't be used, so a model or price may be the default; MCP shows no stderr. */
		settingsIssues: Schema.Array(SettingsIssue),
	}),
	surface: "cli-and-mcp",
	spends: false,
	hints: { readonly: true, destructive: false, idempotent: true, openWorld: false },
	run: Effect.fn("models_list")(function* (_input, ctx) {
		const { today } = daysNow(ctx);
		const offers = yield* jobOffers;
		const jobs = offers.map(({ job, offer }) => {
			const { models, problems } = readModels(ctx, offer, job);
			return {
				problems,
				rows: Object.entries(models).map(([name, model]) => ({
					job,
					provider: model.provider,
					name,
					endpoint: model.endpoint,
					billedBy: model.billedBy,
					usdPerUnit: model.usdPerUnit,
					roundUp: model.roundUp === true,
					priceChecked: model.priceChecked,
					daysSinceChecked: daysBetween(model.priceChecked, today),
					inUse: name === modelNameFor(ctx, offer, job),
					...(model.reference === undefined
						? {}
						: {
								references: {
									maxPictures: model.reference.maxPictures,
									usdPerPicture: model.reference.usdPerPicture,
								},
							}),
				})),
			};
		});
		// The same bad entry can show up for each job; report it once.
		const problems = new Map(
			jobs.flatMap(({ problems }) =>
				problems.map(({ message, fix }) => [message, { message, fix }]),
			),
		);
		return {
			models: jobs.flatMap(({ rows }) => rows),
			staleAfterDays: STALE_PRICE_DAYS,
			problems: [...problems.values()],
			settingsIssues: ctx.settingsIssues,
		};
	}),
	render: (o) => {
		const jobs = [...new Set(o.models.map((m) => m.job))];
		return [
			...jobs.flatMap((job) => {
				const rows = o.models.filter((m) => m.job === job);
				const width = Math.max(...rows.map((m) => m.name.length));
				return [
					`${job}, by ${rows[0]?.provider}:`,
					...rows.map((m) => {
						const unit = `$${m.usdPerUnit} per ${m.billedBy}${m.roundUp ? ", rounded up" : ""}${picturesNote(m.references)}`;
						const age =
							m.daysSinceChecked < 0
								? "in the future, check the date"
								: `${m.daysSinceChecked} day${m.daysSinceChecked === 1 ? "" : "s"} ago`;
						const stale = m.daysSinceChecked > o.staleAfterDays ? ", check it again" : "";
						return `  ${m.inUse ? "●" : " "} ${m.name.padEnd(width)}  ${unit}, checked ${m.priceChecked} (${age}${stale})`;
					}),
				];
			}),
			"",
			"● in use. Change a price, or add a model, under models in config.json.",
			...o.problems.flatMap(({ message, fix }) => ["", `✗ ${message}`, `  → ${fix}`]),
		].join("\n");
	},
});
