// Reads the PNGs Takumi writes (8-bit RGB, RGBA or palette, not interlaced) back into RGBA pixels, so
// reference pictures are compared in unit tests without ffmpeg. Only tests import this file.

import { inflateSync } from "node:zlib";

export interface Pixels {
	readonly width: number;
	readonly height: number;
	/** RGBA, row by row. */
	readonly rgba: Uint8Array;
}

const SIGNATURE_BYTES = 8;
/** Bytes per pixel by PNG colour type: RGB, palette index and RGBA. */
const CHANNELS: Readonly<Record<number, number>> = { 2: 3, 3: 1, 6: 4 };
const PALETTE = 3;

/** The Paeth predictor from the PNG spec: whichever neighbour is closest to their gradient. */
const paeth = (left: number, up: number, upLeft: number): number => {
	const estimate = left + up - upLeft;
	const [l, u, ul] = [left, up, upLeft].map((n) => Math.abs(estimate - n)) as [
		number,
		number,
		number,
	];
	if (l <= u && l <= ul) return left;
	return u <= ul ? up : upLeft;
};

/** Undoes each row's filter, row by row. */
const unfilter = (
	data: Uint8Array,
	width: number,
	height: number,
	channels: number,
): Uint8Array => {
	const stride = width * channels;
	const out = new Uint8Array(stride * height);
	for (let y = 0; y < height; y++) {
		const filter = data[y * (stride + 1)];
		const row = data.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
		for (let x = 0; x < stride; x++) {
			const left = x >= channels ? (out[y * stride + x - channels] ?? 0) : 0;
			const up = y > 0 ? (out[(y - 1) * stride + x] ?? 0) : 0;
			const upLeft = x >= channels && y > 0 ? (out[(y - 1) * stride + x - channels] ?? 0) : 0;
			const raw = row[x] ?? 0;
			const predicted =
				filter === 1
					? left
					: filter === 2
						? up
						: filter === 3
							? Math.floor((left + up) / 2)
							: filter === 4
								? paeth(left, up, upLeft)
								: 0;
			out[y * stride + x] = (raw + predicted) & 0xff;
		}
	}
	return out;
};

export const decodePng = (bytes: Uint8Array): Pixels => {
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	let width = 0;
	let height = 0;
	let channels = 4;
	let colourType = 6;
	let palette: Uint8Array = new Uint8Array();
	let paletteAlpha: Uint8Array = new Uint8Array();
	const idat: Array<Uint8Array> = [];
	for (let at = SIGNATURE_BYTES; at < bytes.length; ) {
		const length = view.getUint32(at);
		const type = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
		const body = bytes.subarray(at + 8, at + 8 + length);
		if (type === "IHDR") {
			width = view.getUint32(at + 8);
			height = view.getUint32(at + 12);
			colourType = body[9] ?? -1;
			channels = CHANNELS[colourType] ?? 0;
			if (body[8] !== 8 || channels === 0 || body[12] !== 0) {
				throw new Error("Only 8-bit RGB, RGBA or palette PNGs without interlacing are read here.");
			}
		}
		if (type === "PLTE") palette = body;
		if (type === "tRNS") paletteAlpha = body;
		if (type === "IDAT") idat.push(body);
		at += 12 + length;
	}
	const data = inflateSync(Buffer.concat(idat));
	const pixels = unfilter(new Uint8Array(data), width, height, channels);
	if (channels === 4) return { width, height, rgba: pixels };
	const rgba = new Uint8Array(width * height * 4);
	for (let i = 0; i < width * height; i++) {
		if (colourType === PALETTE) {
			const index = pixels[i] ?? 0;
			rgba.set(palette.subarray(3 * index, 3 * index + 3), 4 * i);
			rgba[4 * i + 3] = paletteAlpha[index] ?? 255;
		} else {
			rgba.set(pixels.subarray(3 * i, 3 * i + 3), 4 * i);
			rgba[4 * i + 3] = 255;
		}
	}
	return { width, height, rgba };
};
