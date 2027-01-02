// What an image file holds, read from its headers: its format, size, whether it moves, and the
// text written into it. Reading walks the file's chunks (PNG, WebP) or segments (JPEG) and skips
// the image data by its length, so a folder of large downloads costs a few small reads each, and
// text written after the pixels is still found.
//
// Stripping drops the metadata (prompts, names, GPS, camera data) without touching the pixels:
// colour profiles stay, and so does a JPEG's rotation, which ffmpeg applies when it reads one.

import { Result } from "effect";

/** Bytes read at `offset`, as many as there are up to `length`: fewer at the end of the file. */
export interface ByteSource {
	readonly read: (offset: number, length: number) => Uint8Array;
}

export const sourceOf = (bytes: Uint8Array): ByteSource => ({
	read: (offset, length) => bytes.subarray(offset, offset + length),
});

export type ImageFormat = "png" | "jpeg" | "webp";

/** The extension a file is saved with: what it holds, whatever its name said. */
export const EXTENSION: Readonly<Record<ImageFormat, ".png" | ".jpg" | ".webp">> = {
	png: ".png",
	jpeg: ".jpg",
	webp: ".webp",
};

export interface ImageFacts {
	readonly format: ImageFormat;
	/** As it's shown: a JPEG its camera turned a quarter has its stored sides swapped. */
	readonly width: number;
	readonly height: number;
	/** An animated PNG or WebP: only its first frame would show on a beat. */
	readonly animated: boolean;
	/** Text written into the file, by keyword: PNG text chunks, and XMP's description and GUID. */
	readonly text: ReadonlyMap<string, string>;
}

/** Why a file can't be read as an image a beat can show. */
export type Unreadable = "heic" | "gif" | "video" | "cut-off" | "unknown";

/** The keywords the text map uses for what XMP holds. */
export const XMP_DESCRIPTION = "xmp:description";
export const XMP_GUID = "xmp:guid";
/** XMP's digital source type, an IPTC address: a camera's, or `…/trainedAlgorithmicMedia` for AI. */
export const XMP_SOURCE_TYPE = "xmp:source-type";

const ascii = (bytes: Uint8Array, from = 0, to = bytes.length): string =>
	String.fromCharCode(...bytes.subarray(from, to));

const utf8 = new TextDecoder("utf-8", { fatal: false });
const latin1 = new TextDecoder("latin1");

const uint32BE = (b: Uint8Array, at: number): number =>
	((b[at] as number) * 0x1000000 +
		(((b[at + 1] as number) << 16) | ((b[at + 2] as number) << 8) | (b[at + 3] as number))) >>>
	0;
const uint16BE = (b: Uint8Array, at: number): number =>
	((b[at] as number) << 8) | (b[at + 1] as number);
const uint32LE = (b: Uint8Array, at: number): number =>
	((b[at] as number) | ((b[at + 1] as number) << 8) | ((b[at + 2] as number) << 16)) +
	(b[at + 3] as number) * 0x1000000;
const uint24LE = (b: Uint8Array, at: number): number =>
	(b[at] as number) | ((b[at + 1] as number) << 8) | ((b[at + 2] as number) << 16);

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
/** A JPEG's start-of-image marker, then the first marker's 0xff. */
const JPEG_SIGNATURE = [0xff, 0xd8, 0xff];
const startsWith = (b: Uint8Array, bytes: ReadonlyArray<number>, at = 0): boolean =>
	bytes.every((byte, i) => b[at + i] === byte);

/** A file this long is no image anyone downloaded: stop walking rather than loop on bad lengths. */
const MAX_PARTS = 200_000;

