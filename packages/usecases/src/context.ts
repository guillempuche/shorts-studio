// What every use case receives besides its ports: where files live, the user's settings, API
// keys, the clock and the log. Plain values only; outside services and tools are ports
// (ports.ts), so a fork swaps a provider without touching a use case.

import { Look } from "@shorts-studio/domain/look";
import type { BrandName } from "@shorts-studio/domain/manifest/brand-name";
import { WorldName } from "@shorts-studio/domain/manifest/world";
import { Mode } from "@shorts-studio/domain/mode";
import { ModelSettings } from "@shorts-studio/domain/models";
import type { Post } from "@shorts-studio/domain/post";
import { type DateTime, type Redacted, Schema } from "effect";
import type { PageDecider } from "./review-page/decider.ts";

export interface Paths {
	/** brand.json, config.json and the spend ledger. */
	readonly data: string;
	/** Post folders (`mine/`) and saved collections (`saved/`). */
	readonly posts: string;
	/**
	 * This machine's own files, such as the render and request slots. Never in the data folder,
	 * which may be synced between machines.
	 */
	readonly cache: string;
	/**
	 * Where the user's browser saves downloads: `image import` looks there for Midjourney's. Only
	 * read, never written.
	 */
	readonly downloads: string;
}

/** An optional setting with the description editors show (it's in the published JSON Schema). */
const setting = <S extends Schema.Top>(schema: S, description: string) =>
	Schema.optionalKey(schema.annotate({ description }));

/** Which provider does a job, and with which model. Unset: the provider's own default. */
const ProviderChoice = (job: string) =>
	Schema.Struct({
		provider: setting(Schema.String, `The provider that ${job}, e.g. "fal". Unset: the default.`),
		model: setting(Schema.String, "One of the provider's models. Unset: the provider's default."),
	});

const SchemaLink = setting(
	Schema.String,
	"Where the JSON Schema for this file is, so an editor can complete and check it.",
);

/** Spending caps in US dollars, for each one config.json leaves unset. */
export const DEFAULT_CAPS = { dailyUsd: 5, monthlyUsd: 100, postUsd: 2 } as const;

/** Requests in flight to one provider, across every post and process, unless config.json says. */
export const DEFAULT_PROVIDER_PARALLEL = 3;

/**
 * Memory each render slot stands for by default: the costliest job that holds one, with room to
 * spare (docs/research/render-memory.md).
 */
export const MEMORY_PER_RENDER_SLOT = 4 * 1024 ** 3;

/** Memory left to the machine itself before render slots are counted: the system, agents, a browser. */
export const MEMORY_KEPT_BACK = 4 * 1024 ** 3;

/**
 * Cores each render slot stands for by default: one draft already keeps 10 cores busy, so more
 * drafts at once than this finish no sooner in all (docs/research/render-memory.md).
 */
export const CORES_PER_RENDER_SLOT = 5;

/** A count of 1 or more. */
const Count = Schema.Int.check(Schema.isGreaterThanOrEqualTo(1));

/** A spending cap: $0 or more. */
const Cap = Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0));

