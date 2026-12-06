// Writes packages/domain/src/capcut-template.generated.ts from a project CapCut desktop saved, so
// `capcut export --project` writes every field that CapCut version writes, with its own defaults.
//
// CapCut's project format is unofficial, and each version adds fields. To follow a new version,
// make a sample project in it, quit CapCut, and run this on the project's folder:
//
//   node scripts/capcut-template.ts "<CapCut projects folder>/<project>"
//
// The sample needs a 9:16 canvas, a clip on the main video track, an audio file on an audio track,
// and captions imported from an SRT file (Text > Captions > Import). Only the shape of each kind
// of object is kept: ids, file paths, names, times and the machine's ids are blanked, and the
// script refuses to write anything that still holds the home folder.

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

type Json = null | boolean | number | string | ReadonlyArray<Json> | JsonObject;
type JsonObject = { readonly [key: string]: Json };

const root = join(import.meta.dirname, "..");
const outFile = join(root, "packages", "domain", "src", "capcut-template.generated.ts");

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Where CapCut keeps its own fonts on macOS: no user's file, and captions need one. */
const APP_FILES = "/Applications/CapCut.app/";

/** Fields that name the user's files or machine, whatever their value. */
const PERSONAL_FIELDS = new Set([
	"device_id",
	"hard_disk_id",
	"mac_address",
	"os_version",
	"material_name",
	"name",
	"group_id",
	"draft_name",
	"draft_fold_path",
	"draft_root_path",
]);

const isPersonalString = (value: string): boolean =>
	UUID.test(value) ||
	// CapCut's stand-in for the project's own folder, which holds its id.
	value.includes("##_draftpath") ||
	// A Windows path, or a Unix one outside CapCut's app.
	/^[A-Za-z]:[\\/]/.test(value) ||
	(value.startsWith("/") && !value.startsWith(APP_FILES));

const isPersonalField = (key: string): boolean =>
	PERSONAL_FIELDS.has(key) || key === "id" || key.endsWith("_id");

/** `value` with every id, path and name blanked, at any depth. */
export const scrub = (value: Json, key = ""): Json => {
	if (typeof value === "string") {
		return isPersonalField(key) || isPersonalString(value) ? "" : value;
	}
	if (Array.isArray(value)) return value.map((item) => scrub(item));
	if (value !== null && typeof value === "object") {
		return Object.fromEntries(
			Object.entries(value as JsonObject).map(([field, inner]) => [field, scrub(inner, field)]),
		);
	}
	return value;
};

const objectAt = (value: Json | undefined, what: string): JsonObject => {
	if (value === null || typeof value !== "object" || Array.isArray(value)) {
		throw new Error(`The sample project has no ${what}.`);
	}
	return value as JsonObject;
};

const listAt = (value: Json | undefined, what: string): ReadonlyArray<Json> => {
	if (!Array.isArray(value)) throw new Error(`The sample project has no ${what}.`);
	return value;
};

/** The first track of `type` (with `flag` when given) that holds a segment. */
const trackOf = (draft: JsonObject, type: string, flag?: number): JsonObject => {
	const track = listAt(draft["tracks"], "tracks")
		.map((entry) => objectAt(entry, "track"))
		.find(
			(entry) =>
				entry["type"] === type &&
				(flag === undefined || entry["flag"] === flag) &&
				listAt(entry["segments"], "segments").length > 0,
		);
	if (track === undefined) {
		throw new Error(
			`The sample project has no ${type} track with a segment: see this script's header for what to put in it.`,
		);
	}
	return track;
};

const firstSegment = (track: JsonObject): JsonObject =>
	objectAt(listAt(track["segments"], "segments")[0], "segment");

/** Each material by its id, with the kind (the `materials` list) it's in. */
const materialsById = (draft: JsonObject): ReadonlyMap<string, readonly [string, JsonObject]> => {
	const byId = new Map<string, readonly [string, JsonObject]>();
	for (const [kind, list] of Object.entries(objectAt(draft["materials"], "materials"))) {
		if (!Array.isArray(list)) continue;
		for (const entry of list) {
			const material = objectAt(entry, `${kind} entry`);
			if (typeof material["id"] === "string") byId.set(material["id"], [kind, material]);
		}
	}
	return byId;
};

