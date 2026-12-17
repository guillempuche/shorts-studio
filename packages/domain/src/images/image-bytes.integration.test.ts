// Stripping on real files: ffmpeg still decodes a PNG, WebP and JPEG after their metadata is
// taken out, to the same size, and a phone photo turned by EXIF still comes out turned.
// pnpm test:integration (needs ffmpeg).

import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Result } from "effect";
import { afterAll, describe, expect, it } from "vitest";
import { exifSegment, pngText, webpChunk, xmpOf, xmpSegment } from "../test/image-files.ts";
import { imageFactsOf, sourceOf, stripMetadata } from "./image-bytes.ts";

const dir = realpathSync(mkdtempSync(join(tmpdir(), "image-bytes-")));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const ffmpeg = (args: ReadonlyArray<string>) =>
	execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...args], { cwd: dir });

/** A 90×160 test picture in `name`'s format, made by ffmpeg. */
const made = (name: string): Uint8Array => {
	ffmpeg(["-f", "lavfi", "-i", "testsrc2=size=90x160", "-frames:v", "1", name]);
	return new Uint8Array(readFileSync(join(dir, name)));
};

/** The size ffmpeg decodes `bytes` to, with its rotation applied. */
const decodedSize = (name: string, bytes: Uint8Array): string => {
	writeFileSync(join(dir, name), bytes);
	ffmpeg(["-i", name, "-frames:v", "1", `${name}.decoded.png`]);
	const facts = imageFactsOf(
		sourceOf(new Uint8Array(readFileSync(join(dir, `${name}.decoded.png`)))),
	);
	if (Result.isFailure(facts)) throw new Error(facts.failure);
	return `${facts.success.width}x${facts.success.height}`;
};

const splice = (bytes: Uint8Array, at: number, part: Uint8Array): Uint8Array =>
	Uint8Array.from([...bytes.subarray(0, at), ...part, ...bytes.subarray(at)]);

const strip = (bytes: Uint8Array): Uint8Array => {
	const stripped = stripMetadata(bytes);
	expect(stripped?.removed).toBe(true);
	return stripped?.bytes ?? new Uint8Array();
};

describe("stripMetadata on real files", () => {
	it("should leave a PNG ffmpeg decodes the same", () => {
		// GIVEN ffmpeg's PNG with Midjourney's text chunks after its header
		const png = splice(made("a.png"), 33, pngText("Description", "a secret prompt"));

		// WHEN it is stripped
		// THEN ffmpeg decodes it at the same size
		expect(decodedSize("a-stripped.png", strip(png))).toBe("90x160");
	});

	it("should leave a WebP ffmpeg decodes the same", () => {
		// GIVEN ffmpeg's WebP, made extended with EXIF and XMP chunks after its image
		const simple = made("b.webp");
		const image = simple.subarray(12);
		const canvas = Uint8Array.of(89, 0, 0, 159, 0, 0);
		const body = Uint8Array.from([
			...webpChunk("VP8X", Uint8Array.of(0x0c, 0, 0, 0, ...canvas)),
			...image,
			...webpChunk("EXIF", new TextEncoder().encode("camera data")),
			...webpChunk("XMP ", new TextEncoder().encode(xmpOf("a prompt", "x"))),
		]);
		const header = Uint8Array.from([...simple.subarray(0, 12)]);
		new DataView(header.buffer).setUint32(4, 4 + body.length, true);
		const webp = Uint8Array.from([...header, ...body]);
		expect(decodedSize("b-with.webp", webp)).toBe("90x160");

		// WHEN it is stripped
		// THEN ffmpeg still decodes it at the same size
		expect(decodedSize("b-stripped.webp", strip(webp))).toBe("90x160");
	});

	it("should keep a JPEG's rotation when its EXIF goes", () => {
		// GIVEN ffmpeg's JPEG with a phone's EXIF saying it is turned 90°, and XMP
		const plain = made("c.jpg");
		// After SOI and JFIF's APP0, where a phone's EXIF sits.
		const app0End = 4 + ((plain[4] as number) << 8) + (plain[5] as number);
		const jpeg = splice(
			plain,
			app0End,
			Uint8Array.from([...exifSegment(6), ...xmpSegment(xmpOf("a place", "x"))]),
		);
		// ffmpeg turns a JPEG by its EXIF Orientation, so the 90×160 picture comes out 160×90.
		expect(decodedSize("c-with.jpg", jpeg)).toBe("160x90");

		// WHEN it is stripped
		// THEN ffmpeg still turns it: the Orientation kept on its own is read
		expect(decodedSize("c-stripped.jpg", strip(jpeg))).toBe("160x90");
	});
});