/** config.json: providers, limits and tools. Every value can be overridden by `SHORTS_<PATH>`. */
export const Config = Schema.Struct({
	$schema: SchemaLink,
	mode: setting(
		Mode,
		'How you work, recorded on each post you create: "storyteller" (plain words, picking from options), "creator" (the daily loop) or "explorer" (trying looks and models). Default "creator". A mode changes words, defaults and the next step suggested, never approvals, caps or dry runs.',
	),
	caps: setting(
		Schema.Struct({
			dailyUsd: setting(
				Cap,
				`Most spent on paid calls in one day, in US dollars. Default ${DEFAULT_CAPS.dailyUsd}.`,
			),
			monthlyUsd: setting(
				Cap,
				`Most spent on paid calls in one calendar month, in US dollars. Default ${DEFAULT_CAPS.monthlyUsd}.`,
			),
			postUsd: setting(
				Cap,
				`Most spent on one post, in US dollars. Default ${DEFAULT_CAPS.postUsd}.`,
			),
		}),
		"Spending limits, checked before every paid call. Days and months follow the machine's time zone.",
	),
	transcribe: setting(ProviderChoice("transcribes audio"), "Transcription with word timings."),
	image: setting(ProviderChoice("makes the images"), "One image per beat."),
	voice: setting(
		ProviderChoice("speaks voice-overs"),
		'A voice-over read from the script (audio voice). Each voice in brand.json names its own provider; this one is searched by voice search. Default "elevenlabs".',
	),
	music: setting(
		ProviderChoice("makes music"),
		"Music for a post, or under its voice-over (audio music).",
	),
	clip: setting(
		ProviderChoice("animates beats"),
		"AI video from a beat's image, for beats the user marked in review (clip animate).",
	),
	models: setting(
		Schema.Record(Schema.String, ModelSettings),
		"Models by name: a new one with every field, or a provider's own one with only what changes, such as its price.",
	),
	render: setting(
		Schema.Struct({
			slots: setting(
				Count,
				"How many drafts, CapCut exports and clip conversions run at once on this machine. Default: one per 4 GB of memory after 4 GB kept for the system, and one per 5 cores, whichever is fewer, at least one (a container's limits when there are).",
			),
			text: setting(
				Schema.Literals(["ass", "takumi"]),
				'What draws a draft\'s captions and hook: "ass" (libass, inside ffmpeg) or "takumi". Default "ass".',
			),
		}),
		"Rendering drafts.",
	),
	tools: setting(
		Schema.Struct({
			ffmpeg: setting(
				Schema.String,
				"Absolute path of the ffmpeg to run, e.g. /opt/homebrew/opt/ffmpeg-full/bin/ffmpeg. The ffprobe and ffplay beside it are used too. Unset: the one on PATH.",
			),
			ffprobe: setting(
				Schema.String,
				"Absolute path of the ffprobe to run. Unset: the one beside tools.ffmpeg, else the one on PATH.",
			),
		}),
		"The programs to run, for an ffmpeg that isn't on PATH (a keg-only Homebrew one, or an MCP server started by an app).",
	),
	providers: setting(
		Schema.Record(
			Schema.String,
			Schema.Struct({
				parallel: setting(
					Count,
					`Requests in flight to this provider at once, across every post and process on this machine. Default ${DEFAULT_PROVIDER_PARALLEL}.`,
				),
			}),
		),
		'Limits by provider, e.g. { "fal": { "parallel": 2 } }. Set in config.json only.',
	),
	download: setting(
		Schema.Struct({
			cookiesFromBrowser: setting(
				Schema.String,
				"Browser whose login yt-dlp reuses, e.g. chrome. Instagram needs one. Unset: none.",
			),
		}),
		"Downloading saved reels and TikToks.",
	),
	captions: setting(
		Schema.Struct({
			highlight: setting(
				Schema.Boolean,
				"Colour each word as it's spoken. Off by default (docs/research/captions.md).",
			),
		}),
		"How burned-in captions read. How they look is brand.json's `look`.",
	),
	midjourney: setting(
		Schema.Struct({
			stealth: setting(
				Schema.Boolean,
				"You make images in Midjourney with Stealth mode (Pro or Mega plans), so they aren't public there. Unset: image export reminds you that they are.",
			),
		}),
		"Making images by hand in Midjourney's own app: image export and image import.",
	),
	notes: setting(
		Schema.Struct({
			dir: setting(
				Schema.String,
				"Absolute path of the folder note export writes one note per post into, e.g. a folder inside a notes app's vault. Unset: no notes.",
			),
		}),
		"Notes about each post, for a notes app.",
	),
	outbox: setting(
		Schema.Struct({
			dir: setting(
				Schema.String,
				"Absolute path of an existing folder, e.g. inside Dropbox, OneDrive or iCloud Drive, that gets copies of each draft waiting for review (review/<slug>/) and of each post ready to publish (ready/<slug>/). Unset: nothing is copied.",
			),
		}),
		"Copies of drafts and finished posts, for watching and posting from another device.",
	),
	review: setting(
		Schema.Struct({
			pageDecisions: setting(
				Schema.Boolean,
				"Let the review page record decisions and edits, each batch signed with a passkey enrolled by review passkey add. On by default; false leaves the page to notes, and decisions to the terminal.",
			),
		}),
		"The review page that review serve opens.",
	),
});
export type Config = typeof Config.Type;

