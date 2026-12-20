import { describe, expect, it } from "vitest";
import { PLATFORM_LENGTH } from "./manifest/platform-limits.ts";
import { CopyPlatform } from "./manifest/platforms.ts";
import { overrunsOf, overrunText, targetPlatforms } from "./platform-length.ts";

const every = CopyPlatform.literals;

describe("overrunsOf", () => {
	it.each(every)("should take %s's own limit as within it", (platform) => {
		// GIVEN audio exactly as long as the platform's limit
		const seconds = PLATFORM_LENGTH[platform].maxSec;
		// WHEN it's checked against that platform
		// THEN nothing is over
		expect(overrunsOf(seconds, [platform])).toEqual([]);
	});

	it.each(every)("should find nothing over on %s a second under its limit", (platform) => {
		// GIVEN audio a second shorter than the platform's limit
		// WHEN it's checked
		// THEN nothing is over
		expect(overrunsOf(PLATFORM_LENGTH[platform].maxSec - 1, [platform])).toEqual([]);
	});

	it.each(every)("should say how far past %s's limit a longer post runs", (platform) => {
		// GIVEN audio 20 s longer than the platform's limit
		const { maxSec, means } = PLATFORM_LENGTH[platform];
		// WHEN it's checked
		// THEN the platform, its limit, what it means and the 20 s are named
		expect(overrunsOf(maxSec + 20, [platform])).toEqual([
			{ platform, limitSec: maxSec, overSec: 20, means },
		]);
	});

	it("should name every platform a 200 s post runs past, and only those", () => {
		// GIVEN 200 s of audio, checked against every platform
		// WHEN it's checked
		const over = overrunsOf(200, every);
		// THEN YouTube and Instagram are over by 20 s, TikTok's 600 s isn't reached
		expect(over.map(({ platform, overSec }) => [platform, overSec])).toEqual([
			["instagram", 20],
			["youtube", 20],
		]);
	});

	it("should round a few hundredths over up to a tenth, never down to nothing", () => {
		// GIVEN a three-minute export ffprobe measures at 180.02 s
		// WHEN it's checked against YouTube
		// THEN it's 0.1 s over
		expect(overrunsOf(180.02, ["youtube"])[0]?.overSec).toBe(0.1);
	});

	it("should keep an exact tenth as it is", () => {
		// GIVEN 180.3 s, whose difference floating point makes 0.30000000000001
		// WHEN it's checked
		// THEN it's 0.3 s over, not 0.4
		expect(overrunsOf(180.3, ["youtube"])[0]?.overSec).toBe(0.3);
	});

	it.each([0, Number.NaN, Number.POSITIVE_INFINITY])(
		"should find nothing over for a length of %s that isn't one",
		(seconds) => {
			// GIVEN a length an unreadable file could give
			// WHEN it's checked
			// THEN nothing is over
			expect(overrunsOf(seconds, every)).toEqual([]);
		},
	);

	it("should mark an overrun guessed from a script as estimated", () => {
		// GIVEN a length estimated from a script
		// WHEN it's checked
		// THEN each overrun says it's estimated
		expect(overrunsOf(200, ["youtube"], { estimated: true })[0]?.estimated).toBe(true);
	});
});

describe("targetPlatforms", () => {
	it("should check every platform before the post has copy", () => {
		// GIVEN a post with no copy
		// WHEN its platforms are chosen
		// THEN all of them are
		expect(targetPlatforms(undefined)).toEqual(every);
	});

	it("should check only the platforms the post has copy for", () => {
		// GIVEN copy for TikTok only
		// WHEN its platforms are chosen
		// THEN only TikTok is
		expect(targetPlatforms({ tiktok: { description: "hi" } })).toEqual(["tiktok"]);
	});
});

describe("overrunText", () => {
	it("should say what each platform does past its limit, and by how much", () => {
		// GIVEN 620 s of audio, past every platform
		// WHEN each overrun is put in words
		const lines = overrunsOf(620, every).map(overrunText);
		// THEN each line names the platform, its limit and the seconds over
		expect(lines).toEqual([
			"Instagram doesn't recommend Reels over 180 s to new audiences: 440 s over.",
			"TikTok records at most 600 s in its app: 20 s over.",
			"YouTube counts a vertical video as a Short up to 180 s: 440 s over.",
		]);
	});

	it("should say about when the length is estimated", () => {
		// GIVEN an overrun estimated from a script
		const [over] = overrunsOf(190, ["youtube"], { estimated: true });
		// WHEN it's put in words
		// THEN it reads as a guess
		expect(over === undefined ? "" : overrunText(over)).toContain("about 10 s over");
	});
});
