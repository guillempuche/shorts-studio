// A post's board: its beats in order, each with its picture, its words, a way to play the draft
// from it, and the box that belongs to it now: its image prompt while the script waits, a note
// once there's a draft. A note is saved the moment the user saves it, on that beat. creative-modes
// adds rows to each tile (moment, motion, world, attempts) without changing the card around it.

import type { BoardBeat, PostView } from "@shorts-studio/review-contract";
import { Fragment, useState } from "react";
import { saveDraftNote } from "./api.ts";
import { cropStyle } from "./crop.ts";
import { clock, noteMoment } from "./model.ts";
import { TextField } from "./TextField.tsx";

type DraftNote = PostView["notes"]["draft"][number];

/** The id of a beat's note box, which N moves the focus to. */
export const noteBoxId = (slug: string, beat: number) => `note-${slug}-${beat}`;

interface Props {
	readonly post: PostView;
	/** The beat on screen in the draft, marked as the current one. */
	readonly current: number | undefined;
	/** The prompts as the user edited them, while the script waits for approval. */
	readonly prompts: Readonly<Record<number, string>> | undefined;
	readonly onPrompt: ((beat: number, prompt: string) => void) | undefined;
	readonly playFrom: ((frame: number) => void) | undefined;
	/** The frame the draft is paused on, if it is: a note on that beat is placed there. */
	readonly pausedFrame: () => number | undefined;
	/** A note was saved: the post is read again to list it. */
	readonly onSaved: () => void;
}

export function Board({ post, current, prompts, onPrompt, playFrom, pausedFrame, onSaved }: Props) {
	if (post.board.length === 0)
		return <p className="muted">No beats yet: they come with the script's beat plan.</p>;
	const draftHash = post.draft?.hash;
	// A draft from before drafts recorded their beats can't place a note on one.
	const placeable = post.board.every((beat) => beat.frames !== undefined);
	return (
		<>
			{draftHash !== undefined && !placeable && (
				<p className="muted">
					This draft doesn't say where its beats are, so notes can't be placed on one: the agent's
					next render records them.
				</p>
			)}
			<ol
				className="board"
				aria-label={`Beats of ${post.title ?? post.slug}`}
				// On a phone it scrolls sideways: with no box or button inside, the keyboard needs a tab stop.
				tabIndex={onPrompt === undefined && draftHash === undefined ? 0 : undefined}
			>
				{post.board.map((beat) => {
					const frames = beat.frames;
					const save =
						draftHash === undefined || post.archived || frames === undefined
							? undefined
							: (text: string) =>
									saveDraftNote(post.slug, {
										seconds: noteMoment(frames, pausedFrame()),
										text,
										draftHash,
									}).then(onSaved);
					return (
						<BeatTile
							key={beat.beat}
							slug={post.slug}
							beat={beat}
							current={beat.beat === current}
							prompt={prompts?.[beat.beat] ?? beat.prompt ?? ""}
							onPrompt={onPrompt}
							playFrom={frames === undefined ? undefined : playFrom}
							notes={post.notes.draft.filter((note) => note.beat === beat.beat)}
							save={save}
							plain={post.mode === "storyteller"}
						/>
					);
				})}
			</ol>
		</>
	);
}

/**
 * How the beat is made: its moment and motion, its look, who it shows, whether it carries on
 * from the beat before, the pictures that go with it, and every image made for it. The words come
 * from the server, plain on a storyteller post.
 */
function Made({ slug, beat }: { readonly slug: string; readonly beat: BoardBeat }) {
	const rows: ReadonlyArray<readonly [string, string | undefined]> = [
		["Story", beat.moment],
		["Movement", beat.motion],
		["Look", beat.world],
		["Shows", beat.characters.length === 0 ? undefined : beat.characters.join(", ")],
		["Carries on", beat.continues],
	];
	return (
		<>
			<dl className="tile-made">
				{rows.map(([label, value]) =>
					value === undefined ? null : (
						<Fragment key={label}>
							<dt>{label}</dt>
							<dd>{value}</dd>
						</Fragment>
					),
				)}
			</dl>
			{beat.pictures.length > 0 && (
				<ul className="tile-attempts" aria-label={`Pictures sent with beat ${beat.beat}`}>
					{beat.pictures.map((picture) => (
						<li key={`${picture.kind} ${picture.name} ${picture.hash}`}>
							<img
								src={`pictures/${picture.kind}/${picture.name}/${picture.hash}`}
								alt={picture.kind === "character" ? picture.name : `The look ${picture.name}`}
								width={40}
								height={71}
								loading="lazy"
								decoding="async"
							/>
						</li>
					))}
				</ul>
			)}
			{/* One image is the one the tile shows: a list helps only once there are others to compare. */}
			{beat.attempts.length > 1 && (
				<ul className="tile-attempts" aria-label={`Images made for beat ${beat.beat}`}>
					{beat.attempts.map((attempt, i) => (
						<li key={attempt.id} aria-current={attempt.current ? "true" : undefined}>
							<img
								style={cropStyle(attempt.focus)}
								src={`files/${slug}/attempts/${attempt.id}`}
								alt={[
									`Image ${i + 1}`,
									attempt.current ? "shown now" : undefined,
									attempt.world,
									attempt.model,
									attempt.cost,
								]
									.filter((part) => part !== undefined)
									.join(", ")}
								width={40}
								height={71}
								loading="lazy"
								decoding="async"
							/>
						</li>
					))}
				</ul>
			)}
		</>
	);
}

