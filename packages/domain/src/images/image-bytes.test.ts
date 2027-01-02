import { Result } from "effect";
import { describe, expect, it } from "vitest";
import {
	exifSegment,
	HEIC_HEADER,
	jpegFile,
	midjourneyPng,
	pngChunk,
	pngFile,
	pngInternationalText,
	pngText,
	vp8lChunk,
	webpChunk,
	webpFile,
	xmpOf,
	xmpSegment,
} from "../test/image-files.ts";
import {
	heicSizeOf,
	imageFactsOf,
	sourceOf,
	stripMetadata,
	XMP_DESCRIPTION,
	XMP_GUID,
} from "./image-bytes.ts";

const JOB = "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";

const factsOf = (bytes: Uint8Array) => imageFactsOf(sourceOf(bytes));

/** The facts of a file the test expects to read. */
const readable = (bytes: Uint8Array) => {
	const facts = factsOf(bytes);
	if (Result.isFailure(facts)) throw new Error(`unreadable: ${facts.failure}`);
	return facts.success;
};

const asText = (bytes: Uint8Array): string => new TextDecoder("latin1").decode(bytes);

describe("imageFactsOf", () => {
	it("should read a Midjourney PNG's size and the text it was written with", () => {
		// GIVEN a PNG shaped like a Midjourney download
		const png = midjourneyPng("a lighthouse at dusk", JOB);

		// WHEN its facts are read
		const facts = readable(png);

		// THEN its size and text chunks come out
		expect(facts).toMatchObject({ format: "png", width: 816, height: 1456, animated: false });
		expect(facts.text.get("Description")).toBe(
			`a lighthouse at dusk --ar 9:16 --v 9 Job ID: ${JOB}`,
		);
		expect(facts.text.get("Author")).toBe("someone");
	});

	it("should find text written after the image data", () => {
		// GIVEN a PNG whose text chunk comes after IDAT, as the format allows
		const png = pngFile({ after: [pngText("Description", "late text")] });

		// WHEN its facts are read
		const facts = readable(png);

		// THEN the late text is found
		expect(facts.text.get("Description")).toBe("late text");
	});

	it("should read XMP's description and GUID from a PNG", () => {
		// GIVEN a PNG with XMP in an iTXt chunk
		const png = pngFile({
			before: [pngInternationalText("XML:com.adobe.xmp", xmpOf("a red door &amp; a cat", JOB))],
		});

		// WHEN its facts are read
		const facts = readable(png);

		// THEN the description is unescaped and the GUID is the job's
		expect(facts.text.get(XMP_DESCRIPTION)).toBe("a red door & a cat");
		expect(facts.text.get(XMP_GUID)).toBe(JOB);
	});

	it("should tell an animated PNG", () => {
		// GIVEN a PNG with an animation control chunk
		const png = pngFile({ before: [pngChunk("acTL", new Uint8Array(8))] });

		// WHEN its facts are read
		// THEN it reads as animated
		expect(readable(png).animated).toBe(true);
	});

	it("should read a JPEG's size and its XMP", () => {
		// GIVEN a JPEG with EXIF and XMP before its frame
		const jpeg = jpegFile({
			width: 1080,
			height: 1920,
			segments: [exifSegment(6), xmpSegment(xmpOf("a quiet street", JOB))],
		});

		// WHEN its facts are read
		const facts = readable(jpeg);

		// THEN its description comes out, and its size as it's shown: the camera turned it a quarter
		expect(facts).toMatchObject({ format: "jpeg", width: 1920, height: 1080 });
		expect(facts.text.get(XMP_DESCRIPTION)).toBe("a quiet street");
	});

	it("should read an extended WebP's size, and tell an animated one", () => {
		// GIVEN a still WebP and one that says it is animated
		const still = webpFile({ width: 816, height: 1456, chunks: [vp8lChunk(816, 1456)] });
		const moving = webpFile({ flags: 0x02, chunks: [webpChunk("ANIM", new Uint8Array(6))] });

		// WHEN their facts are read
		// THEN the still one has its canvas size, and the other reads as animated
		expect(readable(still)).toMatchObject({
			format: "webp",
			width: 816,
			height: 1456,
			animated: false,
		});
		expect(readable(moving).animated).toBe(true);
	});

	it("should read a simple lossless WebP's size from its own header", () => {
		// GIVEN a WebP with only a VP8L chunk
		const body = vp8lChunk(720, 1280);
		const head = Uint8Array.from([..."RIFF"].map((c) => c.charCodeAt(0)));
		const size = new Uint8Array(4);
		new DataView(size.buffer).setUint32(0, 4 + body.length, true);
		const webp = Uint8Array.from([
			...head,
			...size,
			...[..."WEBP"].map((c) => c.charCodeAt(0)),
			...body,
		]);

		// WHEN its facts are read
		// THEN its size comes out
		expect(readable(webp)).toMatchObject({ width: 720, height: 1280 });
	});

	it("should tell a WebP cut inside its last chunk, but not one without its padding byte", () => {
		// GIVEN a WebP whose image data has an odd length, so a padding byte ends it
		const webp = webpFile({ chunks: [webpChunk("VP8L", new Uint8Array(9))] });

		// WHEN it loses the padding byte, and then its last byte of image data too
		const unpadded = factsOf(webp.subarray(0, webp.length - 1));
		const cut = factsOf(webp.subarray(0, webp.length - 2));

		// THEN the first still reads, as decoders accept it, and the other is cut off
		expect(Result.isSuccess(unpadded)).toBe(true);
		expect(Result.isFailure(cut) && cut.failure).toBe("cut-off");
	});

	it.each([
		[
			"HEIC",
			"heic",
			Uint8Array.from([0, 0, 0, 24, ...[..."ftypheic"].map((c) => c.charCodeAt(0))]),
		],
		[
			"an mp4 video",
			"video",
			Uint8Array.from([0, 0, 0, 24, ...[..."ftypisom"].map((c) => c.charCodeAt(0))]),
		],
		["a GIF", "gif", Uint8Array.from([..."GIF89a"].map((c) => c.charCodeAt(0)))],
		["text", "unknown", new TextEncoder().encode("just some notes")],
	])("should say why %s can't show on a beat", (_, reason, bytes) => {
		// GIVEN a file that isn't a still JPEG, PNG or WebP
		// WHEN its facts are read
		const facts = factsOf(bytes);

		// THEN it fails with its reason
		expect(Result.isFailure(facts) && facts.failure).toBe(reason);
	});

	it("should never throw on a file cut off anywhere", () => {
		// GIVEN one file of each format
		const files = [
			midjourneyPng("a lighthouse", JOB),
			jpegFile({ segments: [exifSegment(6), xmpSegment(xmpOf("x", JOB))] }),
			webpFile({ chunks: [vp8lChunk(9, 16), webpChunk("EXIF", new Uint8Array(5))] }),
		];

		for (const file of files) {
			for (let length = 0; length < file.length; length++) {
				// WHEN it is cut at every length and read, and stripped
				const cut = file.subarray(0, length);
				// THEN it reads or fails with a reason, and never throws
				expect(() => {
					factsOf(cut);
					stripMetadata(cut);
				}).not.toThrow();
			}
		}
	});
});