/** The facts of the image `source` holds, or why it isn't one a beat can show. */
export const imageFactsOf = (source: ByteSource): Result.Result<ImageFacts, Unreadable> => {
	const head = source.read(0, 32);
	if (startsWith(head, PNG_SIGNATURE)) return pngFacts(source);
	if (startsWith(head, JPEG_SIGNATURE)) return jpegFacts(source);
	if (ascii(head, 0, 4) === "RIFF" && ascii(head, 8, 12) === "WEBP") return webpFacts(source);
	if (ascii(head, 0, 4) === "GIF8") return Result.fail("gif");
	if (ascii(head, 4, 8) === "ftyp") return Result.fail(isHeic(head) ? "heic" : "video");
	return Result.fail("unknown");
};

/** HEIC and AVIF are stills in a video-like box; anything else with `ftyp` is a video. */
const HEIC_BRANDS = ["heic", "heix", "hevc", "hevx", "mif1", "msf1", "avif"];

/** Whether a file's first 12 bytes, `head`, are an iPhone photo's: HEIC, or its relative AVIF. */
export const isHeic = (head: Uint8Array): boolean =>
	ascii(head, 4, 8) === "ftyp" && HEIC_BRANDS.includes(ascii(head, 8, 12));

// --- PNG -----------------------------------------------------------------------------------

/** Text chunks, and the ones that only stamp a time or a camera: none of them shows. */
const PNG_METADATA = new Set(["tEXt", "iTXt", "zTXt", "eXIf", "tIME"]);

interface Part {
	readonly type: string;
	/** Where the part starts, its header included. */
	readonly at: number;
	/** Its whole length, header and checksum or padding included. */
	readonly length: number;
	readonly dataAt: number;
	readonly dataLength: number;
}

/** Each chunk of a PNG after its signature, until IEND; undefined when one is cut off. */
const pngChunks = (source: ByteSource): ReadonlyArray<Part> | undefined => {
	const parts: Array<Part> = [];
	let at = 8;
	while (parts.length < MAX_PARTS) {
		const header = source.read(at, 8);
		if (header.length < 8) return undefined;
		const dataLength = uint32BE(header, 0);
		const type = ascii(header, 4, 8);
		const part = { type, at, length: 12 + dataLength, dataAt: at + 8, dataLength };
		parts.push(part);
		if (type === "IEND") return parts;
		at += part.length;
	}
	return undefined;
};

/** A PNG text chunk as keyword and text; compressed text is left out, it holds nothing needed. */
const pngText = (type: string, data: Uint8Array): readonly [string, string] | undefined => {
	const nul = data.indexOf(0);
	if (nul <= 0) return undefined;
	const keyword = latin1.decode(data.subarray(0, nul));
	if (type === "tEXt") return [keyword, latin1.decode(data.subarray(nul + 1))];
	if (type !== "iTXt" || data[nul + 1] !== 0) return undefined;
	// iTXt: keyword, compression flag and method, language tag, translated keyword, then the text.
	const language = data.indexOf(0, nul + 3);
	const translated = language < 0 ? -1 : data.indexOf(0, language + 1);
	if (translated < 0) return undefined;
	return [keyword, utf8.decode(data.subarray(translated + 1))];
};

/** Texts larger than this are no prompt or GUID: skipped unread. */
const MAX_TEXT = 1 << 20;

const pngFacts = (source: ByteSource): Result.Result<ImageFacts, Unreadable> => {
	const chunks = pngChunks(source);
	const ihdr = chunks?.[0];
	if (chunks === undefined || ihdr?.type !== "IHDR" || ihdr.dataLength < 8)
		return Result.fail("cut-off");
	const size = source.read(ihdr.dataAt, 8);
	if (size.length < 8) return Result.fail("cut-off");
	const text = new Map<string, string>();
	for (const chunk of chunks) {
		if ((chunk.type !== "tEXt" && chunk.type !== "iTXt") || chunk.dataLength > MAX_TEXT) continue;
		const found = pngText(chunk.type, source.read(chunk.dataAt, chunk.dataLength));
		if (found === undefined) continue;
		const [keyword, value] = found;
		if (keyword === "XML:com.adobe.xmp") addXmp(text, value);
		else text.set(keyword, value);
	}
	return Result.succeed({
		format: "png",
		width: uint32BE(size, 0),
		height: uint32BE(size, 4),
		animated: chunks.some((chunk) => chunk.type === "acTL"),
		text,
	});
};

