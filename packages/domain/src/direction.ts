// Story direction: how long beats hold, how images move and how captions read, by story moment.
//
// Every number shorts-studio uses for these lives here. The evidence for each, and how strong
// it is, is in docs/research/. How an agent picks moments is in the story-direction skill. Most
// numbers are well-supported starting points, not values proven best for 60-second shorts.

import { Number as N, Schema } from "effect";
import type { CopyPlatform } from "./copy.ts";

export const Moment = Schema.Literals([
	"hook",
	"setup",
	"tension",
	"twist",
	"vulnerable",
	"payoff",
	"cta",
]);
export type Moment = typeof Moment.Type;

export const MotionType = Schema.Literals([
	"hold",
	"push-slow",
	"push-punch",
	"pull-back",
	"pan-right",
	"pan-left",
	"drift-up",
	"drift-down",
]);
export type MotionType = typeof MotionType.Type;

// --- Pacing (docs/research/pacing.md) -------------------------------------------------------

export interface LengthRange {
	readonly minSec: number;
	readonly maxSec: number;
}

/**
 * Beat length per moment. Short in the hook, long in setup and vulnerable moments, shorter
 * through tension (the climax of film pacing), a long hold for the payoff and the CTA.
 */
export const BEAT_LENGTH: Readonly<Record<Moment, LengthRange>> = {
	hook: { minSec: 0.8, maxSec: 1.5 },
	setup: { minSec: 2.5, maxSec: 4 },
	tension: { minSec: 0.8, maxSec: 2 },
	twist: { minSec: 1.5, maxSec: 4 },
	vulnerable: { minSec: 4, maxSec: 6 },
	payoff: { minSec: 2, maxSec: 3 },
	cta: { minSec: 2, maxSec: 6 },
};

/** Beats with no moment yet: the phrase length `beat plan` cuts to. */
export const DEFAULT_BEAT_LENGTH: LengthRange = { minSec: 1.5, maxSec: 3 };

// --- Frame ---------------------------------------------------------------------------------

/** Every draft and clip: vertical 1080×1920 at 30 frames per second. */
export const FRAME = { width: 1080, height: 1920, fps: 30 } as const;

/**
 * Images are made about 25% larger than the frame, in multiples of 16, so motion never reaches
 * an edge or needs upscaling past the image (docs/research/motion.md).
 */
export const IMAGE_SIZE = { width: 1344, height: 2400 } as const;

/**
 * The frame a time falls on: round(t·fps). Beats, captions, highlighted words and the hook all
 * start and end on frames counted this way, whichever renderer draws them.
 */
export const frameOf = (seconds: number): number => Math.round(seconds * FRAME.fps);

/**
 * How many frames a beat gets: round(end·fps) − round(start·fps). Counting from absolute times
 * means rounding errors never add up, so the pictures stay in sync with the audio.
 */
export const framesOf = (beat: { readonly start: number; readonly end: number }): number =>
	Math.max(1, frameOf(beat.end) - frameOf(beat.start));

// --- A world's look in the draft -----------------------------------------------------------

/** How much faster or slower a world's beats move than their moments: 0.5 is half the speed. */
export const MOTION_SPEED = { minimum: 0.5, maximum: 2 } as const;

export const Grade = Schema.Literals(["neutral", "warm-film", "cool", "faded", "mono"]);
export type Grade = typeof Grade.Type;
export const Grain = Schema.Literals(["fine", "heavy"]);
export type Grain = typeof Grain.Type;
export const Glow = Schema.Literals(["soft", "strong"]);
export type Glow = typeof Glow.Type;
/** How a beat is cut into from the beat before it. */
export const Cut = Schema.Literals(["hard", "crossfade", "dip-white"]);
export type Cut = typeof Cut.Type;

/**
 * What a grade does: `eq`'s contrast and saturation, then `lutyuv`'s chroma offsets and a luma
 * scale and lift. All in yuv, so ffmpeg never converts the frame to RGB and back.
 */
export interface GradeNumbers {
	readonly contrast?: number;
	readonly saturation?: number;
	/** Added to the blue-difference chroma: below 0 warms, above cools. */
	readonly u?: number;
	/** Added to the red-difference chroma: above 0 warms, below cools. */
	readonly v?: number;
	readonly lumaScale?: number;
	readonly lumaLift?: number;
}

