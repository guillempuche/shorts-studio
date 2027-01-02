// Every operation, in the order `--help` lists them. Adding one here puts it on both the CLI
// and MCP. The parity test checks that they agree.

import type { Operation, Params } from "@shorts-studio/manifest";
import { withPostNames } from "@shorts-studio/manifest";
import type { Ports } from "../app-ports.ts";
import { withPostBrand } from "../post-brand.ts";
import { attemptPick, attemptReject, attemptReport } from "./attempt.ts";
import { audioTranscribe } from "./audio.ts";
import { audioMusic } from "./audio-music.ts";
import { audioVoice } from "./audio-voice.ts";
import { beatPlan, beatSet } from "./beat.ts";
import { brandList } from "./brand.ts";
import { budgetShow } from "./budget.ts";
import { capcutExport } from "./capcut.ts";
import { captionBreak, captionFix } from "./caption.ts";
import { carouselCheck, carouselRemove, carouselSet, slideSet } from "./carousel.ts";
import { carouselRender } from "./carousel-render.ts";
import { carouselReview } from "./carousel-review.ts";
import { characterAdd, characterList } from "./character.ts";
import { clipImport, clipRemove } from "./clip.ts";
import { clipAnimate } from "./clip-animate.ts";
import { configCheck, configShow } from "./config.ts";
import { copySet } from "./copy.ts";
import { coverRender } from "./cover.ts";
import { draftRender } from "./draft.ts";
import { draftCheck } from "./draft-check.ts";
import { draftPreview } from "./draft-preview.ts";
import { fontAdd, fontList } from "./font.ts";
import { imageGenerate } from "./image.ts";
import { imageCrop } from "./image-crop.ts";
import { imageExport } from "./image-export.ts";
import { imageImport } from "./image-import.ts";
import { layoutCheck, layoutList } from "./layout.ts";
import { postArchive } from "./lifecycle.ts";
import { modelsList } from "./models.ts";
import { noteExport } from "./note.ts";
import { outboxSync } from "./outbox.ts";
import { postCreate } from "./post.ts";
import { postFork } from "./post-fork.ts";
import { postHistory } from "./post-history.ts";
import { postFinalize, postPublish } from "./post-publish.ts";
import { postReport } from "./post-report.ts";
import { postReview } from "./post-review.ts";
import { postList, postShow } from "./post-show.ts";
import { postStats } from "./post-stats.ts";
import { reviewWait } from "./review.ts";
import { makeSchemaShow } from "./schema.ts";
import { scriptApprove, scriptSet } from "./script.ts";
import { sourceImport } from "./source.ts";
import { sourceDownload, sourceTranscribe } from "./source-download.ts";
import { voiceAdd, voicePreview, voiceSearch } from "./voice.ts";
import { worldAdd, worldCheck, worldList, worldShow } from "./world.ts";
import { worldFrom, worldImport } from "./world-make.ts";
import { worldOffer, worldPick } from "./world-offer.ts";
import { worldSample } from "./world-sample.ts";

/** An operation the app can run: whatever it needs is among the ports the app provides. */
export type AppOperation = Operation<Params, unknown, Ports>;

const all: Array<AppOperation> = [
	configShow,
	configCheck,
	modelsList,
	brandList,
	fontList,
	fontAdd,
	layoutList,
	layoutCheck,
	postCreate,
	postFork,
	postList,
	postShow,
	postHistory,
	scriptSet,
	scriptApprove,
	voiceSearch,
	voicePreview,
	voiceAdd,
	sourceImport,
	sourceDownload,
	sourceTranscribe,
	audioVoice,
	audioMusic,
	audioTranscribe,
	characterList,
	characterAdd,
	worldAdd,
	worldList,
	worldShow,
	worldCheck,
	worldFrom,
	worldImport,
	worldSample,
	worldOffer,
	worldPick,
	beatPlan,
	beatSet,
	imageGenerate,
	imageExport,
	imageImport,
	imageCrop,
	attemptPick,
	attemptReject,
	attemptReport,
	clipImport,
	clipAnimate,
	clipRemove,
	captionFix,
	captionBreak,
	draftPreview,
	draftCheck,
	draftRender,
	postReview,
	capcutExport,
	copySet,
	coverRender,
	carouselSet,
	slideSet,
	carouselCheck,
	carouselRender,
	carouselReview,
	carouselRemove,
	reviewWait,
	postFinalize,
	postPublish,
	postStats,
	noteExport,
	outboxSync,
	postReport,
	postArchive,
	budgetShow,
];
// `schema show` describes every operation, itself included.
all.push(makeSchemaShow(() => all));

/**
 * Each runs on its post's full slug, then with that post's brand profile, when it records one. In
 * that order, since the brand is read from the post named.
 */
export const operations: ReadonlyArray<AppOperation> = all.map((op) =>
	withPostNames(withPostBrand(op)),
);
