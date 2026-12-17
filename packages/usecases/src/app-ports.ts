// Every port the app provides, each context's own together: what the CLI and MCP mount, and what an
// operation in the registry may need. Only the app knows every context.

import type {
	Downloader,
	MusicMaker,
	RhythmFinder,
	Transcriber,
	VoiceMaker,
} from "./audio/ports.ts";
import type { Brands } from "./brand/ports.ts";
import type { ImageMaker } from "./images/ports.ts";
import type { FreshnessChecks } from "./manifest/freshness.ts";
import type { AttemptHistory } from "./manifest/ports.ts";
import type { MediaTools } from "./ports.ts";
import type { NotesFolder } from "./posts/ports.ts";
import type { Outbox } from "./publishing/ports.ts";
import type {
	CapcutApp,
	ClipMaker,
	ClipTools,
	FontDownloader,
	LayoutDrawer,
	Renderer,
	ShippedFonts,
} from "./render/ports.ts";
import type { Notifier } from "./review/ports.ts";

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
	| FreshnessChecks;