/** The numbers behind each grade, grain, glow and cut, picked on sample frames. */
export const DRAFT_LOOK: {
	readonly grades: Readonly<Record<Grade, GradeNumbers>>;
	/** Luma noise strength (0–100), and one fixed seed, so a draft renders the same twice. */
	readonly grain: Readonly<Record<Grain, number>> & { readonly seed: number };
	/** A blurred copy screened over the luma at `opacity`. */
	readonly glow: Readonly<Record<Glow, { readonly sigma: number; readonly opacity: number }>>;
	/** A crossfade's length: it starts on the incoming beat's first frame. */
	readonly crossfadeFrames: number;
	/** A dip's frames on each side: the outgoing beat's last, then the incoming beat's first. */
	readonly dipFrames: number;
} = {
	grades: {
		neutral: {},
		"warm-film": { contrast: 1.04, saturation: 0.92, u: -5, v: 7 },
		cool: { saturation: 0.9, u: 9, v: -5 },
		/** Blacks lifted to 22 and whites pulled in, as an old print fades. */
		faded: { saturation: 0.75, lumaScale: 0.84, lumaLift: 22 },
		mono: { contrast: 1.06, saturation: 0 },
	},
	grain: { fine: 8, heavy: 14, seed: 7 },
	glow: { soft: { sigma: 18, opacity: 0.25 }, strong: { sigma: 30, opacity: 0.45 } },
	crossfadeFrames: 9,
	dipFrames: 5,
};

// --- Motion (docs/research/motion.md) ------------------------------------------------------

export const Motion = Schema.Struct({
	type: MotionType,
	/** Zoom or travel speed, percent of the frame per second (calm 1–2.5, neutral 3–4). */
	ratePctPerSec: Schema.Finite,
	/** A world's motion speed, times the rate and travel; absent for 1, so older drafts keep theirs. */
	speed: Schema.optionalKey(Schema.Finite),
});
export type Motion = typeof Motion.Type;

/** Motion per moment; a beat's own `motion` replaces the type, keeping the moment's rate. */
export const MOTION_BY_MOMENT: Readonly<Record<Moment, Motion>> = {
	hook: { type: "push-punch", ratePctPerSec: 0 },
	setup: { type: "push-slow", ratePctPerSec: 2.5 },
	tension: { type: "push-slow", ratePctPerSec: 4 },
	twist: { type: "push-punch", ratePctPerSec: 0 },
	vulnerable: { type: "push-slow", ratePctPerSec: 1 },
	payoff: { type: "pull-back", ratePctPerSec: 3 },
	cta: { type: "drift-up", ratePctPerSec: 3 },
};

export const DEFAULT_MOTION: Motion = { type: "push-slow", ratePctPerSec: 2.5 };

/**
 * How a beat's frames are finished: its world's grade, grain and glow. Absent when there's none,
 * and never `neutral`, which draws nothing.
 */
export const Finish = Schema.Struct({
	grade: Schema.optionalKey(Grade),
	grain: Schema.optionalKey(Grain),
	glow: Schema.optionalKey(Glow),
});
export type Finish = typeof Finish.Type;

/** What any beat of a video may carry from its world: its finish, and how it's cut into. */
const WorldLook = {
	finish: Schema.optionalKey(Finish),
	/** Absent for a hard cut. */
	cut: Schema.optionalKey(Cut),
};

/** One still in a video: when it shows, which image (relative to the post folder), how it moves. */
export const ImageBeat = Schema.Struct({
	start: Schema.Finite,
	end: Schema.Finite,
	image: Schema.String,
	motion: Motion,
	...WorldLook,
});
export type ImageBeat = typeof ImageBeat.Type;

/** Upper bound on any zoom over one beat: more and stills look fake or soft. */
export const MAX_ZOOM = 0.15;
/** A punch-in reaches its zoom this fast, then holds. */
export const PUNCH = { zoom: 0.12, seconds: 0.45 } as const;
/** Zoom while panning or drifting, which sets how far the view can travel. */
export const TRAVEL_ZOOM = { pan: 0.08, drift: 0.06 } as const;

/** A value that goes from `from` to `to` over a beat. */
export interface Travel {
	readonly from: number;
	readonly to: number;
}

