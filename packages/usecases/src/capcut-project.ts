// The CapCut desktop project `capcut export --project` writes beside the plain export, an
// experiment: `capcut/project/<slug>-<time>/` with the clips, audio, captions and text overlay
// already on the timeline. Copied into CapCut's projects folder, it opens there.
//
// Each export names its project after the time, so copying a new one into CapCut never replaces
// a project the user already edited there. The folder is written under a hidden name and renamed
// once whole, so a failure never leaves half a project.

import { randomUUID } from "node:crypto";
import { mkdirSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import {
	CAPCUT_TARGET,
	type CapcutAudio,
	CapcutDraft,
	CapcutMeta,
	capcutProject,
} from "@shorts-studio/domain/capcut-draft";
import { fromSrt } from "@shorts-studio/domain/captions";
import { fileStep, readText, writeJsonFile } from "@shorts-studio/kernel";
import type { Context } from "@shorts-studio/manifest";
import { DateTime, Effect } from "effect";
import { CapcutApp } from "./render/ports.ts";

/** The project folder inside the export. */
export const PROJECT_FOLDER = "project";

/** What the plain export holds, each file by its path inside the export folder. */
export interface ExportedMedia {
	readonly slug: string;
	/** The export folder, absolute. */
	readonly out: string;
	readonly clips: ReadonlyArray<{ readonly file: string; readonly frames: number }>;
	readonly voice: { readonly file: string; readonly seconds: number } | undefined;
	readonly music: { readonly file: string; readonly seconds: number } | undefined;
	readonly overlay: string | undefined;
}

/** The project `writeCapcutProject` wrote, for the README and the command's output. */
export interface CapcutProject {
	/** The project's folder, absolute. */
	readonly dir: string;
	/** The folder CapCut keeps its projects in here, when it runs here. */
	readonly projectsDir: string | undefined;
	/** Why the installed CapCut may not open it, when its version differs from the target. */
	readonly warning: string | undefined;
	/** What its timeline holds besides the clips, for the README. */
	readonly holds: {
		readonly audio: boolean;
		readonly captions: boolean;
		readonly overlay: boolean;
	};
}

const twoDigits = (n: number): string => String(n).padStart(2, "0");

/** The local time as `yyyymmdd-hhmmss`, which sorts in time order. */
const stampOf = (ctx: Context): string => {
	const at = DateTime.toParts(DateTime.makeZonedUnsafe(ctx.now(), { timeZone: ctx.timeZone }));
	return `${at.year}${twoDigits(at.month)}${twoDigits(at.day)}-${twoDigits(at.hour)}${twoDigits(at.minute)}${twoDigits(at.second)}`;
};

/** Major and minor: CapCut's format changes between releases, not between their patches. */
const releaseOf = (version: string): string => version.split(".").slice(0, 2).join(".");

/** Why the installed CapCut may not open the project: none when it's the target's release. */
export const versionWarning = (installed: string | undefined): string | undefined =>
	installed === undefined || releaseOf(installed) === releaseOf(CAPCUT_TARGET)
		? undefined
		: `Your CapCut is ${installed}, and this project is written for CapCut ${CAPCUT_TARGET}. If it won't open, use the plain export, or make a sample project in your CapCut and run scripts/capcut-template.ts on it.`;

const audioIn = (
	out: string,
	audio: ExportedMedia["voice"] | ExportedMedia["music"],
): CapcutAudio | undefined =>
	audio === undefined ? undefined : { path: join(out, audio.file), seconds: audio.seconds };

/** Writes the project into the export, and says whether the installed CapCut may refuse it. */
export const writeCapcutProject = Effect.fnUntraced(function* (ctx: Context, media: ExportedMedia) {
	const app = yield* CapcutApp;
	const installed = yield* app.version();
	const srt = yield* readText(
		join(media.out, "captions.srt"),
		`Run capcut export --post ${media.slug} again.`,
	);
	const name = `${media.slug}-${stampOf(ctx)}`;
	const projects = join(media.out, PROJECT_FOLDER);
	// The paths CapCut records are where the project will be once it's copied there.
	const root = app.projectsDir ?? projects;
	const { draft, meta } = capcutProject({
		name,
		folder: join(root, name),
		root,
		clips: media.clips.map((clip) => ({ path: join(media.out, clip.file), frames: clip.frames })),
		voice: audioIn(media.out, media.voice),
		music: audioIn(media.out, media.music),
		captions: fromSrt(srt),
		overlay: media.overlay === undefined ? undefined : join(media.out, media.overlay),
		createdMicros: ctx.now().getTime() * 1000,
		newId: () => randomUUID().toUpperCase(),
	});

	const dir = join(projects, name);
	const partial = join(projects, `.${name}.partial`);
	const fix = `Check that ${projects} is writable, then run capcut export --post ${media.slug} --project again.`;
	yield* fileStep(() => mkdirSync(partial, { recursive: true }), fix).pipe(
		// macOS and older CapCut read draft_info.json; Windows reads draft_content.json.
		Effect.andThen(writeJsonFile(join(partial, "draft_info.json"), CapcutDraft, draft)),
		Effect.andThen(writeJsonFile(join(partial, "draft_content.json"), CapcutDraft, draft)),
		Effect.andThen(writeJsonFile(join(partial, "draft_meta_info.json"), CapcutMeta, meta)),
		Effect.andThen(fileStep(() => renameSync(partial, dir), fix)),
		Effect.onError(() => Effect.sync(() => rmSync(partial, { recursive: true, force: true }))),
	);
	const types = draft.tracks.map((track) => track.type);
	return {
		dir,
		projectsDir: app.projectsDir,
		warning: versionWarning(installed),
		holds: {
			audio: types.includes("audio"),
			captions: types.includes("text"),
			overlay: types.filter((type) => type === "video").length > 1,
		},
	} satisfies CapcutProject;
});
