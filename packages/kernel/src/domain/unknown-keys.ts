// Keys in a hand-edited file that no field takes: found in the issue of a decode with
// `onExcessProperty: "error"`, each named with the field it most likely meant.

import { Schema, type SchemaIssue } from "effect";
import { closest } from "./closest.ts";

/** An unexpected key's path, and the keys its object takes. */
export interface UnexpectedKey {
	readonly path: ReadonlyArray<string>;
	readonly fields: ReadonlyArray<string>;
}

/**
 * Every key a strict decode found unexpected. In a union, only the keys of the alternative a
 * lenient decode keeps count: another alternative's complaints about this one's own fields aren't
 * about the file.
 */
export const unexpectedKeys = (
	issue: SchemaIssue.Issue,
	path: ReadonlyArray<string> = [],
): Array<UnexpectedKey> => {
	switch (issue._tag) {
		case "Pointer":
			return unexpectedKeys(issue.issue, [...path, ...issue.path.map(String)]);
		case "Filter":
		case "Encoding":
			return unexpectedKeys(issue.issue, path);
		case "Composite":
			return issue.issues.flatMap((inner) => unexpectedKeys(inner, path));
		case "AnyOf": {
			const kept = issue.issues.find(onlyUnexpectedKeys);
			return kept === undefined
				? issue.issues.flatMap((inner) => unexpectedKeys(inner, path))
				: unexpectedKeys(kept, path);
		}
		case "UnexpectedKey":
			return [{ path, fields: fieldsOf(issue.ast) }];
		default:
			return [];
	}
};

/** Whether ignoring unexpected keys would let the value through: the lenient decode's pick. */
const onlyUnexpectedKeys = (issue: SchemaIssue.Issue): boolean => {
	switch (issue._tag) {
		case "Pointer":
		case "Filter":
		case "Encoding":
			return onlyUnexpectedKeys(issue.issue);
		case "Composite":
			return issue.issues.every(onlyUnexpectedKeys);
		case "AnyOf":
			return issue.issues.some(onlyUnexpectedKeys);
		case "UnexpectedKey":
			return true;
		default:
			return false;
	}
};

const fieldsOf = (ast: SchemaIssue.UnexpectedKey["ast"]): ReadonlyArray<string> =>
	ast._tag === "Objects"
		? ast.propertySignatures.flatMap(({ name }) => (typeof name === "string" ? [name] : []))
		: [];

/** A key no field takes, by dotted path, with the field it most likely meant. */
export const UnknownKey = Schema.Struct({
	path: Schema.String,
	closest: Schema.optionalKey(Schema.String),
	/** The fields its object takes, when none is close enough to name. */
	fields: Schema.optionalKey(Schema.Array(Schema.String)),
});
export type UnknownKey = typeof UnknownKey.Type;

/** The unknown keys in a strict decode's issue, each with its closest field or the fields there are. */
export const unknownKeysIn = (issue: SchemaIssue.Issue): ReadonlyArray<UnknownKey> =>
	unexpectedKeys(issue).map(({ path, fields }) => {
		const parent = path.slice(0, -1);
		// `$schema` only points editors at the file's Schema; it isn't a field to suggest.
		const named = fields.filter((field) => !field.startsWith("$"));
		const near = closest(path.at(-1) ?? "", named);
		return near === undefined
			? { path: path.join("."), fields: named }
			: { path: path.join("."), closest: [...parent, near].join(".") };
	});

/** `brief.titles isn't a field; the closest is brief.title.` */
export const unknownKeyLine = ({ path, closest: meant, fields }: UnknownKey): string => {
	if (meant !== undefined) return `${path} isn't a field; the closest is ${meant}.`;
	const parent = path.split(".").slice(0, -1).join(".");
	return `${path} isn't a field; ${parent === "" ? "the file" : parent} has ${listed(fields ?? [])}.`;
};

/** `a, b and c`. */
export const listed = (names: ReadonlyArray<string>): string =>
	names.length <= 1
		? (names[0] ?? "nothing")
		: `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
