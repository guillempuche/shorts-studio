// Where brand profiles live in the data folder, and the errors for one that isn't there, shared by
// the file layer and the use-case tests' fake so both say the same.

import { join } from "node:path";
import { closest } from "@shorts-studio/domain/closest";
import { fail, type ShortsError } from "@shorts-studio/domain/errors";
import type { BrandName } from "@shorts-studio/domain/manifest/brand-name";
import type { NextStep } from "@shorts-studio/domain/next-step";
import { agentStep, userStep } from "./steps.ts";

export const brandsDir = (dataDir: string): string => join(dataDir, "brands");

export const brandFile = (dataDir: string, name: BrandName): string =>
	join(brandsDir(dataDir), name, "brand.json");

/** How to get a profile `name` doesn't match: the closest one, else how to make it. */
const brandFix = (dataDir: string, name: string, names: ReadonlyArray<BrandName>): string => {
	const near = closest(name, names);
	if (near !== undefined) return `Did you mean ${near}?`;
	const howToMake = `Make ${join(brandsDir(dataDir), "<name>", "brand.json")}, with the same settings as brand.json`;
	return names.length === 0 ? `${howToMake}.` : `${howToMake}, or use one of: ${names.join(", ")}.`;
};

/**
 * A profile a post records whose file isn't there. Only putting it back helps: a post never
 * changes brand.
 */
export const missingBrand = (dataDir: string, name: BrandName): ShortsError => {
	const file = brandFile(dataDir, name);
	return fail(
		"not-found",
		`No brand profile ${name}: ${file} doesn't exist.`,
		`Ask the user to restore ${file}; posts made with --brand ${name} draw with it.`,
		[userStep(undefined, `the user restores ${file}`)],
	);
};

/**
 * A `--brand` that names no profile: `problem` says why when the name itself isn't valid. `retry`
 * is the same call with the closest name.
 */
export const unknownBrand = (
	dataDir: string,
	name: string,
	names: ReadonlyArray<BrandName>,
	retry: (closest: BrandName) => NextStep,
	problem = `No brand profile is called "${name}" in ${brandsDir(dataDir)}.`,
): ShortsError => {
	const near = closest(name, names);
	return fail("usage", problem, brandFix(dataDir, name, names), [
		...(near === undefined ? [] : [retry(near)]),
		agentStep("brand_list", {}, { or: near !== undefined }),
	]);
};
