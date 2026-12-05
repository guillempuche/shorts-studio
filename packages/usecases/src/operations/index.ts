// Every operation, in the order `--help` lists them. Adding one here puts it on both the CLI
// and MCP. The parity test checks that they agree.

import type { Operation } from "../operation.ts";
import { attemptPick, attemptReject, attemptReport } from "./attempt.ts";
import { audioTranscribe } from "./audio.ts";
import { beatPlan, beatSet } from "./beat.ts";
import { budgetShow } from "./budget.ts";
import { capcutExport } from "./capcut.ts";
import { clipImport, clipRemove } from "./clip.ts";
import { configCheck, configShow } from "./config.ts";
import { copySet } from "./copy.ts";
import { draftRender } from "./draft.ts";
import { imageGenerate } from "./image.ts";
import { imageImport } from "./image-import.ts";
import { postArchive, postFinalize, postPublish, postReview } from "./lifecycle.ts";
import { modelsList } from "./models.ts";
import { noteExport } from "./note.ts";
import { postCreate, postList, postShow } from "./post.ts";
import { postHistory } from "./post-history.ts";
import { postReport } from "./post-report.ts";
import { makeSchemaShow } from "./schema.ts";
import { scriptApprove, scriptSet } from "./script.ts";
import { sourceImport } from "./source.ts";
import { sourceDownload, sourceTranscribe } from "./source-download.ts";

const all: Array<Operation> = [
	configShow,
	configCheck,
	modelsList,
	postCreate,
	postList,
	postShow,
	postHistory,
	scriptSet,
	scriptApprove,
	sourceImport,
	sourceDownload,
	sourceTranscribe,
	audioTranscribe,
	beatPlan,
	beatSet,
	imageGenerate,
	imageImport,
	attemptPick,
	attemptReject,
	attemptReport,
	clipImport,
	clipRemove,
	draftRender,
	postReview,
	capcutExport,
	copySet,
	postFinalize,
	postPublish,
	noteExport,
	postReport,
	postArchive,
	budgetShow,
];
// `schema show` describes every operation, itself included.
all.push(makeSchemaShow(() => all));

export const operations: ReadonlyArray<Operation> = all;