/**
 * The numbers behind one beat's motion. `zoom` is 1 for the whole image; x and y are where the
 * view sits within the room the zoom leaves, 0 at the left or top edge, 0.5 centred, 1 at the
 * right or bottom. `ease` says how the zoom moves: evenly over the beat, a punch-in that arrives
 * after `punchFrames` and holds, or not at all.
 */
export interface MotionCurve {
	readonly zoom: Travel & { readonly ease: "linear" | "punch" | "none" };
	readonly punchFrames: number;
	readonly x: Travel;
	readonly y: Travel;
}

const CENTRED: Travel = { from: 0.5, to: 0.5 };
/** Where pans and drifts start and end: never quite at the edge. */
const NEAR = { start: 0.15, end: 0.85 } as const;

/**
 * A pan or drift's travel at `speed`: around the centre, clamped to `NEAR`. At 1 or faster it goes
 * from one `NEAR` edge to the other, as pans always did.
 */
const travelAt = (speed: number): Travel => {
	// NEAR itself at 1 and faster: worked out, 0.5 − 0.35 is 0.15000000000000002 and would change
	// every pan's ffmpeg arguments.
	if (speed >= 1) return { from: NEAR.start, to: NEAR.end };
	const half = ((NEAR.end - NEAR.start) / 2) * speed;
	return { from: 0.5 - half, to: 0.5 + half };
};

/**
 * A beat's motion as numbers. Push and pull zoom further the longer the beat, up to `MAX_ZOOM`.
 * A world's speed scales the rate and the travel before either is clamped.
 */
export const motionCurve = (motion: Motion, frames: number): MotionCurve => {
	const speed = motion.speed ?? 1;
	const zoomTravel = Math.min(
		MAX_ZOOM,
		((motion.ratePctPerSec * speed) / 100) * (frames / FRAME.fps),
	);
	const punchFrames = Math.max(1, Math.round(PUNCH.seconds * FRAME.fps));
	const still = (zoom: number) => ({ from: zoom, to: zoom, ease: "none" as const });
	const travel = travelAt(speed);
	const rightOrDown = { from: travel.from, to: travel.to };
	const leftOrUp = { from: travel.to, to: travel.from };
	const curve = (zoom: MotionCurve["zoom"], x = CENTRED, y = CENTRED): MotionCurve => ({
		zoom,
		punchFrames,
		x,
		y,
	});
	switch (motion.type) {
		case "hold":
			return curve(still(1));
		case "push-slow":
			return curve({ from: 1, to: 1 + zoomTravel, ease: "linear" });
		case "pull-back":
			return curve({ from: 1 + zoomTravel, to: 1, ease: "linear" });
		case "push-punch":
			return curve({ from: 1, to: 1 + PUNCH.zoom, ease: "punch" });
		case "pan-right":
			return curve(still(1 + TRAVEL_ZOOM.pan), rightOrDown);
		case "pan-left":
			return curve(still(1 + TRAVEL_ZOOM.pan), leftOrUp);
		case "drift-up":
			return curve(still(1 + TRAVEL_ZOOM.drift), CENTRED, leftOrUp);
		case "drift-down":
			return curve(still(1 + TRAVEL_ZOOM.drift), CENTRED, rightOrDown);
	}
};

/** How far through a beat of `frames` frame `frame` is: 0 on the first, 1 on the last. */
export const progressAt = (frame: number, frames: number): number =>
	frame / Math.max(1, frames - 1);

const along = (travel: Travel, progress: number): number =>
	travel.from + (travel.to - travel.from) * progress;

/**
 * A beat's zoom and view on frame `frame` (0 = its first) of its `frames`. Every renderer moves
 * beats this way, so changing renderer never changes the motion.
 */
export const motionAt = (
	motion: Motion,
	frame: number,
	frames: number,
): { readonly zoom: number; readonly x: number; readonly y: number } => {
	const curve = motionCurve(motion, frames);
	const progress = progressAt(frame, frames);
	const zoomProgress =
		curve.zoom.ease === "punch" ? Math.min(frame / curve.punchFrames, 1) : progress;
	return {
		zoom: along(curve.zoom, zoomProgress),
		x: along(curve.x, progress),
		y: along(curve.y, progress),
	};
};

