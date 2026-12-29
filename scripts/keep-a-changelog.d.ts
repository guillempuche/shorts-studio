// The parts of @release-it/keep-a-changelog that release-changelog.ts extends. The package ships
// no types, and changelogPath and changelogContent aren't in its docs: package.json pins its exact
// version, and release-changelog.test.ts runs on the real plugin.

declare module "@release-it/keep-a-changelog" {
	import { Plugin } from "release-it";

	export default class KeepAChangelog extends Plugin {
		changelogPath: string;
		changelogContent: string;
		override init(): Promise<void>;
		override getChangelog(latestVersion: string): string;
		override bump(version: string): void;
		override beforeRelease(): void;
	}
}