/** A caption's content with its text and range emptied: only CapCut's default style is kept. */
const emptyContent = (content: Json | undefined): string => {
	const parsed = objectAt(JSON.parse(String(content)) as Json, "caption content");
	const style = objectAt(listAt(parsed["styles"], "caption styles")[0], "caption style");
	return JSON.stringify({ styles: [{ ...style, range: [0, 0] }], text: "" });
};

/** A track's fields without its segments. */
const trackFields = (track: JsonObject): JsonObject =>
	Object.fromEntries(Object.entries(track).filter(([field]) => field !== "segments"));

/** The template: one scrubbed example of each kind of object a project of ours holds. */
export const templateOf = (draft: JsonObject, meta: JsonObject): JsonObject => {
	const tracks = {
		// Flag 0 is the main video track, not one laid over it.
		video: trackOf(draft, "video", 0),
		audio: trackOf(draft, "audio"),
		text: trackOf(draft, "text"),
	};
	const byId = materialsById(draft);
	const materials: Record<string, Json> = {};
	const refs: Record<string, Json> = {};
	for (const [type, track] of Object.entries(tracks)) {
		const segment = firstSegment(track);
		const [kind, material] = byId.get(String(segment["material_id"])) ?? [];
		if (kind === undefined || material === undefined) {
			throw new Error(`The sample's ${type} segment points to no material.`);
		}
		materials[kind] =
			kind === "texts" ? { ...material, content: emptyContent(material["content"]) } : material;
		// Each segment points to helper materials (speed, canvas…), in an order CapCut keeps.
		refs[type] = listAt(segment["extra_material_refs"], "material refs").map((id) => {
			const [refKind, refMaterial] = byId.get(String(id)) ?? [];
			if (refKind === undefined || refMaterial === undefined) {
				throw new Error(`The sample's ${type} segment points to a missing material.`);
			}
			materials[refKind] = refMaterial;
			return refKind;
		});
	}
	const emptyLists = Object.fromEntries(
		Object.keys(objectAt(draft["materials"], "materials")).map((kind) => [kind, []]),
	);
	const template = {
		draft: { ...draft, id: "", duration: 0, tracks: [], materials: emptyLists },
		meta: {
			...meta,
			draft_id: "",
			draft_materials: listAt(meta["draft_materials"], "media list").map((entry) => ({
				type: objectAt(entry, "media list entry")["type"] ?? 0,
				value: [],
			})),
			draft_timeline_materials_size_: 0,
			tm_draft_create: 0,
			tm_draft_modified: 0,
			tm_duration: 0,
		},
		tracks: {
			video: trackFields(tracks.video),
			audio: trackFields(tracks.audio),
			text: trackFields(tracks.text),
		},
		segments: {
			video: firstSegment(tracks.video),
			audio: firstSegment(tracks.audio),
			text: firstSegment(tracks.text),
		},
		materials,
		refs,
	};
	return objectAt(scrub(template), "template");
};

/** The module the domain package imports. */
export const templateModule = (template: JsonObject, home: string): string => {
	const json = JSON.stringify(template, null, "\t");
	if (json.includes(home)) {
		throw new Error(`The template still names ${home}; add the field holding it to scrub().`);
	}
	const platform = objectAt(objectAt(template["draft"], "draft")["platform"], "platform");
	return [
		`// Generated by scripts/capcut-template.ts from a project CapCut desktop ${String(platform["app_version"])} saved.`,
		"// Run it again on a sample project to follow a new CapCut version; see its header.",
		"",
		`export const CAPCUT_TEMPLATE: unknown = ${json};`,
		"",
	].join("\n");
};

const readJson = (file: string): JsonObject =>
	objectAt(JSON.parse(readFileSync(file, "utf8")) as Json, file);

/** The project's timeline: `draft_info.json` on macOS, `draft_content.json` on Windows. */
const readDraft = (folder: string): JsonObject => {
	const info = join(folder, "draft_info.json");
	return readJson(existsSync(info) ? info : join(folder, "draft_content.json"));
};

// import.meta.main, not a comparison with process.argv[1]: started through a symbolic link, the
// two paths differ.
if (import.meta.main) {
	const folder = process.argv[2];
	if (folder === undefined) {
		console.error('Usage: node scripts/capcut-template.ts "<CapCut project folder>"');
		process.exit(2);
	}
	const template = templateOf(readDraft(folder), readJson(join(folder, "draft_meta_info.json")));
	writeFileSync(outFile, templateModule(template, homedir()));
	console.log(`Wrote ${outFile}`);
}