/**
 * A beat's motion: its moment's, or the default without one. An override keeps that rate, except
 * a punch-in's 0 (its zoom is fixed), which would leave the new type still: it takes the default's.
 * A world's `speed` is kept with it, except 1, which moves as no speed does.
 */
export const motionOf = (
	moment: Moment | undefined,
	override: MotionType | undefined,
	speed: number | undefined = undefined,
): Motion => {
	const base = moment === undefined ? DEFAULT_MOTION : MOTION_BY_MOMENT[moment];
	const motion =
		override === undefined
			? base
			: {
					type: override,
					ratePctPerSec: base.ratePctPerSec > 0 ? base.ratePctPerSec : DEFAULT_MOTION.ratePctPerSec,
				};
	return speed === undefined || speed === 1 ? motion : { ...motion, speed };
};

// --- Captions (docs/research/captions.md) --------------------------------------------------

export const CAPTION_LIMITS = {
	maxWords: 4,
	/** Two lines of about 25 characters in a vertical frame. */
	maxChars: 42,
	/** Reading speed cap (Netflix's children's rate, the stricter of the standards). */
	maxCharsPerSec: 17,
	minSec: 0.8,
	maxSec: 1.6,
	/** A pause this long between words ends a caption. */
	pauseSec: 0.3,
} as const;

/**
 * Where text sits in a 1080×1920 frame, clear of every platform's interface: Reels keeps the
 * bottom 672 px and top 269 px, Shorts about 380 px top, and buttons take ~140 px on the right.
 */
export const CAPTION_LAYOUT = {
	/** Distance from the bottom to the caption block's bottom edge (block ends near y≈1160). */
	marginBottom: 760,
	marginLeft: 90,
	marginRight: 140,
	fontSize: 80,
} as const;

export const HOOK_LAYOUT = {
	/** Distance from the top to the hook title, below the top interface zone. */
	marginTop: 420,
	fontSize: 96,
	minSec: 2,
	maxSec: 3,
	/** Reading time per word, the BBC rule of thumb. */
	secPerWord: 0.3,
	/**
	 * Time to notice the title before reading it, added to its reading time. An estimate with no
	 * source in docs/research yet; with the 2–3 s clamp it only lengthens hooks of 4–6 words.
	 */
	noticeSec: 1,
	/** A hook short enough to read in its 2–3 seconds, and long enough to say something. */
	minWords: 3,
	maxWords: 7,
} as const;

/**
 * How text enters when Takumi draws it; ASS shows it at once. Both are a few frames, short
 * enough that the words are readable from their first spoken frame.
 */
export const TEXT_MOTION = {
	/** A caption grows to full size from this scale over its first frames. */
	popIn: { frames: 4, fromScale: 0.85 },
	/** The hook fades in while sliding down this many pixels into place. */
	hookSlideIn: { frames: 8, distance: 40 },
} as const;

/**
 * A cut this close to a caption's start or end, while the caption shows across it, makes the
 * picture change just as the words appear or go: `draft check` reports it.
 */
export const CUT_MARGIN_SEC = 0.3;

// --- Previews ----------------------------------------------------------------------------------

/**
 * Preview pictures, kept small so an agent can look at them often. A sheet stays within about
 * 1.15 megapixels, the most Claude's API takes before scaling a picture down again, so its
 * captions stay readable; 12 cells of 9:16 fit in 6 × 2.
 */
export const PREVIEW = {
	width: 540,
	sheet: {
		cells: 12,
		columns: 6,
		maxPixels: 1_150_000,
		maxSide: 1568,
		/** The strip under each cell, and the size of its text: big enough to read at full detail. */
		label: 28,
		labelText: 17,
		gap: 4,
	},
	/** JPEG quality of the small pictures; `--full` writes PNG. */
	jpegQuality: 90,
} as const;

// --- The brand's look (brand.json `look`; docs/research/captions.md) ----------------------

/**
 * The look when brand.json doesn't set it: the shipped Inter, white text with a yellow highlight
 * (the karaoke colour captions have always had), and the caption size above.
 */
