import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { clipMakerContract } from "./clip-maker.contract.ts";
import { fakeClipMaker } from "./clip-maker.ts";
import { fakeImageMaker, fakeTranscriber } from "./fakes.ts";
import { historyContract } from "./history.contract.ts";
import { fakeHistory } from "./history.ts";
import { imageMakerContract } from "./image-maker.contract.ts";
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