// --- XMP -----------------------------------------------------------------------------------

const ENTITIES: Readonly<Record<string, string>> = {
	"&amp;": "&",
	"&lt;": "<",
	"&gt;": ">",
	"&quot;": '"',
	"&apos;": "'",
};
const unescapeXml = (text: string): string =>
	text.replace(/&(?:amp|lt|gt|quot|apos);/gu, (entity) => ENTITIES[entity] ?? entity);

/** What XMP may say that matching needs: the description, the image's GUID and how it was made. */
const addXmp = (text: Map<string, string>, xmp: string): void => {
	const description = /<dc:description>[\s\S]*?<rdf:li[^>]*>([\s\S]*?)<\/rdf:li>/u.exec(xmp)?.[1];
	if (description !== undefined) text.set(XMP_DESCRIPTION, unescapeXml(description).trim());
	// IPTC spells it `DigImageGUID`; the longer spelling is read too.
	const guid =
		/Dig(?:ital)?ImageGUID="([^"]+)"/u.exec(xmp)?.[1] ??
		/<[\w-]+:Dig(?:ital)?ImageGUID>([^<]+)</u.exec(xmp)?.[1];
	if (guid !== undefined) text.set(XMP_GUID, unescapeXml(guid).trim());
	const sourceType =
		/DigitalSourceType="([^"]+)"/u.exec(xmp)?.[1] ??
		/<[\w-]+:DigitalSourceType>([^<]+)</u.exec(xmp)?.[1];
	if (sourceType !== undefined) text.set(XMP_SOURCE_TYPE, unescapeXml(sourceType).trim());
};

// --- JPEG ----------------------------------------------------------------------------------

const EXIF_HEADER = [0x45, 0x78, 0x69, 0x66, 0x00, 0x00];
const XMP_HEADER = "http://ns.adobe.com/xap/1.0/\u0000";

/** Each marker segment of a JPEG up to the start of its image data; undefined when cut off. */
const jpegSegments = (
	source: ByteSource,
): ReadonlyArray<Part & { readonly marker: number }> | undefined => {
	const parts: Array<Part & { marker: number }> = [];
	let at = 2;
	while (parts.length < MAX_PARTS) {
		const header = source.read(at, 4);
		if (header.length < 2 || header[0] !== 0xff) return undefined;
		const marker = header[1] as number;
		// Fill bytes before a marker.
		if (marker === 0xff) {
			at += 1;
			continue;
		}
		// Markers with no length: restarts, and the image's start and end.
		if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
			at += 2;
			continue;
		}
		if (header.length < 4) return undefined;
		const length = uint16BE(header, 2);
		if (length < 2) return undefined;
		parts.push({
			type: "",
			marker,
			at,
			length: 2 + length,
			dataAt: at + 4,
			dataLength: length - 2,
		});
		// After SOS comes the image data, and nothing a beat needs.
		if (marker === 0xda || marker === 0xd9) return parts;
		at += 2 + length;
	}
	return undefined;
};

const isFrameMarker = (marker: number): boolean =>
	marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;