/** A voice's name in the library, as a script names it: lowercase letters, digits and dashes. */
export const VoiceName = Schema.String.check(
	Schema.isPattern(/^[a-z0-9][a-z0-9-]{0,39}$/u, {
		message: "a voice's name is lowercase letters, digits and dashes, such as deep-narrator",
	}),
);

/** A language a voice speaks well, as an ISO 639 code (`ca`, `es`, `en`). */
const Language = Schema.String.check(
	Schema.isPattern(/^[a-z]{2,3}$/u, {
		message: "a language is an ISO 639 code such as ca, es or en",
	}),
);

/** One voice of the library, as `voice add` saves it. */
export const LibraryVoice = Schema.Struct({
	provider: Schema.NonEmptyString.annotate({
		description: 'The provider that speaks it, e.g. "elevenlabs".',
	}),
	voiceId: Schema.NonEmptyString.annotate({ description: "The provider's id for the voice." }),
	languages: Schema.NonEmptyArray(Language).annotate({
		description:
			"The languages it speaks well, as ISO 639 codes. A script in another language can't use it.",
	}),
	vibe: setting(Schema.Array(Schema.String), 'Words for how it sounds, e.g. ["warm", "serious"].'),
	preview: setting(
		Schema.String.check(
			Schema.isPattern(/^https:\/\//u, { message: "a sample's address starts with https://" }),
		),
		"Where its sample is, for voice preview: an https address.",
	),
	model: setting(
		Schema.String,
		"The voice model it speaks with. Unset: voice.model in config.json, else the provider's default.",
	),
});
export type LibraryVoice = typeof LibraryVoice.Type;

/** brand.json: the creative identity. Every value can be overridden by `SHORTS_BRAND_<PATH>`. */
export const Brand = Schema.Struct({
	$schema: SchemaLink,
	imagePrompt: setting(
		Schema.Struct({
			suffix: setting(
				Schema.String,
				'Style added to every image prompt, e.g. "soft film grain, muted colours".',
			),
		}),
		"How every image prompt ends.",
	),
	look: setting(
		Look,
		"Fonts, colours, text size, corner radius and caption layout, for captions, slides and covers.",
	),
	defaultWorld: setting(
		WorldName,
		"The world a new post gets when post create names none: worlds/<name>.json in the data folder.",
	),
	voices: setting(
		Schema.Record(VoiceName, LibraryVoice),
		"The voice library, by name: the voices scripts name with voice: and [voice: …]. Set in brand.json only, with voice add.",
	),
});
export type Brand = typeof Brand.Type;

/**
 * Settings that moved out of config.json when the look moved to brand.json: where each went, so
 * a file that still has one says so.
 */
export const MOVED_SETTINGS: Readonly<Record<string, string>> = {
	"captions.font": "brand.json's look.fonts.captions",
	"captions.fontSize": "brand.json's look.textSize",
	"captions.fontsDir": "the data folder's fonts/ (font add --file)",
};

/**
 * A setting that can't be used, or names no setting: config.json, brand.json or a SHORTS_*
 * variable. `risk` is what that puts at risk, which a refusal to spend says: the caps (they may be
 * the defaults), the brand's style, or one setting left at its default.
 */
export const SettingsIssue = Schema.Struct({
	source: Schema.String.annotate({ description: "The file or the variable." }),
	risk: Schema.Literals(["caps", "brand", "setting"]),
	text: Schema.String,
	setting: Schema.optionalKey(
		Schema.String.annotate({ description: "The setting left at its default, when it's one." }),
	),
});
export type SettingsIssue = typeof SettingsIssue.Type;

/** A settings issue as one line: `<file or variable>: <what's wrong>`. */
export const settingsIssueLine = (issue: SettingsIssue): string => `${issue.source}: ${issue.text}`;

/** An MCP server reads the settings and its environment once, when it starts. */
export const MCP_RESTART =
	"A running MCP server keeps the settings and environment it started with: restart it after the fix.";

/**
 * Where each cap's value comes from: `default`, the config.json that set it, or the `SHORTS_CAPS_*`
 * variable that did.
 */
export const CapsFrom = Schema.Struct({
	dailyUsd: Schema.String,
	monthlyUsd: Schema.String,
	postUsd: Schema.String,
});
export type CapsFrom = typeof CapsFrom.Type;

/** A cap's source, in words: `set by SHORTS_CAPS_DAILY_USD`, `set in <file>`, or `the default`. */
export const capSetBy = (source: string): string => {
	if (source === "default") return "the default";
	return /^SHORTS_[A-Z0-9_]+$/.test(source) ? `set by ${source}` : `set in ${source}`;
};

/**
 * Which brand profile a run uses. `gone` when the post records it but its file was removed since:
 * only `post show` runs then, to say so.
 */
export interface BrandProfileRef {
	readonly name: BrandName;
	readonly file: string;
	readonly gone?: true;
}

/** The file a run's brand comes from, as messages name it: brand.json, or the post's profile. */
export const brandFileOf = (ctx: Context): string => ctx.brandProfile?.file ?? "brand.json";

/**
 * Where an API key is looked up: an environment variable, then the OS's key store under the
 * `keychain` name (a macOS Keychain service, a Windows Credential Manager generic target).
 */
export interface KeySpec {
	readonly env: string;
	readonly keychain: string;
}

/** The person's answer when asked to confirm a decision. */
export type Decision = "yes" | "no";

/** Per post.json path, the text last read and the post decoded from it. */
export type PostMemo = Map<string, { readonly text: string; readonly post: Post }>;

export interface Context {
	readonly paths: Paths;
	/** The variable that chose each folder (`SHORTS_DATA_DIR`), or undefined for its default. */
	readonly pathsFrom: { readonly [Folder in keyof Paths]: string | undefined };
	readonly config: Config;
	/** brand.json's settings, or the post's brand profile's on a run for a post that has one. */
	readonly brand: Brand;
	/** The post's brand profile that `brand` came from; absent when it's brand.json. */
	readonly brandProfile?: BrandProfileRef;
	readonly capsFrom: CapsFrom;
	/**
	 * Settings that can't be used, or that name no setting. Each one's default applies, nothing
	 * may be spent until it's fixed, and doctor reports it as a problem to fix.
	 */
	readonly settingsIssues: ReadonlyArray<SettingsIssue>;
	/** Settings that fell back to a default without stopping anything, such as TZ. Doctor warns. */
	readonly settingsWarnings: ReadonlyArray<string>;
	/**
	 * The running version, set only on the installed binary with update checks on: doctor then
	 * reports a newer release from the cache. Absent on source, Nix and sandbox runs.
	 */
	readonly release?: {
		readonly current: string;
		/** The binary's folder when it isn't the installer's default; the update command names it. */
		readonly installDir?: string | undefined;
	};
	/** The `SHORTS_BRAND_*` variables set: they change brand.json, never a brand profile. */
	readonly brandVariables: ReadonlyArray<string>;
	/**
	 * An API key, or undefined when it isn't set. Redacted, so printing it shows `<redacted>`.
	 * Never rejects: a lookup that fails (no keychain, a locked one) reads as unset.
	 */
	readonly secret: (key: KeySpec) => Promise<Redacted.Redacted<string> | undefined>;
	readonly now: () => Date;
	/**
	 * When process `pid` started, or undefined when that can't be told (Windows, no `ps`, no such
	 * process). A lock uses it to tell its holder from a later program given the same number.
	 * Never rejects.
	 */
	readonly processStartedAt: (pid: number) => Promise<Date | undefined>;
	/** The machine's time zone, which sets where a day and a month start for the caps. */
	readonly timeZone: DateTime.TimeZone;
	/** Memory this process may use: the container's limit when there is one, else the machine's. */
	readonly memoryBytes: number;
	/** CPU cores this process may use: the container's share when there is one, else the machine's. */
	readonly cores: number;
	/**
	 * This machine's id, kept in its cache folder: lock files record it, so a lock that came over
	 * with a synced folder is told apart from this machine's own. Unlike the host name, it doesn't
	 * change with the network. Made the first time a lock asks for it.
	 */
	readonly machineId: () => string;
	/**
	 * A person is at the terminal: stdin is one. An agent's shell and an MCP server have none,
	 * so the user's own decisions check it.
	 */
	readonly interactive: boolean;
	/**
	 * The variable that marks this shell as a coding agent's (`CLAUDECODE`, Codex's sandbox), or
	 * undefined. An agent with a pseudo-terminal passes `interactive`, so the user's decisions check
	 * this too.
	 */
	readonly agentShell: string | undefined;
	/**
	 * Asks the person to confirm one of their decisions, outside the shell that ran it where it can
	 * (a system dialog on a Mac at its screen), else in the terminal. `alone`: the question shows
	 * something of its own post, such as the notes it records, so a batch's one question can't
	 * stand in for it.
	 */
	readonly confirmDecision: (
		question: string,
		options?: { readonly alone?: boolean },
	) => Promise<Decision>;
	/**
	 * Set only on the review page's own runs of a decision, once a passkey signed it: who decides
	 * in place of the terminal (review-page/decider.ts). Never set on the CLI or over MCP.
	 */
	readonly decider?: PageDecider;
	/**
	 * Lock files this run already holds, so taking one again passes through: the page's apply
	 * holds a batch's posts while it runs their decisions, which lock them again.
	 */
	readonly heldLocks?: ReadonlySet<string>;
	/**
	 * Posts already decoded, reused while their post.json reads the same: the review page reads
	 * the same posts many times a second. Commands that run once leave it unset.
	 */
	readonly postMemo?: PostMemo;
	/** Progress and diagnostics: always stderr, since stdout carries results and MCP messages. */
	readonly log: (line: string) => void;
}

/** The default number of render slots, and what memory and cores each allow. */
export interface DefaultRenderSlots {
	readonly slots: number;
	readonly byMemory: number;
	readonly byCores: number;
}

/** One slot per share of memory after what's kept back, and per share of cores; at least one. */
export const defaultRenderSlots = (memoryBytes: number, cores: number): DefaultRenderSlots => {
	const byMemory = Math.floor((memoryBytes - MEMORY_KEPT_BACK) / MEMORY_PER_RENDER_SLOT);
	const byCores = Math.floor(cores / CORES_PER_RENDER_SLOT);
	return { slots: Math.max(1, Math.min(byMemory, byCores)), byMemory, byCores };
};

/** How many renders run at once on this machine: `render.slots`, else the default. */
export const renderSlots = (ctx: Context): number =>
	ctx.config.render?.slots ?? defaultRenderSlots(ctx.memoryBytes, ctx.cores).slots;

/** How many requests to `provider` are in flight at once, across every post and process. */
export const providerParallel = (ctx: Context, provider: string): number =>
	ctx.config.providers?.[provider]?.parallel ?? DEFAULT_PROVIDER_PARALLEL;
