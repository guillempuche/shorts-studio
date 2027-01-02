// Image files built byte by byte for tests: PNGs a decoder can read (with text chunks like the
// ones Midjourney writes), and JPEG and WebP headers with the segments and chunks metadata lives
// in. Small, so tests can cut them at every offset.

import { crc32, deflateSync } from "node:zlib";

const ascii = (text: string): Uint8Array => Uint8Array.from(text, (c) => c.charCodeAt(0));
const latin1 = (text: string): Uint8Array => Uint8Array.from(text, (c) => c.charCodeAt(0) & 0xff);
const utf8 = (text: string): Uint8Array => new TextEncoder().encode(text);

const concat = (...parts: ReadonlyArray<Uint8Array>): Uint8Array => {
	const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
	let at = 0;
	for (const part of parts) {
		out.set(part, at);
		at += part.length;
	}
	return out;
};

const u32BE = (n: number): Uint8Array =>
	Uint8Array.of(n >>> 24, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff);
const u32LE = (n: number): Uint8Array =>
	Uint8Array.of(n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, n >>> 24);
const u16BE = (n: number): Uint8Array => Uint8Array.of(n >>> 8, n & 0xff);

/** One PNG chunk, with its length and checksum. */
export const pngChunk = (type: string, data: Uint8Array): Uint8Array => {
	const body = concat(ascii(type), data);
	return concat(u32BE(data.length), body, u32BE(crc32(body)));
};

/** A `tEXt` chunk, as Midjourney writes its `Description`, `Author` and `Creation Time`. */
export const pngText = (keyword: string, text: string): Uint8Array =>
	pngChunk("tEXt", concat(latin1(keyword), Uint8Array.of(0), latin1(text)));

/** An uncompressed `iTXt` chunk, the kind XMP goes in. */
export const pngInternationalText = (keyword: string, text: string): Uint8Array =>
	pngChunk("iTXt", concat(latin1(keyword), Uint8Array.of(0, 0, 0, 0, 0), utf8(text)));

export interface PngOptions {
	readonly width?: number;
	readonly height?: number;
	/** Chunks before the image data. */
	readonly before?: ReadonlyArray<Uint8Array>;
	/** Chunks after it, where a PNG may keep text too. */
	readonly after?: ReadonlyArray<Uint8Array>;
	/** Pixels decoders can read: off for a header-only PNG when size matters more than pixels. */
	readonly pixels?: boolean;
}

/** A grey RGB PNG `width`×`height`, with the chunks given. */
export const pngFile = ({
	width = 90,
	height = 160,
	before = [],
	after = [],
	pixels = true,
}: PngOptions = {}): Uint8Array => {
	const header = concat(u32BE(width), u32BE(height), Uint8Array.of(8, 2, 0, 0, 0));
	// Each row: filter 0, then RGB.
	const rows = pixels
		? deflateSync(new Uint8Array(height * (1 + width * 3)).fill(0x80))
		: new Uint8Array();
	return concat(
		Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a),
		pngChunk("IHDR", header),
		...before,
		...(pixels ? [pngChunk("IDAT", rows)] : []),
		...after,
		pngChunk("IEND", new Uint8Array()),
	);
};

/** The `Description` Midjourney writes: the prompt, its parameters, then its job id. */
export const midjourneyDescription = (line: string, jobId: string): string =>
	`${line} --ar 9:16 --v 9 Job ID: ${jobId}`;

/** A PNG shaped like a Midjourney download, with its text chunks. */
export const midjourneyPng = (
	line: string,
	jobId: string,
	{ width = 816, height = 1456, author = "someone", index = 0, made = "2026-12-14T09:00:00Z" } = {},
): Uint8Array =>
	pngFile({
		width,
		height,
		pixels: false,
		before: [
			pngText("Description", midjourneyDescription(line, jobId)),
			pngText("Author", author),
			pngText("Creation Time", made),
			// Stands for the pixels, which differ between images: kept when metadata is stripped.
			pngChunk("faKe", latin1(`${jobId}/${index}`)),
		],
	});