interface TileProps {
	readonly slug: string;
	readonly beat: BoardBeat;
	readonly current: boolean;
	readonly prompt: string;
	readonly onPrompt: ((beat: number, prompt: string) => void) | undefined;
	readonly playFrom: ((frame: number) => void) | undefined;
	readonly notes: ReadonlyArray<DraftNote>;
	/** Saves a note on this beat; none before there's a draft that says where the beat is. */
	readonly save: ((text: string) => Promise<void>) | undefined;
	/** A storyteller post: the copy button speaks plain words. */
	readonly plain: boolean;
}

function BeatTile({
	slug,
	beat,
	current,
	prompt,
	onPrompt,
	playFrom,
	notes,
	save,
	plain,
}: TileProps) {
	const [note, setNote] = useState("");
	const [status, setStatus] = useState("");
	const frames = beat.frames;

	const submit = async () => {
		if (save === undefined || !note.trim()) return;
		try {
			await save(note);
			setNote("");
			setStatus("Saved: the review takes it in.");
		} catch (error) {
			// The text stays, so a note refused because the draft changed can be saved on the new one.
			setStatus(error instanceof Error ? error.message : String(error));
		}
	};

	return (
		<li className="tile" aria-current={current ? "true" : undefined}>
			<figure className="tile-picture">
				{beat.picture === undefined ? (
					<div className="tile-empty">No picture yet</div>
				) : (
					<img
						src={`files/${slug}/beats/${beat.beat}?h=${encodeURIComponent(beat.picture)}`}
						// What the picture shows, from its prompt: its caption already reads the beat's words.
						alt={beat.prompt ?? ""}
						width={135}
						height={240}
						style={cropStyle(beat.focus)}
						loading="lazy"
						decoding="async"
					/>
				)}
				<figcaption>
					<span className="tile-number">Beat {beat.beat}</span> {beat.text}
				</figcaption>
			</figure>
			<Made slug={slug} beat={beat} />
			{beat.midjourney !== undefined && (
				<CopyLine beat={beat.beat} line={beat.midjourney} plain={plain} />
			)}
			{playFrom !== undefined && frames !== undefined && (
				<button type="button" className="quiet" onClick={() => playFrom(frames.first)}>
					Play from here<span className="visually-hidden">: beat {beat.beat}</span>
				</button>
			)}
			{onPrompt !== undefined && (
				<TextField
					label={`Beat ${beat.beat}'s image prompt`}
					rows={3}
					value={prompt}
					onChange={(value) => onPrompt(beat.beat, value)}
				/>
			)}
			{notes.length > 0 && (
				<ul className="notes" aria-label={`Notes on beat ${beat.beat}`}>
					{notes.map((n) => (
						<li key={n.id}>
							<span className="muted">{clock(n.frame)}</span> {n.text}
						</li>
					))}
				</ul>
			)}
			{save !== undefined && (
				<div className="note-box">
					<TextField
						id={noteBoxId(slug, beat.beat)}
						label={`Note on beat ${beat.beat}`}
						rows={2}
						value={note}
						onChange={setNote}
						hint="Enter saves it; Shift+Enter starts a new line."
						onKeyDown={(event) => {
							if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
								event.preventDefault();
								void submit();
							}
						}}
					/>
					{/* aria-disabled, not disabled: saving empties the box, and a disabled button would drop
					    the focus of the user who just pressed it. submit ignores an empty note. */}
					<button type="button" onClick={() => void submit()} aria-disabled={!note.trim()}>
						Save note<span className="visually-hidden"> on beat {beat.beat}</span>
					</button>
					<p className="status" role="status">
						{status}
					</p>
				</div>
			)}
		</li>
	);
}

/**
 * The beat's line for Midjourney, to paste into its own app with the pictures shown above. It
 * only copies: the user makes the picture there. Where the clipboard is refused, the line is shown
 * to select by hand.
 */
function CopyLine({
	beat,
	line,
	plain,
}: {
	readonly beat: number;
	readonly line: string;
	readonly plain: boolean;
}) {
	const [status, setStatus] = useState("");
	const [lineShown, setLineShown] = useState(false);
	const copy = async () => {
		try {
			await navigator.clipboard.writeText(line);
			setStatus("Copied: paste it into Midjourney.");
		} catch {
			setLineShown(true);
			setStatus("Select the line and copy it.");
		}
	};
	return (
		<div className="copy-line">
			<button type="button" className="quiet" onClick={() => void copy()}>
				{plain ? "Copy the picture's description" : "Copy for Midjourney"}
				<span className="visually-hidden">: beat {beat}</span>
			</button>
			{lineShown && <code className="copy-line-text">{line}</code>}
			<p className="status" role="status">
				{status}
			</p>
		</div>
	);
}
