import { draftTextWith } from "@shorts-studio/usecases/test/fonts";
import type { ContainerNode } from "@takumi-rs/core";
import { describe, expect, it } from "vitest";
import { AS_SET } from "./long-words.ts";
import { ARIAL_EM_PER_ASS_SIZE, captionBand, captionLayer, wordsIn } from "./takumi-layout.ts";
import { orderedLines } from "./text-order.ts";

const design = draftTextWith({ groups: [], hook: undefined, style: { highlight: true } });
const fonts = { families: [], emPerAssSize: ARIAL_EM_PER_ASS_SIZE };

describe("captionLayer", () => {
	it("should keep each word's colour when its line is put in order", () => {
		// GIVEN an Arabic caption with an English name, its first two words spoken
		const words = ["أحب", "New", "York"];
		const caption = { index: 0, text: words.join(" "), words, spoken: 2, age: 4 };

		// WHEN it's laid out from its ordered line
		const band = captionBand(design.layout, design.style);
		const layer = captionLayer({ caption, hook: undefined }, design, band, fonts, {
			caption: { longWords: AS_SET, lines: orderedLines(words, [3]) },
		});

		// THEN from left to right, "York" alone still waits to be spoken
		const block = layer.children?.[0] as ContainerNode;
		const letters = block.children?.at(-1) as ContainerNode;
		const line = letters.children?.[0] as ContainerNode;
		const drawn = (line.children ?? []).flatMap((node) =>
			node.type === "text" ? [[node.text.replaceAll("\u200F", ""), node.style?.color]] : [],
		);
		const [accent, plain] = [drawn[0]?.[1], drawn[1]?.[1]];
		expect(accent).not.toBe(plain);
		expect(drawn).toEqual([
			["New", accent],
			["York", plain],
			["أحب", accent],
		]);
	});
});

describe("wordsIn", () => {
	it("should split a text at its spaces, and keep one without any whole", () => {
		// GIVEN a text with spaces around and between its words, and Japanese
		// WHEN each is split
		// THEN the first gives its words, the second itself
		expect(wordsIn(" Bon  dia ")).toEqual(["Bon", "dia"]);
		expect(wordsIn("朝の散歩")).toEqual(["朝の散歩"]);
	});
});
