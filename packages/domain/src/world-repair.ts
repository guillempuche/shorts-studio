// What can be kept of a world's file that breaks the World schema: every valid field stays, a
// misspelt one gets its right name, and the rest is dropped, each change said in a line the user
// can say yes to. It only reads: `world add --repair` keeps the broken file and saves.

import { closest, issueLine, schemaIssues } from "@shorts-studio/kernel";
import { Predicate, Result, Schema } from "effect";
import { DraftHints, World, worldTextOf } from "./manifest/world-file.ts";

/** A broken world's file, repaired as far as its text allows. */
export interface WorldRepair {
	/** Its valid fields: a World, but for a style that's missing or can't be used. */
	readonly kept: Partial<World>;
	/**
	 * What was renamed or dropped, one line each, a dropped one with its old value; also says when no
	 * style is left. Never empty for a file that breaks the schema.
	 */
	readonly changes: ReadonlyArray<string>;
	/**
	 * The file's text, only when nothing in it could be kept (not JSON, cut off, or not UTF-8), for
	 * whoever reads its fields out of it. A character that couldn't be read is a "�".
	 */
	readonly text: string | undefined;
}

type Json = Readonly<Record<string, unknown>>;
type Fields = Readonly<Record<string, Schema.Codec<unknown>>>;

/** One value as far as its field takes it (undefined when it doesn't), and what was dropped. */
interface Mended {
	readonly value: unknown;
	readonly changes: ReadonlyArray<string>;
}

/** Quotes the whole value, however long: an agent without the file can't read the rest elsewhere. */
const dropped = (path: string, value: unknown, why: string): string =>
	`${path} ${JSON.stringify(value)} is dropped: ${why}`;

/** What's wrong with `value` for its field, or undefined when the field takes it. */
const issueOf = (field: Schema.Codec<unknown>, value: unknown): string | undefined => {
	const read = Schema.decodeUnknownResult(field, { errors: "all" })(value);
	if (Result.isSuccess(read)) return undefined;
	return [...new Set(schemaIssues(read.failure).map(({ message }) => message))].join("; ");
};

/** The items a list's field takes, one by one: a bad one goes, and so do those over its limit. */
const mendList = (
	path: string,
	field: Schema.Codec<unknown>,
	items: ReadonlyArray<unknown>,
): Mended => {
	const kept: Array<unknown> = [];
	const changes: Array<string> = [];
	for (const item of items) {
		// Alone first, so a bad item is dropped for its own fault, without the list's limit beside it.
		const issue = issueOf(field, [item]) ?? issueOf(field, [...kept, item]);
		if (issue === undefined) kept.push(item);
		else changes.push(dropped(path, item, issue));
	}
	return { value: kept.length === 0 ? undefined : kept, changes };
};

/** `value` as the field `name` takes it; `path` is where the file has it, maybe misspelt. */
const mendValue = (
	name: string,
	path: string,
	field: Schema.Codec<unknown>,
	value: unknown,
): Mended => {
	// Hint by hint, before the check below: that one ignores keys it doesn't know, so a misspelt
	// hint would pass unseen.
	if (name === "draft" && Predicate.isReadonlyObject(value)) {
		const { kept, changes } = mendFields(DraftHints.fields as Fields, value, `${path}.`);
		const lostAll = changes.length > 0 && Object.keys(kept).length === 0;
		return { value: lostAll ? undefined : kept, changes };
	}
	const issue = issueOf(field, value);
	if (issue === undefined) return { value, changes: [] };
	if (Array.isArray(value) && value.length > 0) {
		const list = mendList(path, field, value);
		if (list.value !== undefined) return list;
	}
	return { value: undefined, changes: [dropped(path, value, issue)] };
};

/**
 * `written`'s values under the names in `fields`: first those spelt right, then the misspelt, so
 * a misspelt field never takes the place of a valid one.
 */
const mendFields = (
	fields: Fields,
	written: Json,
	parent = "",
): { readonly kept: Json; readonly changes: ReadonlyArray<string> } => {
	const kept: Record<string, unknown> = {};
	const changes: Array<string> = [];
	const isField = (key: string) => Object.hasOwn(fields, key);

	for (const [key, value] of Object.entries(written)) {
		const field = isField(key) ? fields[key] : undefined;
		if (field === undefined) continue;
		const mended = mendValue(key, `${parent}${key}`, field, value);
		if (mended.value !== undefined) kept[key] = mended.value;
		changes.push(...mended.changes);
	}

	// `$schema` is for editors, so no misspelt key is taken for it.
	const names = Object.keys(fields).filter((name) => !name.startsWith("$"));
	for (const [key, value] of Object.entries(written)) {
		if (isField(key)) continue;
		const path = `${parent}${key}`;
		const meant = closest(key, names);
		const field = meant === undefined ? undefined : fields[meant];
		if (meant === undefined || field === undefined) {
			changes.push(dropped(path, value, "no field has that name"));
			continue;
		}
		if (Object.hasOwn(kept, meant)) {
			changes.push(dropped(path, value, `the file already has ${parent}${meant}`));
			continue;
		}
		const mended = mendValue(meant, path, field, value);
		if (mended.value !== undefined) {
			kept[meant] = mended.value;
			changes.push(`${path} is renamed to ${parent}${meant}`);
		}
		changes.push(...mended.changes);
	}

	return { kept, changes };
};

const parseJson = Schema.decodeUnknownResult(Schema.fromJsonString(Schema.Unknown));

/** What can be kept of a world's file. */
export const repairWorldFile = (bytes: Uint8Array): WorldRepair => {
	const read = Result.flatMap(worldTextOf(bytes), (text) =>
		Result.mapError(parseJson(text), issueLine),
	);
	if (Result.isFailure(read) || !Predicate.isReadonlyObject(read.success)) {
		const why = Result.isFailure(read) ? read.failure : "it holds no fields";
		return {
			kept: {},
			changes: [`nothing in the file could be kept: ${why}`],
			// Loosely, unlike `worldTextOf`: a few unreadable characters shouldn't hide the rest.
			text: new TextDecoder().decode(bytes),
		};
	}
	// Each value was checked by its own field, so what's kept is a World's fields.
	const { kept, changes } = mendFields(World.fields as Fields, read.success);
	const missingStyle = Object.hasOwn(kept, "style")
		? []
		: ["there's no style left, and a world needs one"];
	return { kept: kept as Partial<World>, changes: [...changes, ...missingStyle], text: undefined };
};
