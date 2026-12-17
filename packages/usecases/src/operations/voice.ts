// The voice library: `voice search` looks in the voice provider's library, `voice preview` plays a
// sample on this machine, and `voice add` saves a voice in brand.json under a name scripts use.
// Saving also adds a shared ElevenLabs voice to the account, which speaking it needs.

import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fail, type ShortsError } from "@shorts-studio/domain/errors";
import { Effect, Schema } from "effect";
import { type FoundVoice, VoiceMaker } from "../audio/ports.ts";
import { type Context, LibraryVoice, VoiceName } from "../context.ts";
import { ensureDir, hashOf, readJsonFile, writeJsonFile } from "../files.ts";
import { defineOperation, p } from "../operation.ts";
import { MediaTools } from "../ports.ts";
import { profileNamed } from "../post-brand.ts";
import { agentStep, definedArgs } from "../steps.ts";

const FoundRow = Schema.Struct({
	voiceId: Schema.String,
	name: Schema.String,
	languages: Schema.Array(Schema.String),
	tags: Schema.Array(Schema.String),
	previewUrl: Schema.optionalKey(Schema.String),
	/** Its owner in a shared library: pass it to voice add, which adds the voice to the account. */
	owner: Schema.optionalKey(Schema.String),
	/** The name it's saved under in brand.json, when it's in the library already. */
	inLibrary: Schema.optionalKey(Schema.String),
});

/** A list given as `a,b`, without blanks. */
const listOf = (text: string | undefined): ReadonlyArray<string> =>
	(text ?? "")
		.split(",")
		.map((item) => item.trim())
		.filter((item) => item !== "");

/** The library's name for `voiceId`, if it has it. */
const libraryNameOf = (ctx: Context, provider: string, voiceId: string): string | undefined =>
	Object.entries(ctx.brand.voices ?? {}).find(
		([, voice]) => voice.provider === provider && voice.voiceId === voiceId,
	)?.[0];

export const voiceSearch = defineOperation({
	name: "voice_search",
	description:
		"Search the voice provider's library (voice.provider in config.json) for voices to read scripts: by words such as warm or narrator, and by a language the voice speaks well. Lists each voice's sample to listen to. Free.",
	params: {
		query: p.optional(p.string("Words to look for, e.g. warm narrator")),
		language: p.optional(
			p.string("A language the voice must speak, as an ISO 639 code: ca, es, en"),
		),
		limit: p.optional(p.int("How many voices to list (default 10, at most 50)")),
	},
	output: Schema.Struct({ provider: Schema.String, voices: Schema.Array(FoundRow) }),
	surface: "cli-and-mcp",
	spends: false,
	hints: { readonly: true, destructive: false, idempotent: true, openWorld: true },
	run: Effect.fn("voice_search")(function* (input, ctx) {
		const maker = yield* VoiceMaker;
		const limit = Math.min(50, Math.max(1, input.limit ?? 10));
		const found = yield* maker.search({ text: input.query, language: input.language, limit });
		return {
			provider: maker.provider,
			voices: found.map((voice) => {
				const saved = libraryNameOf(ctx, maker.provider, voice.voiceId);
				return {
					voiceId: voice.voiceId,
					name: voice.name,
					languages: voice.languages,
					tags: voice.tags,
					...(voice.previewUrl === undefined ? {} : { previewUrl: voice.previewUrl }),
					...(voice.ownerId === undefined ? {} : { owner: voice.ownerId }),
					...(saved === undefined ? {} : { inLibrary: saved }),
				};
			}),
		};
	}),
	render: (o) =>
		[
			`${o.voices.length} ${o.provider} voice${o.voices.length === 1 ? "" : "s"}:`,
			...o.voices.flatMap((voice) => [
				`  ${voice.voiceId}  ${voice.name}${voice.inLibrary === undefined ? "" : ` (in the library as ${voice.inLibrary})`}`,
				`    ${[voice.languages.join(", "), voice.tags.join(", ")].filter((part) => part !== "").join(" · ")}`,
				...(voice.previewUrl === undefined ? [] : [`    sample: ${voice.previewUrl}`]),
			]),
			"",
			"Listen with voice preview --url <sample>, then save one with voice add.",
		].join("\n"),
});

/** A sample's address, from the library voice `name` or as given; only https is fetched. */
const sampleOf = (
	ctx: Context,
	input: { readonly name?: string | undefined; readonly url?: string | undefined },
): Effect.Effect<string, ShortsError> => {
	if ((input.name === undefined) === (input.url === undefined)) {
		return Effect.fail(
			fail(
				"usage",
				"Give a voice with --name, or a sample with --url, not both.",
				"voice preview --url <sample from voice search>",
			),
		);
	}
	const url = input.url ?? ctx.brand.voices?.[input.name ?? ""]?.preview;
	if (url === undefined) {
		return Effect.fail(
			fail(
				"not-found",
				`The library has no sample for ${input.name}.`,
				"Find the voice with voice search, then play its sample with voice preview --url <sample>.",
			),
		);
	}
	return URL.parse(url)?.protocol === "https:"
		? Effect.succeed(url)
		: Effect.fail(
				fail(
					"usage",
					`${url} isn't an https address.`,
					"Use the sample address voice search lists.",
				),
			);
};

