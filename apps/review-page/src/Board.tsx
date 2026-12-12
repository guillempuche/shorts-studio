// A post's board: its beats in order, each with its picture, its words, a way to play the draft
// from it, and the box that belongs to it now: its image prompt while the script waits, a note
// once there's a draft. A note is saved the moment the user saves it, on that beat. creative-modes
// adds rows to each tile (moment, motion, world, attempts) without changing the card around it.

import { useState } from "react";
import { saveDraftNote } from "./api.ts";
import { type BoardBeat, clock, noteMoment, type PostView } from "./model.ts";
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
			<ol className="board" aria-label={`Beats of ${post.title ?? post.slug}`}>
				{post.board.map((beat) => {
					const frames = beat.frames;
					const save =
						draftHash === undefined || post.archived || frames === undefined
							? undefined
							: (text: string) =>
									saveDraftNote(post.slug, noteMoment(frames, pausedFrame()), text, draftHash).then(
										onSaved,
									);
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
						/>
					);
				})}
			</ol>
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
}

function BeatTile({ slug, beat, current, prompt, onPrompt, playFrom, notes, save }: TileProps) {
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
						loading="lazy"
						decoding="async"
					/>
				)}
				<figcaption>
					<span className="tile-number">Beat {beat.beat}</span> {beat.text}
				</figcaption>
			</figure>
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
