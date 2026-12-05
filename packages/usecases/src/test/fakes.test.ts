import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { musicMakerContract, voiceMakerContract } from "./audio-maker.contract.ts";
import { fakeMusicMaker, fakeVoiceMaker } from "./audio-makers.ts";
import { clipMakerContract } from "./clip-maker.contract.ts";
import { fakeClipMaker } from "./clip-maker.ts";
import { fakeImageMaker, fakeTranscriber } from "./fakes.ts";
import { fontDownloaderContract } from "./font-downloader.contract.ts";
import { fakeFontDownloader, fontBytes } from "./fonts.ts";
import { historyContract } from "./history.contract.ts";
import { fakeHistory } from "./history.ts";
import { imageMakerContract } from "./image-maker.contract.ts";
import { notesFolderContract } from "./notes-folder.contract.ts";
import { fakeNotesFolder } from "./notes-folder.ts";
import { transcriberContract } from "./transcriber.contract.ts";

// Use-case tests rely on these fakes, so the fakes pass the same contracts as real providers.

// The fakes' "dropped" is the contracts' "unknown": no answer, so no proof nothing was billed.

imageMakerContract("the in-memory fake", {
	make: async ({ answer }) => {
		const maker = fakeImageMaker();
		maker.answer = answer === "unknown" ? "dropped" : answer;
		return maker;
	},
});

clipMakerContract("the in-memory fake", {
	make: async ({ answer }) => {
		const maker = fakeClipMaker();
		maker.answer = answer === "unknown" ? "dropped" : answer;
		return maker;
	},
});

transcriberContract("the in-memory fake", {
	make: async ({ answer }) =>
		fakeTranscriber(undefined, { answer: answer === "unknown" ? "dropped" : answer }),
});

historyContract("the in-memory fake", {
	make: async () => ({
		history: fakeHistory(),
		postDir: mkdtempSync(join(tmpdir(), "shorts-history-fake-")),
	}),
});

fontDownloaderContract("the in-memory fake", {
	family: "Inter",
	make: async ({ answer }) =>
		fakeFontDownloader(
			{
				Inter: [
					{ weight: 400, italic: false, bytes: fontBytes("Inter-Regular.ttf") },
					{ weight: 700, italic: false, bytes: fontBytes("Inter-Bold.ttf") },
				],
			},
			{ dropped: answer === "dropped" },
		),
});

voiceMakerContract("the in-memory fake", {
	make: async ({ answer }) => {
		const maker = fakeVoiceMaker();
		maker.answer = answer === "unknown" ? "dropped" : answer;
		return maker;
	},
});

musicMakerContract("the in-memory fake", {
	make: async ({ answer }) => {
		const maker = fakeMusicMaker();
		maker.answer = answer === "unknown" ? "dropped" : answer;
		return maker;
	},
});

notesFolderContract("the in-memory fake", {
	make: async () => {
		const notes = fakeNotesFolder();
		notes.addFolder("/notes");
		return { notes, dir: "/notes", missingDir: "/missing" };
	},
});