export const DEFAULT_LOOK = {
	fonts: { captions: "Inter", titles: "Inter", body: "Inter" },
	colours: {
		text: "#ffffffff",
		accent: "#ffff00ff",
		/** Behind `boxed` text. */
		background: "#000000cc",
		/** The dark gradient behind text over a photo. */
		scrim: "#000000b3",
	},
	textSize: CAPTION_LAYOUT.fontSize,
	cornerRadius: 24,
	captionLayout: "bold-outline",
	coverLayout: "cover-hook",
} as const;

/** Bounds that keep any layout's text inside the frame. */
export const LOOK_LIMITS = {
	textSize: { minimum: 32, maximum: 160 },
	cornerRadius: { minimum: 0, maximum: 120 },
} as const;

/**
 * Slide and cover text, checked before anything is drawn: the character limits matter for
 * languages written without spaces. Starting values (carousel).
 */
export const TEXT_LIMITS = {
	title: { maxWords: 8, maxChars: 60 },
	body: { maxWords: 25, maxChars: 180 },
} as const;

/** Picture sizes slides and covers are drawn at: TikTok 9:16, Instagram 4:5 and 3:4. */
export const SLIDE_SIZES = [
	{ width: 1080, height: 1920 },
	{ width: 1080, height: 1350 },
	{ width: 1080, height: 1440 },
] as const;

// --- Carousels (docs/research/carousels.md) ------------------------------------------------

/** How many slides a carousel has: enough to tell a story, few enough to swipe to the end. */
export const CAROUSEL_LENGTH = { minimum: 5, maximum: 10 } as const;

/**
 * Pixels from each edge, on a 1080-wide slide, that an app covers with its own buttons and text.
 * Text there is a warning, never a refusal: the brand may choose to put it there. Instagram puts
 * nothing over a feed carousel's picture (its dots sit below it); TikTok's numbers are its 9:16
 * ad template's, the only ones it publishes.
 */
export const SAFE_AREAS = {
	tiktok: { top: 240, bottom: 660, left: 120, right: 120 },
	instagram: { top: 0, bottom: 0, left: 0, right: 0 },
} as const;

// --- Covers (docs/research/covers.md) ------------------------------------------------------

/**
 * A cover is drawn at the video's size. Instagram's profile grid shows its centred 3:4, so the
 * hook must lie in the 1080×1440 band; TikTok's grid seems to cut the same band.
 */
export const COVER = {
	size: { width: 1080, height: 1920 },
	grid: { width: 1080, height: 1440 },
} as const;

/** How long the hook title stays: enough to read it, within the first 3 seconds. */
export const hookDuration = (title: string): number => {
	const words = title.trim().split(/\s+/).filter(Boolean).length;
	return N.clamp(words * HOOK_LAYOUT.secPerWord + HOOK_LAYOUT.noticeSec, {
		minimum: HOOK_LAYOUT.minSec,
		maximum: HOOK_LAYOUT.maxSec,
	});
};

// --- Platform length (docs/research/platform-length.md) -----------------------------------

/**
 * How long a post may run on each platform, and what happens past it: YouTube no longer counts a
 * vertical video as a Short, Instagram stops recommending a Reel to new audiences, and TikTok's
 * app records no longer. Only warnings: the platforms change these without notice. `checked` is
 * the day each was read on the platform's own help page.
 */
export const LengthMeaning = Schema.Literals(["short", "reach", "record"]);
export type LengthMeaning = typeof LengthMeaning.Type;

interface PlatformLength {
	readonly maxSec: number;
	/** What going past it costs: not a Short, no reach to new audiences, or no recording. */
	readonly means: LengthMeaning;
	readonly source: string;
	/** The day it was read on the platform's help page, as YYYY-MM-DD. */
	readonly checked: string;
}

export const PLATFORM_LENGTH = {
	youtube: {
		maxSec: 180,
		means: "short",
		source: "https://support.google.com/youtube/answer/10059070",
		checked: "2026-12-06",
	},
	instagram: {
		maxSec: 180,
		means: "reach",
		source: "https://help.instagram.com/2720958398006062",
		checked: "2026-12-06",
	},
	tiktok: {
		maxSec: 600,
		means: "record",
		source: "https://www.tiktok.com/support/faq_detail?id=7581821547946580492",
		checked: "2026-12-06",
	},
} as const satisfies Readonly<Record<CopyPlatform, PlatformLength>>;

// --- Clips -----------------------------------------------------------------------------------