export const voicePreview = defineOperation({
	name: "voice_preview",
	description:
		"Play a voice's sample on this machine's speakers: a library voice by name, or a sample address from voice search. CLI only: it plays where the terminal is.",
	params: {
		name: p.optional(p.string("A voice in the library (brand.json voices)")),
		url: p.optional(p.string("A sample address voice search listed")),
	},
	output: Schema.Struct({ played: Schema.String }),
	surface: "cli-only",
	spends: false,
	hints: { readonly: true, destructive: false, idempotent: true, openWorld: true },
	run: Effect.fn("voice_preview")(function* (input, ctx) {
		const url = yield* sampleOf(ctx, input);
		const media = yield* MediaTools;
		// Fetched once into the cache, so playing it again works offline.
		const folder = join(ctx.paths.cache, "voice-samples");
		const file = join(folder, `${hashOf(url).slice(0, 16)}.m4a`);
		if (!existsSync(file)) {
			yield* ensureDir(folder);
			yield* media.extractAudio(url, file);
		}
		yield* media.play(file);
		return { played: url };
	}),
	render: (o) => `Played ${o.played}`,
});

/**
 * brand.json as `voice add` reads it: any settings, kept as they are, with `voices` an object of
 * names. Its own settings are checked when shorts-studio starts; this keeps what it writes back.
 */
const BrandFile = Schema.Record(Schema.String, Schema.Unknown).check(
	Schema.makeFilter((brand) => {
		const voices = brand["voices"];
		return voices === undefined ||
			(typeof voices === "object" && voices !== null && !Array.isArray(voices))
			? undefined
			: { path: ["voices"], issue: "voices is an object of voices by name" };
	}),
);

/** A brand file with `voice` saved under `name`, every other value kept as written. */
const savedInBrand = Effect.fnUntraced(function* (
	file: string,
	name: string,
	voice: typeof LibraryVoice.Type,
) {
	const fix = `Fix ${file} by hand (it must be a JSON object), then run voice add again.`;
	const brand = existsSync(file) ? yield* readJsonFile(file, BrandFile, fix) : {};
	const voices = (brand["voices"] ?? {}) as Readonly<Record<string, unknown>>;
	yield* ensureDir(dirname(file));
	yield* writeJsonFile(file, BrandFile, { ...brand, voices: { ...voices, [name]: voice } });
	return file;
});

const decodeVoice = Schema.decodeUnknownEffect(LibraryVoice, { errors: "all" });
const decodeName = Schema.decodeUnknownEffect(VoiceName);

export const voiceAdd = defineOperation({
	name: "voice_add",
	description:
		"Save a voice in the library (brand.json voices, or a brand profile's with brand) under a name scripts use with voice: <name> or [voice: <name>]. A shared ElevenLabs voice is also added to the account, which speaking it needs and which takes one of the account's voice slots. Free.",
	params: {
		name: p.string("The name scripts use, e.g. deep-narrator"),
		voiceId: p.string("The voice's id, as voice search lists it"),
		languages: p.string("Languages it speaks well, comma-separated ISO 639 codes, e.g. ca,es"),
		owner: p.optional(
			p.string("Its owner, as voice search lists it, for a shared voice not in the account yet"),
		),
		vibe: p.optional(p.string("Words for how it sounds, comma-separated, e.g. warm,serious")),
		model: p.optional(
			p.string("The voice model it speaks with (default: voice.model in config.json)"),
		),
		preview: p.optional(p.string("Its sample's address, for voice preview")),
		brand: p.optional(
			p.string("Brand profile whose library it goes in, e.g. north (default: brand.json)"),
		),
	},
	output: Schema.Struct({
		name: Schema.String,
		voiceId: Schema.String,
		file: Schema.String,
		/** The brand profile it went in; absent for brand.json. */
		brand: Schema.optionalKey(Schema.String),
		addedToAccount: Schema.Boolean,
	}),
	surface: "cli-and-mcp",
	spends: false,
	hints: { readonly: false, destructive: false, idempotent: true, openWorld: true },
	run: Effect.fn("voice_add")(function* (input, ctx) {
		const name = yield* decodeName(input.name).pipe(
			Effect.mapError(() =>
				fail(
					"usage",
					`"${input.name}" can't be a voice's name.`,
					"Use lowercase letters, digits and dashes, such as deep-narrator.",
				),
			),
		);
		// Checked before the account changes, so a bad entry adds nothing.
		const profile =
			input.brand === undefined
				? undefined
				: yield* profileNamed(ctx, input.brand, (closest) =>
						agentStep("voice_add", { ...definedArgs(input), brand: closest }),
					);
		const maker = yield* VoiceMaker;
		const draft = yield* decodeVoice({
			provider: maker.provider,
			voiceId: input.voiceId,
			languages: listOf(input.languages),
			...(input.vibe === undefined ? {} : { vibe: listOf(input.vibe) }),
			...(input.model === undefined ? {} : { model: input.model }),
			...(input.preview === undefined ? {} : { preview: input.preview }),
		}).pipe(
			Effect.mapError((error) =>
				fail(
					"usage",
					`The voice can't be saved: ${error.message}`,
					"Give its id and the languages it speaks, e.g. --languages ca,es.",
				),
			),
		);
		const shared: FoundVoice = {
			voiceId: input.voiceId,
			name,
			languages: draft.languages,
			tags: draft.vibe ?? [],
			previewUrl: draft.preview,
			ownerId: input.owner,
		};
		const voiceId = yield* maker.addToAccount(shared, name);
		const file = yield* savedInBrand(profile?.file ?? join(ctx.paths.data, "brand.json"), name, {
			...draft,
			voiceId,
		});
		return {
			name,
			voiceId,
			file,
			...(profile === undefined ? {} : { brand: profile.name }),
			addedToAccount: input.owner !== undefined,
		};
	}),
	render: (o) =>
		[
			`Saved ${o.name} (${o.voiceId}) in ${o.file}${o.addedToAccount ? ", and added it to the provider's account" : ""}.`,
			o.brand === undefined
				? `Scripts use it with voice: ${o.name}. A running MCP server reads brand.json when it starts: restart it to use the voice.`
				: `Scripts of posts made with --brand ${o.brand} use it with voice: ${o.name}.`,
		].join("\n"),
});
