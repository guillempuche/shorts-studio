// A post's draft, playing in its card. A new render loads at the moment the old one showed, paused
// if it was, so the agent rendering again never loses the user's place. The card reads the frame
// on screen from here, to mark the beat playing and to place a note.

import { type Ref, useEffect, useImperativeHandle, useRef } from "react";
import { FPS, frameOf } from "./model.ts";

/** What the card can do with its draft. */
export interface DraftHandle {
	/** Pauses, and gives the frame on screen. */
	readonly pause: () => number;
	/** The frame on screen when paused; undefined while it plays. */
	readonly pausedFrame: () => number | undefined;
	/** Plays from `frame`. */
	readonly playFrom: (frame: number) => void;
}

interface Props {
	readonly slug: string;
	readonly title: string;
	readonly hash: string;
	readonly durationSec: number;
	readonly ref: Ref<DraftHandle>;
	/** Each new frame on screen, as the video plays or seeks. */
	readonly onFrame: (frame: number) => void;
	/** The draft started playing: N then notes this one. */
	readonly onPlay: () => void;
	/** The file changed under the page as it loaded: the post must be read again. */
	readonly onStale: () => void;
}

export function Draft({ slug, title, hash, durationSec, ref, onFrame, onPlay, onStale }: Props) {
	const video = useRef<HTMLVideoElement>(null);
	// The time of the frame on screen, which a paused video's currentTime may not match exactly.
	const mediaTime = useRef(0);
	// Where to put a draft once it loads: the moment the last one showed, kept until one loads.
	const resume = useRef<{ readonly at: number; readonly paused: boolean } | undefined>(undefined);

	/**
	 * The time on screen. A seek while paused may present no new frame (a hidden tab composites
	 * none), leaving mediaTime behind, so it counts only within a frame of where the video stands.
	 */
	const shownTime = () => {
		const v = video.current;
		if (v === null) return 0;
		return v.paused && Math.abs(mediaTime.current - v.currentTime) < 1 / FPS
			? mediaTime.current
			: v.currentTime;
	};
	const shownFrame = () => frameOf(shownTime(), durationSec);

	useImperativeHandle(ref, () => ({
		pause: () => {
			video.current?.pause();
			return shownFrame();
		},
		pausedFrame: () => (video.current?.paused ? shownFrame() : undefined),
		playFrom: (frame) => {
			const v = video.current;
			if (v === null) return;
			v.currentTime = frame / FPS;
			v.play().catch(() => {});
		},
	}));

	useEffect(() => {
		const v = video.current;
		if (v === null || !("requestVideoFrameCallback" in v)) return;
		let id = 0;
		const track: VideoFrameRequestCallback = (_now, meta) => {
			mediaTime.current = meta.mediaTime;
			id = v.requestVideoFrameCallback(track);
		};
		id = v.requestVideoFrameCallback(track);
		return () => v.cancelVideoFrameCallback(id);
	}, []);

	// A new draft keeps the old one's moment: remembered before the address changes.
	const shown = useRef<string | undefined>(undefined);
	if (shown.current !== hash) {
		const v = video.current;
		if (v !== null && resume.current === undefined)
			resume.current = { at: v.currentTime, paused: v.paused };
		shown.current = hash;
	}

	const restore = () => {
		const v = video.current;
		const to = resume.current;
		if (v === null || to === undefined) return;
		v.currentTime = Math.min(to.at, Math.max(0, v.duration - 1 / FPS));
		if (!to.paused) v.play().catch(() => {});
		resume.current = undefined;
	};

	/**
	 * The draft was being replaced as it loaded: the post is read again, and the video loads again,
	 * where it was, whether or not the hash moved on (a render can record the same bytes).
	 */
	const retry = () =>
		setTimeout(() => {
			onStale();
			const v = video.current;
			if (v?.error) {
				resume.current ??= { at: v.currentTime, paused: v.paused };
				v.load();
			}
		}, 1000);

	return (
		// biome-ignore lint/a11y/useMediaCaption: the draft's captions are burned into its picture.
		<video
			ref={video}
			className="draft-video"
			src={`files/${slug}/draft?h=${encodeURIComponent(hash)}`}
			controls
			preload="metadata"
			playsInline
			aria-label={`Draft of ${title}`}
			onLoadedMetadata={restore}
			onTimeUpdate={() => onFrame(shownFrame())}
			onSeeked={() => onFrame(shownFrame())}
			onPause={() => onFrame(shownFrame())}
			onPlay={onPlay}
			onError={retry}
		/>
	);
}
