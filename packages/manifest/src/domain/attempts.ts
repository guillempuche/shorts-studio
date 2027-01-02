// A post's attempt history: `history.jsonl` in its folder, one line per attempt, verdict or look
// shown, only ever added to. Every image a beat gets is an attempt, whether it's current or not;
// post.json names the current one by id (`BeatImage.attempt`). Files never move, so a line's `file`
// stays true for as long as the file is kept.
//
// A clip from `clip animate` is an attempt too, with job `clip`: its video, as downloaded, is kept
// in `clips/` and its line names the image it was made from. So are a voice-over (`voice`) and
// music (`music`, as the post's audio or a bed under its voice), kept in `audio/`. Each came in as
// new keys and literals, so lines already written still read.

import { Array as Arr, Order, Schema } from "effect";
import { Focus } from "./beat-media.ts";
import { ContinuityStepAside, Reference } from "./characters.ts";
import { ViaFields } from "./decision.ts";
import { Origin } from "./origin.ts";
import { type Beat, currentReview, mapBeats, type Post } from "./post.ts";
import type { WorldName } from "./world.ts";

/** Twelve hex digits: from the request's ledger id for a generated image, random for an import. */
export const AttemptId = Schema.String.check(Schema.isPattern(/^[0-9a-f]{12}$/u));

export const AttemptJob = Schema.Literals(["image", "clip", "voice", "music"]);
export type AttemptJob = typeof AttemptJob.Type;

export const AttemptLine = Schema.Struct({
	type: Schema.tag("attempt"),
	id: AttemptId,
	at: Schema.String,
	job: AttemptJob,
	/** The beat it was made for. A job for the whole post, such as a voice, has none. */
	beat: Schema.optionalKey(Schema.Int),
	source: Schema.Literals(["generated", "imported"]),
	provider: Schema.String,
	model: Schema.String,
	/** For an imported image: `ai` when AI made it elsewhere, such as a Midjourney download. */
	origin: Schema.optionalKey(Origin),
	/** Paid through the user's own plan with the app that made it, so outside the caps and the ledger. */
	billed: Schema.optionalKey(Schema.Literal("subscription")),
	/** For a Midjourney download: its job's id and which of the job's images it is. */
	jobId: Schema.optionalKey(Schema.String),
	index: Schema.optionalKey(Schema.Int),
	seed: Schema.optionalKey(Schema.Int),
	/** The beat's prompt, without the brand's style; for a clip, its motion prompt. */
	prompt: Schema.optionalKey(Schema.String),
	/** For a clip: what the beat's image showed when it was made (`shownImageHash`). */
	image: Schema.optionalKey(Schema.String),
	/** For a clip or music: the length the model was asked for, in seconds. */
	seconds: Schema.optionalKey(Schema.Int),
	/** For a voice-over or music: the hash of the script it was made from. */
	script: Schema.optionalKey(Schema.String),
	/** For music: the post's whole audio, or a bed under its voice-over. */
	track: Schema.optionalKey(Schema.Literals(["audio", "bed"])),
	/** The styles added to the prompt, its world's then the brand's, if any. */
	style: Schema.optionalKey(Schema.String),
	/** For an image: the world it was made in, if any. */
	world: Schema.optionalKey(Schema.String),
	/** For an image: what its world asked it to leave out, as sent. */
	avoid: Schema.optionalKey(Schema.Array(Schema.String)),
	/** For an image: the reference pictures it was made from, if any. */
	references: Schema.optionalKey(Schema.Array(Reference)),
	/**
	 * For an imported image that isn't 9:16: where it was first cropped. For a clip: where its image
	 * was cropped when it was made. Either way, for picking it back.
	 */
	focus: Schema.optionalKey(Focus),
	/** What it cost; unknown for an image made before history was kept. */
	usd: Schema.optionalKey(Schema.Finite),
	ledgerId: Schema.optionalKey(Schema.String),
	/** Relative to the post's folder. */
	file: Schema.String,
	hash: Schema.String,
	inputHash: Schema.String,
	experiment: Schema.optionalKey(Schema.String),
	/** Made by `image generate --try`, beside the current image rather than in its place. */
	tried: Schema.optionalKey(Schema.Literal(true)),
	/** Made by `world offer`: a look offered for the opening beat, picked only with `world pick`. */
	offered: Schema.optionalKey(Schema.Literal(true)),
	/** For an image of a continuing beat: why the beat before's image wasn't sent, for the model. */
	continuity: Schema.optionalKey(ContinuityStepAside),
	/**
	 * Copied by `post fork` from this post, by slug, at no cost: it counts once, on the post that
	 * paid for it, in every report.
	 */
	from: Schema.optionalKey(Schema.String),
	/** Flagged by the provider's safety checker, so it wasn't put on the beat. */
	flagged: Schema.optionalKey(Schema.Literal(true)),
	/** Made before history was kept, and recorded when it was first replaced. */
	before: Schema.optionalKey(Schema.Literal(true)),
});
export type AttemptLine = typeof AttemptLine.Type;

