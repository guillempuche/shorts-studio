// What kind of picture a file holds, by its first bytes: a name can say `.png` while the file
// holds text, and the renderer would only fail on it much later. `image import` and a slide's own
// picture both check it before copying anything.

import { closeSync, openSync, readSync } from "node:fs";
import { isHeic } from "@shorts-studio/domain/images/image-bytes";

/**
 * The image format a file's first bytes show, or undefined for anything else. An iPhone's `.heic`
 * is one only `ClipTools.photo` reads: what keeps it must go through that.
 */
export const imageFormatOf = (
	head: Uint8Array,
): ".jpg" | ".png" | ".webp" | ".heic" | undefined => {
	const starts = (bytes: ReadonlyArray<number>, at = 0) =>
		bytes.every((byte, i) => head[at + i] === byte);
	const ascii = (text: string) => [...text].map((c) => c.charCodeAt(0));
	if (starts([0xff, 0xd8, 0xff])) return ".jpg";
	if (starts([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return ".png";
	if (starts(ascii("RIFF")) && starts(ascii("WEBP"), 8)) return ".webp";
	if (isHeic(head)) return ".heic";
	return undefined;
};

/** The first 12 bytes of `file`, enough to tell the image formats apart. */
export const headOf = (file: string): Uint8Array => {
	const head = new Uint8Array(12);
	const fd = openSync(file, "r");
	try {
		readSync(fd, head, 0, head.length, 0);
	} finally {
		closeSync(fd);
	}
	return head;
};