/**
 * A download with the shape of one V9 download of another user's image, seen on 2026-12-28: its
 * date, its XMP in a `tEXt` chunk, parameters before `--v`, and a name that keeps the prompt's full
 * stop and is cut in the middle of a word. Every value is invented.
 */
export const DOWNLOAD_AS_SEEN = {
	prompt:
		"A paper lantern drifting over a frozen canal. A fox watches from the bridge, soft morning light on the snow",
	jobId: "5f6a7b8c-9d0e-4f1a-8b2c-3d4e5f6a7b8c",
	name: "lantern_walker_A_paper_lantern_drifting_over_a_frozen_canal._A_fox_watches_from_the_bri_5f6a7b8c-9d0e-4f1a-8b2c-3d4e5f6a7b8c_2",
	made: "Thu, 17 Dec 2026 07:12:45 GMT",
};

/** That download's bytes; `described` off leaves only the XMP to say its job. */
export const downloadAsSeen = ({ described = true } = {}): Uint8Array => {
	const { prompt, jobId, made } = DOWNLOAD_AS_SEEN;
	const description = `${prompt} --ar 9:16 --raw --stylize 250 --v 9 Job ID: ${jobId}`;
	return pngFile({
		width: 816,
		height: 1456,
		pixels: false,
		before: [
			...(described ? [pngText("Description", description)] : []),
			pngText("Author", "lantern_walker"),
			pngText("Creation Time", made),
			pngText(
				"XML:com.adobe.xmp",
				`<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmlns:iptcExt="http://iptc.org/std/Iptc4xmpExt/2008-02-29/" iptcExt:DigImageGUID="${jobId}" iptcExt:DigitalSourceType="http://cv.iptc.org/newscodes/digitalsourcetype/trainedAlgorithmicMedia"/></rdf:RDF></x:xmpmeta>`,
			),
		],
	});
};

/** One JPEG marker segment with its length. */
export const jpegSegment = (marker: number, data: Uint8Array): Uint8Array =>
	concat(Uint8Array.of(0xff, marker), u16BE(data.length + 2), data);

/** An EXIF APP1 holding an Orientation and the camera's make, little-endian as phones write it. */
export const exifSegment = (orientation: number): Uint8Array => {
	const tiff = concat(
		ascii("II"),
		Uint8Array.of(0x2a, 0),
		u32LE(8),
		// Two entries: Orientation, then Make, short enough to sit in the entry itself.
		Uint8Array.of(2, 0),
		Uint8Array.of(0x12, 0x01, 3, 0, 1, 0, 0, 0, orientation, 0, 0, 0),
		Uint8Array.of(0x0f, 0x01, 2, 0, 4, 0, 0, 0, ...ascii("Cam"), 0),
		u32LE(0),
	);
	return jpegSegment(0xe1, concat(ascii("Exif"), Uint8Array.of(0, 0), tiff));
};

/** An XMP APP1 with a description and a GUID. */
export const xmpSegment = (xmp: string): Uint8Array =>
	jpegSegment(0xe1, concat(ascii("http://ns.adobe.com/xap/1.0/"), Uint8Array.of(0), utf8(xmp)));

/** XMP as Midjourney writes it, with its description and the job's GUID. */
export const xmpOf = (description: string, guid: string): string =>
	`<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:iptcExt="http://iptc.org/std/Iptc4xmpExt/2008-02-29/" iptcExt:DigImageGUID="${guid}"><dc:description><rdf:Alt><rdf:li xml:lang="x-default">${description}</rdf:li></rdf:Alt></dc:description></rdf:Description></rdf:RDF></x:xmpmeta>`;

/**
 * A JPEG's headers: APP0, the `segments` given, an ICC APP2, a baseline frame `width`×`height`, a
 * scan header and a few bytes standing for the image data.
 */