/** The user's judgement of an attempt. A later verdict on the same attempt replaces it. */
export const VerdictLine = Schema.Struct({
	type: Schema.tag("verdict"),
	at: Schema.String,
	attempt: AttemptId,
	verdict: Schema.Literals(["kept", "rejected"]),
	reason: Schema.optionalKey(Schema.String),
	...ViaFields,
});
export type VerdictLine = typeof VerdictLine.Type;

/**
 * `world offer` showed this attempt as its world's look for the opening beat, whichever command
 * drew it. Costs and verdicts stay on the attempt, so showing it again counts nothing.
 */
export const OfferLine = Schema.Struct({
	type: Schema.tag("offer"),
	at: Schema.String,
	attempt: AttemptId,
});
export type OfferLine = typeof OfferLine.Type;

export const HistoryLine = Schema.Union([AttemptLine, VerdictLine, OfferLine]);
export type HistoryLine = typeof HistoryLine.Type;

/**
 * Each attempt once, in the order first written. Git's line-by-line merge can repeat a line that
 * both sides added, so a repeated id is the same attempt.
 *
 * A voice-over's or music's id comes from what was asked for, so the same asked for again can have
 * another file under that id: its latest take counts, by time, as verdicts do.
 */
export const attemptsOf = (lines: ReadonlyArray<HistoryLine>): ReadonlyArray<AttemptLine> => {
	const byId = new Map<string, AttemptLine>();
	for (const line of lines) {
		if (line.type !== "attempt") continue;
		const before = byId.get(line.id);
		// Setting an id again keeps its place in the order.
		if (before === undefined || (isRemade(line) && before.at <= line.at)) byId.set(line.id, line);
	}
	return [...byId.values()];
};

/** Whether an attempt with this one's id can be made again with another file. */
const isRemade = ({ job }: AttemptLine): boolean => job === "voice" || job === "music";

/**
 * The files of the attempts that aren't in `staying`, every take of them, but for those an attempt
 * in `staying` has too: two that came out the same share one file.
 */
export const filesOnlyOfOthers = (
	lines: ReadonlyArray<HistoryLine>,
	staying: ReadonlySet<string>,
): ReadonlyArray<string> => {
	const takes = lines.filter((line) => line.type === "attempt");
	const kept = new Set(takes.filter(({ id }) => staying.has(id)).map(({ file }) => file));
	return [...new Set(takes.map(({ file }) => file))].filter((file) => !kept.has(file));
};

/**
 * Each world's look for the opening beat: the one `world offer` last showed. A world with no
 * showing recorded has the last look an offer drew in it: its history is from before showings were
 * recorded, or the run failed before showing it.
 */
export const lastOffers = (lines: ReadonlyArray<HistoryLine>): ReadonlyMap<string, AttemptLine> => {
	const attempts = attemptsOf(lines);
	const byId = new Map(attempts.map((attempt) => [attempt.id, attempt]));
	// Lines merged from two machines are ordered by time, as verdicts are.
	const showings = Arr.sortWith(
		lines.filter((line) => line.type === "offer"),
		(line) => line.at,
		Order.String,
	);
	const shown = byWorld(showings.flatMap((line) => byId.get(line.attempt) ?? []));
	const drawn = byWorld(attempts.filter((attempt) => attempt.offered === true));
	return new Map([...shown, ...[...drawn].filter(([world]) => !shown.has(world))]);
};