describe("stripMetadata", () => {
	it("should drop a PNG's text chunks and keep its pixels and colour", () => {
		// GIVEN a Midjourney-like PNG with real pixels and an sRGB chunk
		const png = pngFile({
			before: [
				pngChunk("sRGB", Uint8Array.of(0)),
				pngText("Description", "a secret prompt"),
				pngText("Author", "someone"),
			],
			after: [pngChunk("tIME", new Uint8Array(7))],
		});

		// WHEN it is stripped
		const stripped = stripMetadata(png);

		// THEN no text or time is left, the colour chunk and size stay, and it still reads
		expect(stripped?.removed).toBe(true);
		const text = asText(stripped?.bytes ?? new Uint8Array());
		expect(text).not.toContain("a secret prompt");
		expect(text).not.toContain("someone");
		expect(text).not.toContain("tIME");
		expect(text).toContain("sRGB");
		expect(readable(stripped?.bytes ?? new Uint8Array())).toMatchObject({ width: 90, height: 160 });
	});

	it("should leave a file with nothing to strip as it is", () => {
		// GIVEN a PNG with no metadata
		const png = pngFile();

		// WHEN it is stripped
		const stripped = stripMetadata(png);

		// THEN the bytes are the same ones
		expect(stripped).toEqual({ bytes: png, removed: false });
	});

	it("should drop a phone JPEG's EXIF and XMP but keep its rotation and colour profile", () => {
		// GIVEN a JPEG turned 90° by EXIF, with GPS and XMP
		const jpeg = jpegFile({
			segments: [exifSegment(6), xmpSegment(xmpOf("where it was taken", JOB))],
		});

		// WHEN it is stripped
		const stripped = stripMetadata(jpeg)?.bytes ?? new Uint8Array();

		// THEN the GPS pointer and XMP are gone, an Orientation of 6 stays, and so does ICC
		const text = asText(stripped);
		expect(text).not.toContain("where it was taken");
		expect(text).not.toContain("II*");
		expect(text).toContain("Exif");
		expect(text).toContain("ICC_PROFILE");
		const orientation = text.indexOf("MM\u0000*") + 8 + 2;
		expect([...stripped.subarray(orientation, orientation + 2)]).toEqual([0x01, 0x12]);
		expect(stripped[orientation + 9]).toBe(6);
		// AND the frame still reads after the APP0
		expect(readable(stripped)).toMatchObject({ width: 160, height: 90 });
		expect([...stripped.subarray(2, 4)]).toEqual([0xff, 0xe0]);
	});

	it("should drop an upright JPEG's EXIF entirely", () => {
		// GIVEN a JPEG whose EXIF says it is upright
		const jpeg = jpegFile({ segments: [exifSegment(1)] });

		// WHEN it is stripped
		const stripped = stripMetadata(jpeg)?.bytes ?? new Uint8Array();

		// THEN no EXIF is left
		expect(asText(stripped)).not.toContain("Exif");
	});

	it("should drop a WebP's EXIF and XMP and say so in its header", () => {
		// GIVEN an extended WebP that holds EXIF and XMP and says so in its flags
		const webp = webpFile({
			flags: 0x08 | 0x04 | 0x20,
			chunks: [
				webpChunk("ICCP", new Uint8Array(3)),
				vp8lChunk(90, 160),
				webpChunk("EXIF", new TextEncoder().encode("camera")),
				webpChunk("XMP ", new TextEncoder().encode(xmpOf("a prompt", JOB))),
			],
		});

		// WHEN it is stripped
		const stripped = stripMetadata(webp)?.bytes ?? new Uint8Array();

		// THEN the chunks are gone, the flags no longer promise them, and the RIFF size is right
		const text = asText(stripped);
		expect(text).not.toContain("camera");
		expect(text).not.toContain("a prompt");
		expect(text).toContain("ICCP");
		expect((stripped[20] as number) & 0x0c).toBe(0);
		expect((stripped[20] as number) & 0x20).toBe(0x20);
		expect(new DataView(stripped.buffer, stripped.byteOffset).getUint32(4, true)).toBe(
			stripped.length - 8,
		);
		expect(readable(stripped)).toMatchObject({ width: 90, height: 160 });
	});
});

describe("heicSizeOf", () => {
	it("should give a photo's size as it's shown, turned as its header says", () => {
		// GIVEN the header of a HEIC stored at 800×600 and turned a quarter
		// WHEN its size is read
		// THEN it's 600×800
		expect(heicSizeOf(sourceOf(HEIC_HEADER))).toEqual({ width: 600, height: 800 });
	});

	it("should give no size for a header cut off anywhere", () => {
		// GIVEN the same header cut off at every length
		for (let length = 0; length < HEIC_HEADER.length; length++) {
			// WHEN its size is read
			// THEN there's none, rather than a wrong one or a crash
			expect(heicSizeOf(sourceOf(HEIC_HEADER.subarray(0, length))), `${length}`).toBeUndefined();
		}
	});
});
