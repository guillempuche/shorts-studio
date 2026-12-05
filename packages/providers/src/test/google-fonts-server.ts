// A local stand-in for Google Fonts: css2 answers `@font-face` rules as it does for a user agent
// that isn't a browser, pointing at fonts.gstatic.com, and its files are served here too. The
// families' files are the shipped Inter ones. Only tests import this file.

import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";

const FONTS = join(import.meta.dirname, "../../fonts");
const REGULAR = readFileSync(join(FONTS, "Inter-Regular.ttf"));
const BOLD = readFileSync(join(FONTS, "Inter-Bold.ttf"));

/** The bytes the fake serves for a face: Inter Regular below 600, Bold from there. */
export const fakeFontBytes = (weight: number): Uint8Array =>
	new Uint8Array(weight < 600 ? REGULAR : BOLD);

/** A family's faces: the weights it has upright, and those it has in italic. */
export interface FakeFamily {
	readonly upright: ReadonlyArray<number>;
	readonly italic: ReadonlyArray<number>;
}

export interface FakeGoogleFonts {
	readonly url: string;
	/** Each request's path and query, in order. */
	readonly paths: Array<string>;
	/** Each request's user agent, in order. */
	readonly userAgents: Array<string | undefined>;
	readonly close: () => Promise<void>;
}

export interface FakeGoogleFontsOptions {
	/** Defaults to Inter, upright in 400 and 700, italic in 400 only. */
	readonly families?: Readonly<Record<string, FakeFamily>>;
	/** HTTP status to answer every request with, to test a failing service. */
	readonly status?: number;
	/** How many font files are served whole; every later one drops halfway through. */
	readonly dropAfter?: number;
}

export const FAKE_FAMILIES: Readonly<Record<string, FakeFamily>> = {
	Inter: { upright: [400, 700], italic: [400] },
};

interface Asked {
	readonly italic: boolean;
	readonly weight: number;
}

/**
 * `Name:wght@400;700` or `Name:ital,wght@0,400;1,700` as the faces asked for; a bare `Name` asks
 * for 400 upright. Undefined when it can't be read, which css2 answers with 400.
 */
const parseFamily = (
	param: string,
): { readonly family: string; readonly asked: ReadonlyArray<Asked> } | undefined => {
	const [family = "", axes] = param.split(":");
	if (axes === undefined) return { family, asked: [{ italic: false, weight: 400 }] };
	const [names = "", values = ""] = axes.split("@");
	const tuples = values.split(";").map((tuple) => tuple.split(",").map(Number));
	if (names === "wght" && tuples.every((t) => t.length === 1)) {
		return { family, asked: tuples.map(([weight = 0]) => ({ italic: false, weight })) };
	}
	if (names === "ital,wght" && tuples.every((t) => t.length === 2)) {
		return {
			family,
			asked: tuples.map(([ital = 0, weight = 0]) => ({ italic: ital === 1, weight })),
		};
	}
	return undefined;
};

const slugOf = (family: string) => family.toLowerCase().replaceAll(" ", "");

const fontFace = (family: string, face: Asked): string =>
	[
		"@font-face {",
		`  font-family: '${family}';`,
		`  font-style: ${face.italic ? "italic" : "normal"};`,
		`  font-weight: ${face.weight};`,
		`  src: url(https://fonts.gstatic.com/s/${slugOf(family)}/v1/${face.italic ? "italic" : "normal"}-${face.weight}.ttf) format('truetype');`,
		"}",
	].join("\n");

export const startFakeGoogleFonts = (
	options: FakeGoogleFontsOptions = {},
): Promise<FakeGoogleFonts> => {
	const families = options.families ?? FAKE_FAMILIES;
	const paths: Array<string> = [];
	const userAgents: Array<string | undefined> = [];
	let filesServed = 0;

	const server: Server = createServer((req, res) => {
		paths.push(req.url ?? "/");
		userAgents.push(req.headers["user-agent"]);
		const url = new URL(req.url ?? "/", "http://fake");
		const text = (status: number, body: string, type = "text/html") => {
			res.writeHead(status, { "content-type": type });
			res.end(body);
		};
		if (options.status !== undefined) return text(options.status, "<html>failing</html>");

		if (url.pathname === "/css2") {
			const parsed = parseFamily(url.searchParams.get("family") ?? "");
			const has = parsed === undefined ? undefined : families[parsed.family];
			// Like css2: the faces it has of those asked, and 400 when it has none of them.
			const faces = (parsed?.asked ?? []).filter((face) =>
				(face.italic ? has?.italic : has?.upright)?.includes(face.weight),
			);
			if (parsed === undefined || faces.length === 0) return text(400, "<html>400</html>");
			return text(200, faces.map((face) => fontFace(parsed.family, face)).join("\n"), "text/css");
		}

		const file = /^\/s\/([^/]+)\/v1\/(normal|italic)-(\d+)\.ttf$/.exec(url.pathname);
		const weight = Number(file?.[3]);
		if (file === null || !Number.isInteger(weight)) return text(404, "<html>404</html>");
		const bytes = fakeFontBytes(weight);
		res.writeHead(200, { "content-type": "font/ttf", "content-length": bytes.length });
		filesServed += 1;
		if (options.dropAfter !== undefined && filesServed > options.dropAfter) {
			// Half the promised bytes, then the connection goes, as a network that drops does.
			res.write(bytes.subarray(0, bytes.length / 2), () => res.destroy());
			return;
		}
		res.end(bytes);
	});

	return new Promise((resolve) => {
		server.listen(0, "127.0.0.1", () => {
			resolve({
				url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
				paths,
				userAgents,
				close: () =>
					new Promise((done) => {
						server.closeAllConnections();
						server.close(() => done());
					}),
			});
		});
	});
};