const jpegFacts = (source: ByteSource): Result.Result<ImageFacts, Unreadable> => {
	const segments = jpegSegments(source);
	const frame = segments?.find((segment) => isFrameMarker(segment.marker));
	if (segments === undefined || frame === undefined) return Result.fail("cut-off");
	const size = source.read(frame.dataAt, 5);
	if (size.length < 5) return Result.fail("cut-off");
	const text = new Map<string, string>();
	let orientation: number | undefined;
	// APP1 segments hold EXIF, with the camera's turn, or XMP, with the text matching needs.
	for (const segment of segments) {
		if (segment.marker !== 0xe1 || segment.dataLength > MAX_TEXT) continue;
		const data = source.read(segment.dataAt, segment.dataLength);
		orientation ??= exifOrientation(data);
		if (latin1.decode(data.subarray(0, XMP_HEADER.length)) === XMP_HEADER) {
			addXmp(text, utf8.decode(data.subarray(XMP_HEADER.length)));
		}
	}
	// A frame header's data: sample precision (1 byte), then height and width (2 bytes each).
	const stored = { width: uint16BE(size, 3), height: uint16BE(size, 1) };
	// Orientations 5 to 8 turn the picture a quarter.
	const turned = orientation !== undefined && orientation >= 5;
	return Result.succeed({
		format: "jpeg",
		width: turned ? stored.height : stored.width,
		height: turned ? stored.width : stored.height,
		animated: false,
		text,
	});
};

/** The Orientation tag (0x0112) of a JPEG's EXIF, from 1 (upright) to 8; undefined when absent. */
const exifOrientation = (exif: Uint8Array): number | undefined => {
	if (!startsWith(exif, EXIF_HEADER) || exif.length < 14) return undefined;
	const tiff = exif.subarray(6);
	// "II" (0x49) marks little-endian TIFF, "MM" big-endian.
	const littleEndian = tiff[0] === 0x49;
	const u16 = (at: number) =>
		littleEndian ? (tiff[at] as number) | ((tiff[at + 1] as number) << 8) : uint16BE(tiff, at);
	const u32 = (at: number) => (littleEndian ? uint32LE(tiff, at) : uint32BE(tiff, at));
	const ifd = u32(4);
	if (ifd + 2 > tiff.length) return undefined;
	const count = u16(ifd);
	for (let i = 0; i < count; i++) {
		// Each 12-byte entry: tag, type, count, then the value itself when it fits in 4 bytes.
		const entry = ifd + 2 + i * 12;
		if (entry + 12 > tiff.length) return undefined;
		if (u16(entry) === 0x0112) {
			const value = u16(entry + 8);
			return value >= 1 && value <= 8 ? value : undefined;
		}
	}
	return undefined;
};

/** An APP1 segment holding only the Orientation tag, so a rotated photo stays upright. */
const orientationSegment = (orientation: number): Uint8Array =>
	Uint8Array.from([
		0xff,
		0xe1,
		0x00,
		0x22,
		...EXIF_HEADER,
		// Big-endian TIFF header, its first directory at byte 8.
		0x4d,
		0x4d,
		0x00,
		0x2a,
		0x00,
		0x00,
		0x00,
		0x08,
		// One entry: Orientation, a SHORT, one value.
		0x00,
		0x01,
		0x01,
		0x12,
		0x00,
		0x03,
		0x00,
		0x00,
		0x00,
		0x01,
		0x00,
		orientation,
		0x00,
		0x00,
		// No next directory.
		0x00,
		0x00,
		0x00,
		0x00,
	]);

// --- WebP ----------------------------------------------------------------------------------

/** Each chunk of a WebP after its RIFF header; undefined when one is cut off. */
const webpChunks = (source: ByteSource, riffEnd: number): ReadonlyArray<Part> | undefined => {
	const parts: Array<Part> = [];
	let at = 12;
	while (at < riffEnd && parts.length < MAX_PARTS) {
		const header = source.read(at, 8);
		if (header.length < 8) return undefined;
		const dataLength = uint32LE(header, 4);
		// Chunks are padded to an even length.
		const part = {
			type: ascii(header, 0, 4),
			at,
			length: 8 + dataLength + (dataLength % 2),
			dataAt: at + 8,
			dataLength,
		};
		parts.push(part);
		at += part.length;
	}
	// A chunk with another after it is whole, so only the last one's end needs checking. Its padding
	// byte may be missing: decoders accept that.
	const last = parts.at(-1);
	const cutOff =
		last !== undefined &&
		last.dataLength > 0 &&
		source.read(last.dataAt + last.dataLength - 1, 1).length === 0;
	return cutOff || parts.length === MAX_PARTS ? undefined : parts;
};

