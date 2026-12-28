// Stand-ins for Takumi and for an ffmpeg that reads a text layer from its stdin, so the text
// renderer's paths run without the native module or a real encode. Only tests import this file.

import { Writable } from "node:stream";
import type { PipedProcess } from "@shorts-studio/kernel";
import type { TakumiModule } from "../takumi.ts";

export interface FakeTakumi {
	/** What `import("@takumi-rs/core")` gives. */
	readonly load: () => Promise<TakumiModule>;
	/** How many pictures were drawn, and the fonts registered. */
	readonly drawn: { count: number };
	readonly registered: Array<Uint8Array>;
}

/**
 * A Takumi that draws blank pictures of the size asked for. `failAt` makes that draw (counting
 * from 1) throw; `wrongSize` makes every picture a byte short; `missing` is what no font draws.
 */
export const fakeTakumi = (
	options: {
		readonly failAt?: number;
		readonly wrongSize?: boolean;
		readonly missing?: ReadonlyArray<string>;
		/** Where `measure` puts each word of a block: its top edge and its height. */
		readonly words?: ReadonlyArray<{ readonly top: number; readonly height: number }>;
	} = {},
): FakeTakumi => {
	const drawn = { count: 0 };
	const registered: Array<Uint8Array> = [];
	class Renderer {
		async registerFont(font: { data: Uint8Array; name: string }) {
			registered.push(font.data);
			return [{ name: font.name, faces: [] }];
		}
		async render(_node: unknown, opts: { width: number; height: number }) {
			drawn.count++;
			if (drawn.count === options.failAt) throw new Error("glyph cache poisoned");
			return Buffer.alloc(opts.width * opts.height * 4 - (options.wrongSize ? 1 : 0));
		}
		async measure(_node: unknown, opts: { loadFallbackFonts?: (chars: Array<string>) => unknown }) {
			if (options.missing !== undefined) opts.loadFallbackFonts?.([...options.missing]);
			const node = (children: ReadonlyArray<unknown>, top = 0, height = 0) => ({
				width: 0,
				height,
				transform: [1, 0, 0, 1, 0, top],
				children,
				runs: [],
			});
			const words = (options.words ?? []).map(({ top, height }) => node([], top, height));
			// As Takumi measures a layout: the root, its block, the block's word row, then the words.
			return node([node([node(words)])]);
		}
	}
	return {
		load: async () => ({ Renderer }) as unknown as TakumiModule,
		drawn,
		registered,
	};
};

/** A Takumi build that isn't there for this machine. */
export const missingTakumi = (): Promise<TakumiModule> =>
	Promise.reject(new Error("Cannot find @takumi-rs/core-plan9-mips"));

export interface FakeFfmpeg {
	readonly start: (
		file: string,
		args: ReadonlyArray<string>,
		options?: { readonly cwd?: string },
	) => Promise<PipedProcess>;
	/** The arguments of each run, the bytes it read, and whether it was stopped. */
	readonly runs: Array<{ args: ReadonlyArray<string>; bytes: number; stopped: boolean }>;
}

/**
 * An ffmpeg that reads its stdin and exits with `code` once it ends. With `readBytes`, it closes
 * its stdin after that many bytes and exits at once, as ffmpeg does with `-shortest`.
 */
export const fakeFfmpeg = (
	options: { readonly code?: number; readonly readBytes?: number; readonly stderr?: string } = {},
): FakeFfmpeg => {
	const runs: FakeFfmpeg["runs"] = [];
	const start: FakeFfmpeg["start"] = async (_file, args) => {
		const run = { args, bytes: 0, stopped: false };
		runs.push(run);
		let exit: (result: { code: number | null; stderrTail: string }) => void = () => {};
		const exited = new Promise<{ code: number | null; stderrTail: string }>((resolve) => {
			exit = resolve;
		});
		const code = options.code ?? 0;
		const stdin = new Writable({
			highWaterMark: 1024,
			write(chunk: Buffer, _encoding, next) {
				run.bytes += chunk.length;
				if (options.readBytes !== undefined && run.bytes >= options.readBytes) {
					next();
					stdin.destroy();
					exit({ code, stderrTail: options.stderr ?? "" });
					return;
				}
				// Asynchronously, so a writer that ignores backpressure would overrun the buffer.
				setImmediate(next);
			},
			final(done) {
				done();
				exit({ code, stderrTail: options.stderr ?? "" });
			},
		});
		stdin.on("error", () => {});
		return {
			stdin,
			exited,
			stop: () => {
				run.stopped = true;
				stdin.destroy();
				exit({ code: null, stderrTail: "" });
			},
		};
	};
	return { start, runs };
};