/** The last of `looks` in each world, in the order the worlds first come. */
const byWorld = (looks: ReadonlyArray<AttemptLine>): ReadonlyMap<string, AttemptLine> =>
	new Map(looks.flatMap((look) => (look.world === undefined ? [] : [[look.world, look] as const])));

/**
 * The looks the user can pick for the opening beat, one per world: its last (`lastOffers`), unless
 * the safety checker flagged it or it was drawn from another prompt than `prompt`, the opening's as
 * it reads now. An older look of that world never takes its place: it isn't what the user last saw.
 */
export const offersOf = (
	lines: ReadonlyArray<HistoryLine>,
	prompt: string | undefined,
): ReadonlyArray<AttemptLine> =>
	[...lastOffers(lines).values()].filter((look) => look.flagged !== true && look.prompt === prompt);

/** The opening beat's prompt as it reads now: looks offered from another can't be picked. */
export const openingPrompt = (post: Post) =>
	post.beats?.items.find((beat) => beat.index === 0)?.prompt;

/** The looks offered for the opening that wait for the user's pick: none once they picked one. */
export const looksWaiting = (
	post: Post,
	lines: ReadonlyArray<HistoryLine>,
): ReadonlyArray<AttemptLine> =>
	post.lookPicked === undefined ? offersOf(lines, openingPrompt(post)) : [];

/**
 * Whether an attempt is chosen with world pick, not judged as one of its beat's: an offer drew it,
 * or it waits among the looks, whichever command drew it.
 */
export const isLook = (
	post: Post,
	lines: ReadonlyArray<HistoryLine>,
): ((attempt: AttemptLine) => boolean) => {
	const waiting = new Set(looksWaiting(post, lines).map((look) => look.id));
	return (attempt) => attempt.offered === true || waiting.has(attempt.id);
};

/**
 * The images made for a beat of `post` that wait for the user's verdict: nobody judged them, the
 * beat doesn't show them, and they aren't looks. The review page lists these.
 */
export const imagesToJudge = (
	post: Post,
	lines: ReadonlyArray<HistoryLine>,
): ((beat: Beat) => ReadonlyArray<AttemptLine>) => {
	const verdicts = verdictsOf(lines);
	const pickedAsLook = isLook(post, lines);
	const waiting = attemptsOf(lines).filter(
		(attempt) => attempt.job === "image" && !verdicts.has(attempt.id) && !pickedAsLook(attempt),
	);
	return (beat) =>
		waiting.filter(({ beat: of, id }) => of === beat.index && id !== beat.image?.attempt);
};

/** `post` moved to a look's world, as a pick leaves it: the opening gives up a world of its own. */
export const inWorldOf = (post: Post, world: WorldName): Post =>
	mapBeats({ ...post, world }, (beat) => {
		if (beat.index !== 0) return beat;
		const { world: _, ...rest } = beat;
		return rest;
	});

/** Whether any image was tried beside a beat's own (`image generate --try`). */
export const hasTries = (lines: ReadonlyArray<HistoryLine>): boolean =>
	attemptsOf(lines).some((attempt) => attempt.tried === true && attempt.offered !== true);

/** Each attempt's latest verdict, by id. Lines merged from two machines are ordered by time. */
export const verdictsOf = (lines: ReadonlyArray<HistoryLine>): ReadonlyMap<string, VerdictLine> => {
	const latest = new Map<string, VerdictLine>();
	for (const line of lines) {
		if (line.type !== "verdict") continue;
		const before = latest.get(line.attempt);
		if (before === undefined || before.at <= line.at) latest.set(line.attempt, line);
	}
	return latest;
};

/** The user approved the post's draft, or went on to finish or publish it. */
const delivered = (post: Post): boolean =>
	currentReview(post)?.decision === "approve" ||
	post.final !== undefined ||
	(post.published?.length ?? 0) > 0;

