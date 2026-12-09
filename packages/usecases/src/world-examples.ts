// The example worlds the CLI ships, as JSON imports so the release binary carries them. Each is
// neutral (no brand, place, person or model), so starting from one never changes a price.

import duskFilm from "./world-examples/dusk-film.json" with { type: "json" };
import softDaylight from "./world-examples/soft-daylight.json" with { type: "json" };
import stillDream from "./world-examples/still-dream.json" with { type: "json" };

export const WORLD_EXAMPLE_NAMES = ["soft-daylight", "dusk-film", "still-dream"] as const;
export type WorldExample = (typeof WORLD_EXAMPLE_NAMES)[number];

/** Each example's fields, as `world add --from-example` copies them. */
export const WORLD_EXAMPLES: Readonly<Record<WorldExample, Readonly<Record<string, unknown>>>> = {
	"soft-daylight": softDaylight,
	"dusk-film": duskFilm,
	"still-dream": stillDream,
};
