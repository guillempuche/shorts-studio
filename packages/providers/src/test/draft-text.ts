// A draft's text as `draft render` hands it to the renderer, with the real shipped fonts and any
// the context's `fonts/` holds, for integration tests. Only tests import this file.

import { DEFAULT_CAPTION_STYLE } from "@shorts-studio/domain/captions";
import { type Layout, SHIPPED_LAYOUTS } from "@shorts-studio/domain/layouts";
import { resolveLook } from "@shorts-studio/domain/manifest/resolved-look";
import type { CaptionGroup } from "@shorts-studio/domain/story/caption-groups";
import type { Context } from "@shorts-studio/usecases/context";
import { loadTextFonts } from "@shorts-studio/usecases/fonts";
import { type DraftText, ShippedFonts } from "@shorts-studio/usecases/render/ports";
import { Effect } from "effect";
import { readShippedFonts } from "../shipped-fonts.ts";

export const realDraftText = (
	ctx: Context,
	text: {
		readonly groups: ReadonlyArray<CaptionGroup>;
		readonly hook?: string;
		readonly fontSize?: number;
		readonly highlight?: boolean;
		readonly layout?: string;
	},
): Promise<DraftText> => {
	const look = resolveLook(ctx.brand.look);
	return Effect.runPromise(
		loadTextFonts(ctx, look).pipe(
			Effect.provideService(ShippedFonts, readShippedFonts()),
			Effect.map(
				(fonts): DraftText => ({
					groups: text.groups,
					hook: text.hook,
					style: {
						...DEFAULT_CAPTION_STYLE,
						font: look.fonts.captions,
						fontSize: text.fontSize ?? look.textSize,
						highlight: text.highlight ?? false,
					},
					look,
					layout: SHIPPED_LAYOUTS.find((l) => l.name === (text.layout ?? "bold-outline")) as Layout,
					fonts,
				}),
			),
		),
	);
};
