// A post's transcript, read from its folder.

import { join } from "node:path";
import { Transcript } from "@shorts-studio/domain/post";
import { readJsonFile } from "@shorts-studio/kernel";
import type { Context } from "../context.ts";
import { postDir, TRANSCRIPT_FILE } from "../post-store.ts";

/** The post's transcript, checked against its Schema. A damaged file says how to redo it. */
export const readTranscript = (ctx: Context, slug: string) =>
	readJsonFile(
		join(postDir(ctx, slug), TRANSCRIPT_FILE),
		Transcript,
		`Transcribe it again: audio transcribe --post ${slug} --force`,
	);
