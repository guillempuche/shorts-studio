// A calendar day written YYYY-MM-DD, as flags take it and post.json stores readings. The domain
// holds the check so a schema and a flag parser agree on what a day is.

import { DateTime, Option } from "effect";

/** Whether `day` is written YYYY-MM-DD and exists: `2026-13-45` and `2026-02-30` don't. */
export const isDay = (day: string): boolean =>
	/^\d{4}-\d{2}-\d{2}$/.test(day) &&
	Option.match(DateTime.make(`${day}T00:00:00Z`), {
		onNone: () => false,
		// A date past the month's end rolls over into the next, so it reads back as another day.
		onSome: (at) => DateTime.formatIsoDateUtc(at) === day,
	});