const VP8X_EXIF = 0x08;
const VP8X_XMP = 0x04;
const VP8X_ANIMATION = 0x02;

const webpFacts = (source: ByteSource): Result.Result<ImageFacts, Unreadable> => {
	const riff = source.read(0, 12);
	const chunks = webpChunks(source, 8 + uint32LE(riff, 4));
	const first = chunks?.[0];
	if (chunks === undefined || first === undefined) return Result.fail("cut-off");
	const data = source.read(first.dataAt, 10);
	const size = webpSize(first.type, data);
	if (size === undefined) return Result.fail("cut-off");
	const text = new Map<string, string>();
	const xmp = chunks.find((chunk) => chunk.type === "XMP ");
	if (xmp !== undefined && xmp.dataLength <= MAX_TEXT) {
		addXmp(text, utf8.decode(source.read(xmp.dataAt, xmp.dataLength)));
	}
	return Result.succeed({
		format: "webp",
		...size,
		animated:
			(first.type === "VP8X" && ((data[0] as number) & VP8X_ANIMATION) !== 0) ||
			chunks.some((chunk) => chunk.type === "ANIM" || chunk.type === "ANMF"),
		text,
	});
};

/** The canvas size from a WebP's first chunk: extended, lossy or lossless. */
const webpSize = (
	type: string,
	data: Uint8Array,
): { readonly width: number; readonly height: number } | undefined => {
	if (type === "VP8X" && data.length >= 10) {
		return { width: 1 + uint24LE(data, 4), height: 1 + uint24LE(data, 7) };
	}
	// Lossy: a 3-byte frame tag, the start code 9d 01 2a, then 14-bit width and height.
	if (type === "VP8 " && data.length >= 10 && startsWith(data, [0x9d, 0x01, 0x2a], 3)) {
		return {
			width: ((data[6] as number) | ((data[7] as number) << 8)) & 0x3fff,
			height: ((data[8] as number) | ((data[9] as number) << 8)) & 0x3fff,
		};
	}
	// Lossless: the signature byte 0x2f, then width and height less one, 14 bits each.
	if (type === "VP8L" && data.length >= 5 && data[0] === 0x2f) {
		const bits = uint32LE(data, 1);
		return { width: 1 + (bits & 0x3fff), height: 1 + ((bits >>> 14) & 0x3fff) };
	}
	return undefined;
};

// --- HEIC ----------------------------------------------------------------------------------

/** A `meta` box larger than this is no photo's: it holds only the list of its tiles. */
const MAX_META = 1 << 22;

/** The box at `at`: its name and where its content is; undefined past the end or when cut off. */
const boxAt = (source: ByteSource, at: number): Part | undefined => {
	const header = source.read(at, 16);
	if (header.length < 8) return undefined;
	const type = ascii(header, 4, 8);
	const short = uint32BE(header, 0);
	// A size of 1 says the real one follows, in 8 bytes.
	const long = short === 1 && header.length === 16;
	const length = long ? uint32BE(header, 8) * 2 ** 32 + uint32BE(header, 12) : short;
	const headerLength = long ? 16 : 8;
	if (length < headerLength) return undefined;
	return { type, at, length, dataAt: at + headerLength, dataLength: length - headerLength };
};

/** The boxes from `from` up to `end`, in order. */
const boxesIn = (source: ByteSource, from: number, end: number): ReadonlyArray<Part> => {
	const boxes: Array<Part> = [];
	for (let at = from; at < end && boxes.length < MAX_PARTS; ) {
		const box = boxAt(source, at);
		if (box === undefined) break;
		boxes.push(box);
		at += box.length;
	}
	return boxes;
};