/**
 * The attempts the post shows now, by id: each beat's image and AI clip, and its AI voice-over or
 * music. Images made before history have none.
 */
export const currentIds = (post: Post): ReadonlySet<string> =>
	new Set([
		...(post.beats?.items ?? []).flatMap((beat) => [
			...(beat.image?.attempt === undefined ? [] : [beat.image.attempt]),
			...(beat.clip?.ai === undefined ? [] : [beat.clip.ai.attempt]),
		]),
		...(post.audio?.attempt === undefined ? [] : [post.audio.attempt]),
		...(post.music?.attempt === undefined ? [] : [post.music.attempt]),
	]);

/**
 * The attempts the user kept: the ones they picked, and the images of a post they approved,
 * finished or published. A pick the user later rejected isn't kept.
 */
export const keptIds = (lines: ReadonlyArray<HistoryLine>, post: Post): ReadonlySet<string> => {
	const verdicts = verdictsOf(lines);
	const kept = new Set<string>();
	for (const [id, verdict] of verdicts) {
		if (verdict.verdict === "kept") kept.add(id);
	}
	if (delivered(post)) {
		for (const id of currentIds(post)) {
			if (verdicts.get(id)?.verdict !== "rejected") kept.add(id);
		}
	}
	return kept;
};

/** What a report groups attempts by: the model that made them, or the world they were made in. */
export type RecordsBy = "model" | "world";

/** One job and model's, or one world's, record across the posts a report reads. */
export interface AttemptRecord {
	readonly job: AttemptJob;
	/** With `by: model`. */
	readonly model?: string;
	/** With `by: world`: the world, `none` for an image made in none. */
	readonly world?: string;
	readonly attempts: number;
	readonly kept: number;
	/** The sum of the costs that are known. */
	readonly spentUsd: number;
	/** Attempts made before history was kept, whose cost isn't known. */
	readonly unknownCost: number;
	/** Attempts paid through the user's own plan elsewhere, outside the caps; absent when none. */
	readonly billedByPlan?: number;
}

/** One post's history, as a report reads it. */
export interface PostHistory {
	readonly post: Post;
	readonly lines: ReadonlyArray<HistoryLine>;
}

/**
 * Attempts, kept attempts and spending per job and model, or per world for images, across
 * `posts`. With `experiment`, only the attempts tagged with it count.
 */
export const recordsBy = (
	by: RecordsBy,
	posts: ReadonlyArray<PostHistory>,
	experiment?: string,
): ReadonlyArray<AttemptRecord> => {
	const records = new Map<string, AttemptRecord>();
	for (const { post, lines } of posts) {
		const kept = keptIds(lines, post);
		for (const attempt of attemptsOf(lines)) {
			// A fork's copy counts on the post that paid for it, once.
			if (attempt.from !== undefined) continue;
			if (experiment !== undefined && attempt.experiment !== experiment) continue;
			// Only images are made in a world.
			if (by === "world" && attempt.job !== "image") continue;
			const group = by === "model" ? { model: attempt.model } : { world: attempt.world ?? "none" };
			const key = `${attempt.job}\u0000${group.model ?? group.world}`;
			const record = records.get(key) ?? {
				job: attempt.job,
				...group,
				attempts: 0,
				kept: 0,
				spentUsd: 0,
				unknownCost: 0,
			};
			const byPlan = attempt.billed === "subscription";
			records.set(key, {
				...record,
				attempts: record.attempts + 1,
				kept: record.kept + (kept.has(attempt.id) ? 1 : 0),
				spentUsd: record.spentUsd + (attempt.usd ?? 0),
				// A plan's cost isn't per image, so it isn't an unknown cost either.
				unknownCost: record.unknownCost + (attempt.usd === undefined && !byPlan ? 1 : 0),
				...(byPlan ? { billedByPlan: (record.billedByPlan ?? 0) + 1 } : {}),
			});
		}
	}
	const groupName = (record: AttemptRecord) => record.model ?? record.world ?? "";
	return [...records.values()].sort(
		(a, b) => a.job.localeCompare(b.job) || groupName(a).localeCompare(groupName(b)),
	);
};
