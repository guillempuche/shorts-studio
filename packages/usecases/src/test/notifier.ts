// A notifier for tests: it keeps what it was asked to show instead of showing it.

import { Effect } from "effect";
import type { Notifier } from "../review/ports.ts";

export type FakeNotifier = Notifier["Service"] & {
	readonly shown: Array<{ readonly title: string; readonly body: string }>;
};

export const fakeNotifier = (): FakeNotifier => {
	const shown: Array<{ readonly title: string; readonly body: string }> = [];
	return {
		provider: "fake-notifier",
		keys: [],
		checks: Effect.succeed([]),
		shown,
		notify: (title, body) => Effect.sync(() => void shown.push({ title, body })),
	};
};