/**
 * The numbers (from 1) of the properties `ipma` gives item `item`. After 4 bytes of version and
 * flags and 4 of item count, each item has its id, how many properties it has, and their numbers.
 */
const propertiesOf = (ipma: Uint8Array, item: number): ReadonlyArray<number> => {
	const wideItems = (ipma[0] as number) >= 1;
	const wideNumbers = ((ipma[3] as number) & 1) === 1;
	const numberLength = wideNumbers ? 2 : 1;

	let at = 8;
	for (let left = uint32BE(ipma, 4); left > 0 && at < ipma.length; left--) {
		const id = wideItems ? uint32BE(ipma, at) : uint16BE(ipma, at);
		at += wideItems ? 4 : 2;
		const count = ipma[at] as number;
		at += 1;
		if (id === item) {
			// The top bit only marks a property a reader must know.
			return Array.from({ length: count }, (_, i) =>
				wideNumbers ? uint16BE(ipma, at + i * 2) & 0x7fff : (ipma[at + i] as number) & 0x7f,
			);
		}
		at += count * numberLength;
	}
	return [];
};

/**
 * The size of the photo a HEIC holds, as it's shown, from its header: what a decoder that joined
 * all its tiles must give. Undefined when the header is cut off or names no main picture.
 */
export const heicSizeOf = (
	source: ByteSource,
): { readonly width: number; readonly height: number } | undefined => {
	let meta: Part | undefined;
	for (let at = 0, i = 0; meta === undefined && i < MAX_PARTS; i++) {
		const box = boxAt(source, at);
		if (box === undefined) return undefined;
		if (box.type === "meta") meta = box;
		at += box.length;
	}
	if (meta === undefined || meta.dataLength > MAX_META) return undefined;
	const bytes = source.read(meta.dataAt, meta.dataLength);
	if (bytes.length < meta.dataLength) return undefined;

	const inside = sourceOf(bytes);
	// `meta` and `pitm` start with a version and flags, in 4 bytes.
	const boxes = boxesIn(inside, 4, bytes.length);
	const dataOf = (box: Part) => inside.read(box.dataAt, box.dataLength);

	// `pitm` names the main picture; `iprp` holds every picture's properties, such as its size.
	const pitm = boxes.find((box) => box.type === "pitm");
	const iprp = boxes.find((box) => box.type === "iprp");
	if (pitm === undefined || iprp === undefined) return undefined;
	const pitmData = dataOf(pitm);
	const mainItem = pitmData[0] === 0 ? uint16BE(pitmData, 4) : uint32BE(pitmData, 4);

	// `ipco` lists the properties once, and `ipma` says by number which ones each picture has.
	const described = boxesIn(inside, iprp.dataAt, iprp.dataAt + iprp.dataLength);
	const ipco = described.find((box) => box.type === "ipco");
	if (ipco === undefined) return undefined;
	const properties = boxesIn(inside, ipco.dataAt, ipco.dataAt + ipco.dataLength);
	const mainProperties = described
		.filter((box) => box.type === "ipma")
		.flatMap((box) => propertiesOf(dataOf(box), mainItem))
		.flatMap((number) => properties[number - 1] ?? []);

	const size = mainProperties.find((box) => box.type === "ispe");
	if (size === undefined || size.dataLength < 12) return undefined;
	const width = uint32BE(dataOf(size), 4);
	const height = uint32BE(dataOf(size), 8);

	const turn = mainProperties.find((box) => box.type === "irot");
	// `irot` counts quarter turns.
	const quarters = turn === undefined ? 0 : (dataOf(turn)[0] as number) & 3;
	return quarters % 2 === 1 ? { width: height, height: width } : { width, height };
};

// --- Stripping -----------------------------------------------------------------------------

/** What stripping took out, for the result to say. */
export interface Stripped {
	readonly bytes: Uint8Array;
	/** Whether anything was taken out. */
	readonly removed: boolean;
}

