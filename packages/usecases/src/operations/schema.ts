// `schema show`: JSON Schemas generated from the same Effect Schemas the code uses, for agents
// without MCP and for editors. post.json, config.json, brand.json and layout files each point at
// theirs in schemas/, so an editor completes and checks them.

import { fail } from "@shorts-studio/domain/errors";
import { Layout } from "@shorts-studio/domain/layouts";
import { CharacterFile } from "@shorts-studio/domain/manifest/character-file";
import { World } from "@shorts-studio/domain/manifest/world-file";
import { Post } from "@shorts-studio/domain/post";
import { Effect, JsonSchema, Schema } from "effect";
import { Brand, Config } from "../context.ts";
import { type AnyOperation, defineOperation, p, toolInputSchema } from "../operation.ts";

/**
 * A standalone draft 2020-12 JSON Schema file for one Effect Schema. `closed` publishes every
 * object as taking no other field, as a command's input does.
 */
export const toJsonSchemaFile = (
	schema: Schema.Top,
	{ closed = false }: { readonly closed?: boolean } = {},
): Record<string, unknown> => {
	const document = Schema.toJsonSchemaDocument(
		schema,
		closed ? { onExcessProperty: "error" } : undefined,
	);
	return {
		$schema: JsonSchema.META_SCHEMA_URI_DRAFT_2020_12,
		...document.schema,
		...(Object.keys(document.definitions).length > 0 ? { $defs: document.definitions } : {}),
	};
};

/** The files shorts-studio reads and writes, by name: each is published as schemas/<name>.schema.json. */
export const FILE_SCHEMAS = {
	post: Post,
	config: Config,
	brand: Brand,
	layout: Layout,
	world: World,
	character: CharacterFile,
} as const;
export type FileSchemaName = keyof typeof FILE_SCHEMAS;

export const fileSchema = (name: FileSchemaName): Record<string, unknown> =>
	toJsonSchemaFile(FILE_SCHEMAS[name]);

const isFileSchema = (name: string): name is FileSchemaName => Object.hasOwn(FILE_SCHEMAS, name);

/** Takes the operation list as a function because that list includes this operation. */
export const makeSchemaShow = (operations: () => ReadonlyArray<AnyOperation>) =>
	defineOperation({
		name: "schema_show",
		description:
			'Show the JSON Schema of post.json, config.json, brand.json, a layout file in layouts/, a world file in worlds/ or a character.json (names "post", "config", "brand", "layout", "world", "character"), or of one command\'s input and output (e.g. "image_generate" or "image generate"). Without a name, list the names, and which commands are CLI only.',
		params: {
			name: p.optional(
				p.string(
					'"post", "config", "brand", "layout", "world", "character" or a command name such as image_generate',
				),
			),
		},
		output: Schema.Struct({
			names: Schema.optionalKey(Schema.Array(Schema.String)),
			/** The commands that aren't MCP tools. */
			cliOnly: Schema.optionalKey(Schema.Array(Schema.String)),
			schema: Schema.optionalKey(Schema.Unknown),
		}),
		surface: "cli-and-mcp",
		spends: false,
		hints: { readonly: true, destructive: false, idempotent: true, openWorld: false },
		run: Effect.fn("schema_show")(function* (input) {
			const ops = operations();
			if (input.name === undefined) {
				return {
					names: [...Object.keys(FILE_SCHEMAS), ...ops.map((op) => op.name)],
					cliOnly: ops.filter((op) => op.surface === "cli-only").map((op) => op.name),
				};
			}
			if (isFileSchema(input.name)) return { schema: fileSchema(input.name) };
			// A command as the CLI writes it, `image generate`, is the tool `image_generate`.
			const name = input.name.trim().replace(/[\s-]+/g, "_");
			const op = ops.find((candidate) => candidate.name === name);
			if (op === undefined) {
				return yield* fail(
					"not-found",
					`No schema named "${input.name}".`,
					"List the names with: schema show",
				);
			}
			return {
				schema: {
					input: toJsonSchemaFile(toolInputSchema(op), { closed: true }),
					output: toJsonSchemaFile(op.output),
				},
			};
		}),
		render: (o) =>
			o.names
				? o.names
						.map((name) => (o.cliOnly?.includes(name) ? `${name} (CLI only)` : name))
						.join("\n")
				: JSON.stringify(o.schema, null, 2),
	});
