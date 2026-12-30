// Every port the app provides, each context's own together: what the CLI and MCP mount, and what an
// operation in the registry may need. Only the app knows every context.

import type { ClipTools, MediaTools, RhythmFinder } from "@shorts-studio/kernel";
import type {
	AttemptHistory,
	FreshnessChecks,
	OutboxSync,
	PasskeyStatus,
	PostPrices,
	PostStatusChecks,
	SavedRequests,
} from "@shorts-studio/manifest";
import type { Downloader, MusicMaker, Transcriber, VoiceMaker } from "./audio/ports.ts";
import type { Brands } from "./brand/ports.ts";
import type { ImageMaker } from "./images/ports.ts";
import type { NotesFolder } from "./posts/ports.ts";
import type { Outbox } from "./publishing/ports.ts";
import type {
	CapcutApp,
	ClipMaker,
	FontDownloader,
	LayoutDrawer,
	Renderer,
	ShippedFonts,
} from "./render/ports.ts";
import type { Notifier } from "./review/ports.ts";
import type { PromptChecks } from "./story/ports.ts";

export type Ports =
	| Transcriber
	| ImageMaker
	| ClipMaker
	| VoiceMaker
	| MusicMaker
	| RhythmFinder
	| MediaTools
	| ClipTools
	| Renderer
	| Downloader
	| AttemptHistory
	| ShippedFonts
	| LayoutDrawer
	| FontDownloader
	| NotesFolder
	| Outbox
	| CapcutApp
	| Brands
	| Notifier
	| FreshnessChecks
	| OutboxSync
	| PostStatusChecks
	| PostPrices
	| SavedRequests
	| PromptChecks
	| PasskeyStatus;