/** What a clip beat does with the clip's own sound: leave it out, or play it under the audio. */
export const ClipSound = Schema.Literals(["mute", "under"]);
export type ClipSound = typeof ClipSound.Type;

const unit = Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1 }));

/**
 * Where a clip's 1080×1920 crop sits, like a motion's view: 0 at the left or top edge, 0.5
 * centred, 1 at the right or bottom.
 */
export const Focus = Schema.Struct({ x: unit, y: unit });
export type Focus = typeof Focus.Type;

export const CENTRE: Focus = { x: 0.5, y: 0.5 };

/**
 * A voice-over: its loudness and how fast each story moment speaks, against the voice's own pace
 * (`wordsPerMinute`; docs/research/sound.md: faster on hooks, slower on reflective lines).
 */
export const VOICE = {
	/** The joined voice-over's loudness, in LUFS: the mix's target. */
	lufs: -14,
	/** Speed against the voice's own; a moment not named here speaks at its own pace. */
	speedByMoment: { hook: 1.1, tension: 1.05, vulnerable: 0.9 } as Partial<Record<Moment, number>>,
	/** The voices' own pace, for guessing a script's length before it's spoken. */
	wordsPerMinute: 160,
	/** The longest pause a script may ask for, in seconds: longer reads as a mistake. */
	maxPauseSec: 3,
} as const;

/** Music: under a voice, or on its own, and how beats are cut on it (docs/research/sound.md). */
export const MUSIC = {
	/** A track on its own is set to the mix's loudness, in LUFS. */
	lufs: -14,
	/** A bed sits this far under the voice, in LU. */
	underVoiceLu: 12,
	/** How the bed ducks while the voice speaks: an ffmpeg sidechain compressor's settings. */
	duck: { threshold: 0.05, ratio: 4, attackMs: 20, releaseMs: 300 },
	/** A cut lands every so many musical beats, the fewest that make a beat long enough. */
	beatsPerCut: [2, 4, 8],
} as const;

export const CLIP = {
	/** A working copy keeps at most this much after its start: far longer than any beat. */
	maxSec: 60,
	/** A clip's own sound under the post's audio, in dB: there, but never over the voice. */
	underDb: -14,
	/**
	 * How much shorter than its beat an AI clip may come back and still be used, holding its last
	 * frame: models make fixed lengths, and a clip already paid for shouldn't be thrown away over
	 * a few frames.
	 */
	aiShortSec: 0.5,
} as const;

/**
 * One clip in a video: when it shows, its working copy (relative to the post folder, starting at
 * the clip's start), where it's cropped, and its sound. No motion: footage already moves. `hold`
 * keeps the last frame still for the rest of the beat.
 */
export const ClipBeat = Schema.Struct({
	start: Schema.Finite,
	end: Schema.Finite,
	clip: Schema.Struct({
		file: Schema.String,
		focus: Focus,
		sound: ClipSound,
		hold: Schema.Boolean,
	}),
	...WorldLook,
});
export type ClipBeat = typeof ClipBeat.Type;

/** What a beat of a video shows: a moving image or a clip. */
export const RenderBeat = Schema.Union([ImageBeat, ClipBeat]);
export type RenderBeat = typeof RenderBeat.Type;

export const isClipBeat = (beat: RenderBeat): beat is ClipBeat => "clip" in beat;

/**
 * The cut into each beat that can be drawn: none into the first beat, and none into or out of a
 * beat shorter than the cut's window, which would cover a beat before it.
 */
export const cutsOf = (beats: ReadonlyArray<RenderBeat>): ReadonlyArray<Cut | undefined> =>
	beats.map((beat, i) => {
		const before = beats[i - 1];
		if (beat.cut === undefined || beat.cut === "hard" || before === undefined) return undefined;
		// A crossfade draws the outgoing beat on past its end, so only the incoming beat needs the
		// frames; a dip whitens the end of one and the start of the other.
		if (beat.cut === "crossfade") {
			return framesOf(beat) >= DRAFT_LOOK.crossfadeFrames ? beat.cut : undefined;
		}
		const fits = (b: RenderBeat) => framesOf(b) >= DRAFT_LOOK.dipFrames;
		return fits(beat) && fits(before) ? beat.cut : undefined;
	});