const joined = (parts: ReadonlyArray<Uint8Array>): Uint8Array => {
	const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
	let at = 0;
	for (const part of parts) {
		out.set(part, at);
		at += part.length;
	}
	return out;
};

/**
 * `bytes` without their metadata, the pixels untouched: PNG text, EXIF and time chunks; WebP EXIF
 * and XMP; JPEG EXIF, XMP, IPTC and comments, keeping its Orientation in an APP1 of its own.
 * Undefined for a file `imageFactsOf` wouldn't read.
 */
export const stripMetadata = (bytes: Uint8Array): Stripped | undefined => {
	const source = sourceOf(bytes);
	const facts = imageFactsOf(source);
	if (Result.isFailure(facts)) return undefined;
	switch (facts.success.format) {
		case "png":
			return stripPng(bytes, source);
		case "jpeg":
			return stripJpeg(bytes, source);
		case "webp":
			return stripWebp(bytes, source);
	}
};

const stripPng = (bytes: Uint8Array, source: ByteSource): Stripped | undefined => {
	const chunks = pngChunks(source);
	if (chunks === undefined) return undefined;
	const kept = chunks.filter((chunk) => !PNG_METADATA.has(chunk.type));
	if (kept.length === chunks.length) return { bytes, removed: false };
	return {
		bytes: joined([
			bytes.subarray(0, 8),
			...kept.map((c) => bytes.subarray(c.at, c.at + c.length)),
		]),
		removed: true,
	};
};

const stripJpeg = (bytes: Uint8Array, source: ByteSource): Stripped | undefined => {
	const segments = jpegSegments(source);
	const scan = segments?.at(-1);
	if (segments === undefined || scan === undefined) return undefined;
	// APP1 (EXIF, XMP), APP13 (IPTC) and comments; APP2 holds the colour profile and stays.
	const dropped = (marker: number) => marker === 0xe1 || marker === 0xed || marker === 0xfe;
	if (!segments.some((segment) => dropped(segment.marker))) return { bytes, removed: false };
	const orientation = segments
		.filter((segment) => segment.marker === 0xe1)
		.map((segment) =>
			exifOrientation(bytes.subarray(segment.dataAt, segment.dataAt + segment.dataLength)),
		)
		.find((value) => value !== undefined);
	const kept = segments.filter((segment) => !dropped(segment.marker));
	// JFIF's APP0 must stay first; the orientation goes right after it, or after the start.
	const app0 = kept[0]?.marker === 0xe0 ? 1 : 0;
	const rotation =
		orientation === undefined || orientation === 1 ? [] : [orientationSegment(orientation)];
	const piece = (segment: Part) => bytes.subarray(segment.at, segment.at + segment.length);
	return {
		bytes: joined([
			bytes.subarray(0, 2),
			...kept.slice(0, app0).map(piece),
			...rotation,
			...kept.slice(app0, -1).map(piece),
			// The scan's header and everything after it, as they were.
			bytes.subarray(scan.at),
		]),
		removed: true,
	};
};

const stripWebp = (bytes: Uint8Array, source: ByteSource): Stripped | undefined => {
	const chunks = webpChunks(source, 8 + uint32LE(bytes, 4));
	if (chunks === undefined) return undefined;
	const kept = chunks.filter((chunk) => chunk.type !== "EXIF" && chunk.type !== "XMP ");
	if (kept.length === chunks.length) return { bytes, removed: false };
	const body = joined(
		kept.map((chunk) => {
			const piece = Uint8Array.from(bytes.subarray(chunk.at, chunk.at + chunk.length));
			// The extended header says which chunks follow; it must not promise the removed ones.
			if (chunk.type === "VP8X") piece[8] = (piece[8] as number) & ~(VP8X_EXIF | VP8X_XMP);
			return piece;
		}),
	);
	const header = Uint8Array.from(bytes.subarray(0, 12));
	new DataView(header.buffer).setUint32(4, 4 + body.length, true);
	return { bytes: joined([header, body]), removed: true };
};