export const jpegFile = ({
	width = 90,
	height = 160,
	segments = [] as ReadonlyArray<Uint8Array>,
} = {}): Uint8Array =>
	concat(
		Uint8Array.of(0xff, 0xd8),
		jpegSegment(0xe0, concat(ascii("JFIF"), Uint8Array.of(0, 1, 1, 0, 0, 1, 0, 1, 0, 0))),
		...segments,
		jpegSegment(0xe2, concat(ascii("ICC_PROFILE"), Uint8Array.of(0, 1, 1, 9, 9))),
		jpegSegment(
			0xc0,
			concat(Uint8Array.of(8), u16BE(height), u16BE(width), Uint8Array.of(1, 1, 0x11, 0)),
		),
		jpegSegment(0xda, Uint8Array.of(1, 1, 0, 0, 0x3f, 0)),
		Uint8Array.of(0x12, 0x34, 0x56, 0xff, 0xd9),
	);

/** One WebP chunk, padded to an even length. */
export const webpChunk = (type: string, data: Uint8Array): Uint8Array =>
	concat(
		ascii(type),
		u32LE(data.length),
		data,
		data.length % 2 === 1 ? Uint8Array.of(0) : new Uint8Array(),
	);

/** A WebP: an extended header `width`×`height` with the flags given, then the chunks given. */
export const webpFile = ({
	width = 90,
	height = 160,
	flags = 0,
	chunks = [] as ReadonlyArray<Uint8Array>,
} = {}): Uint8Array => {
	const canvas = (n: number) =>
		Uint8Array.of((n - 1) & 0xff, ((n - 1) >>> 8) & 0xff, ((n - 1) >>> 16) & 0xff);
	const body = concat(
		webpChunk("VP8X", concat(Uint8Array.of(flags, 0, 0, 0), canvas(width), canvas(height))),
		...chunks,
	);
	return concat(ascii("RIFF"), u32LE(4 + body.length), ascii("WEBP"), body);
};

/** A lossless WebP's own image chunk, `width`×`height`, as its header reads. */
export const vp8lChunk = (width: number, height: number): Uint8Array => {
	const bits = (width - 1) | ((height - 1) << 14);
	return webpChunk("VP8L", concat(Uint8Array.of(0x2f), u32LE(bits >>> 0), Uint8Array.of(0, 0, 0)));
};

/**
 * The header of a real HEIC, made by macOS's sips from an 800×600 test picture whose EXIF turned it
 * a quarter: it's shown at 600×800. The pixels after it are left out.
 */
export const HEIC_HEADER: Uint8Array = Uint8Array.from(
	Buffer.from(
		"AAAAJGZ0eXBoZWljAAAAAG1pZjFNaVBybWlhZk1pSEJoZWljAAABw21ldGEAAAAAAAAAIWhkbHIAAAAAAAAAAHBpY3QAAAAAAAAAAAAAAAAAAAAAJGRpbmYAAAAcZHJlZgAAAAAAAAABAAAADHVybCAAAAABAAAADnBpdG0AAAAAAAEAAAA4aWluZgAAAAAAAgAAABVpbmZlAgAAAAABAABodmMxAAAAABVpbmZlAgAAAQACAABFeGlmAAAAABppcmVmAAAAAAAAAA5jZHNjAAIAAQABAAAA5mlwcnAAAADFaXBjbwAAABNjb2xybmNseAACAAIABoAAAAAMY2xsaQDLAEAAAAAUaXNwZQAAAAAAAAMgAAACWAAAAAlpcm90AwAAABBwaXhpAAAAAAMICAgAAABxaHZjQwEDcAAAALAAAAAAAFrwAPz9+PgAAAsDoAABABdAAQwB//8DcAAAAwCwAAADAAADAFpwJKEAAQAjQgEBA3AAAAMAsAAAAwAAAwBaoAZCAJh8uIe5FlU3AgIGAICiAAEACUQBwGFyyEBTJAAAABlpcG1hAAAAAAAAAAEAAQaBAgMFhoQAAAAsaWxvYwAAAABEAAACAAEAAAABAAACGwAAZJcAAgAAAAEAAAH3AAAAJA==",
		"base64",
	),
);
