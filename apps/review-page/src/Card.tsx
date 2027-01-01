// One post as one card: what waits on the user, the draft playing beside a board of its beats, and
// its decisions at the end, so the user looks and decides in one place. A card refreshed by the
// change stream keeps the user's choices, which live above it, and the draft's place.

import type { Checks, InboxEntry, PostView } from "@shorts-studio/review-contract";
import { useEffect, useRef, useState } from "react";
import { getJson } from "./api.ts";
import { Board } from "./Board.tsx";
import {
	AttemptsDecision,
	CarouselDecision,
	DraftDecision,
	LookDecision,
	ScriptAgain,
	ScriptDecision,
} from "./Decisions.tsx";
import { Draft, type DraftHandle } from "./Draft.tsx";
import { beatAt, type Choice, type Choices, entryKey, waitingWords } from "./model.ts";

/** Where a post stands, in the user's words: the agent's next step is the agent's. */
const STAGE_WORDS: Readonly<Record<PostView["stage"], string>> = {
	idea: "An idea: no script yet.",
	"script-ready": "The script waits for your approval.",
	"script-approved": "Script approved: the pictures come next.",
	assets: "Pictures and sound are being made.",
	draft: "The draft waits for your review.",
	"needs-fix": "You asked for fixes: the agent is on them.",
	rejected: "You rejected the draft.",
	approved: "You approved the draft.",
	final: "The finished video is in.",
	posted: "Posted.",
	archived: "Archived.",
};

export const stageWords = (post: PostView) => STAGE_WORDS[post.stage] ?? post.stage;

export const titleOf = (post: { readonly slug: string; readonly title?: string }) =>
	post.title ?? post.slug;

interface Props {
	readonly post: PostView;
	readonly choices: Choices;
	readonly choose: (entry: InboxEntry, change: Partial<Choice>) => void;
	/** The card's heading, left out when an accordion's trigger already names the post. */
	readonly heading: boolean;
	readonly draftRef: (handle: DraftHandle | null) => void;
	readonly onPlay: () => void;
	/** The post changed in a way the page caused (a note saved) or noticed: read it again. */
	readonly reload: () => void;
	/** Whether to give the terminal's commands: not where the Mac confirms, which needs none. */
	readonly terminal: boolean;
	/** When the posts were last read: pictures drawn again under the same name are fetched again. */
	readonly readAt: number;
}

export function Card({
	post,
	choices,
	choose,
	heading,
	draftRef,
	onPlay,
	reload,
	terminal,
	readAt,
}: Props) {
	const draft = useRef<DraftHandle | null>(null);
	const [frame, setFrame] = useState<number | undefined>(undefined);
	// A script shown again after its approval isn't edited here, nor are its prompts.
	const script = post.entries.find((entry) => entry.kind === "script" && entry.again === undefined);
	const choiceOf = (entry: InboxEntry): Choice => choices[entryKey(entry)] ?? {};
	const title = titleOf(post);
	const titleId = `title-${post.slug}`;

	const register = (handle: DraftHandle | null) => {
		draft.current = handle;
		draftRef(handle);
	};

	return (
		<section className="card" aria-labelledby={titleId} data-slug={post.slug}>
			<header className={heading ? "card-header" : "visually-hidden"}>
				<h2 id={titleId}>{title}</h2>
				<p className="stage">{stageWords(post)}</p>
				{post.entries.length > 0 && (
					<ul className="waits" aria-label="Waiting for you">
						{post.entries.map((entry) => (
							<li key={entryKey(entry)}>{waitingWords(entry)}</li>
						))}
					</ul>
				)}
			</header>

			<div className={post.draft === undefined ? "card-body" : "card-body with-draft"}>
				{post.draft !== undefined && (
					<div className="draft-column">
						<Draft
							ref={register}
							slug={post.slug}
							title={title}
							hash={post.draft.hash}
							durationSec={post.draft.durationSec}
							onFrame={setFrame}
							onPlay={onPlay}
							onStale={reload}
						/>
						<DraftChecks slug={post.slug} hash={post.draft.hash} />
					</div>
				)}
				<Board
					post={post}
					current={frame === undefined ? undefined : beatAt(post.board, frame)?.beat}
					prompts={script === undefined ? undefined : choiceOf(script).prompts}
					onPrompt={
						script === undefined
							? undefined
							: (beat, prompt) =>
									choose(script, { prompts: { ...choiceOf(script).prompts, [beat]: prompt } })
					}
					playFrom={
						post.draft === undefined ? undefined : (first) => draft.current?.playFrom(first)
					}
					pausedFrame={() => draft.current?.pausedFrame()}
					onSaved={reload}
				/>
			</div>

			{post.entries.map((entry) => (
				<Decision
					key={entryKey(entry)}
					entry={entry}
					choice={choiceOf(entry)}
					choose={(change) => choose(entry, change)}
					onSaved={reload}
				/>
			))}

			<Made post={post} readAt={readAt} />

			{post.again?.again !== undefined && (
				<ScriptAgain
					entry={post.again}
					again={post.again.again}
					waits={false}
					choice={choiceOf(post.again)}
					choose={(change) => post.again && choose(post.again, change)}
				/>
			)}

			{terminal && post.decide.length > 0 && (
				<details className="terminal">
					<summary>Prefer the terminal?</summary>
					{post.decide.map((command) => (
						<code key={command}>{command}</code>
					))}
				</details>
			)}
		</section>
	);
}

/** The decision `entry` asks for, in the block of its kind. */
function Decision({
	entry,
	choice,
	choose,
	onSaved,
}: {
	readonly entry: InboxEntry;
	readonly choice: Choice;
	readonly choose: (change: Partial<Choice>) => void;
	readonly onSaved: () => void;
}) {
	switch (entry.kind) {
		case "look":
			return <LookDecision entry={entry} choice={choice} choose={choose} />;
		case "script":
			return entry.again === undefined ? (
				<ScriptDecision entry={entry} choice={choice} choose={choose} />
			) : (
				<ScriptAgain entry={entry} again={entry.again} waits choice={choice} choose={choose} />
			);
		case "attempts":
			return <AttemptsDecision entry={entry} choice={choice} choose={choose} />;
		case "draft":
			return <DraftDecision entry={entry} choice={choice} choose={choose} />;
		case "carousel":
			return <CarouselDecision entry={entry} choice={choice} choose={choose} onSaved={onSaved} />;
	}
}

/** What the post has made that no decision waits on: covers, and slides already reviewed. */
function Made({ post, readAt }: { readonly post: PostView; readonly readAt: number }) {
	const waiting = new Set(
		post.entries.flatMap((entry) => (entry.kind === "carousel" ? [entry.platform] : [])),
	);
	const slides = post.slides.filter((platform) => !waiting.has(platform.platform));
	if (post.covers.length === 0 && slides.length === 0) return null;
	return (
		<div className="block">
			<h3>Covers and slides</h3>
			{post.covers.length > 0 && (
				<div className="covers">
					{post.covers.map((platform) => (
						<figure key={platform}>
							<img
								src={`files/${post.slug}/covers/${platform}?v=${readAt}`}
								// Its caption names it.
								alt=""
								loading="lazy"
								decoding="async"
							/>
							<figcaption>{platform} cover</figcaption>
						</figure>
					))}
				</div>
			)}
			{slides.map((platform) => (
				<figure key={platform.platform} className="made-slides">
					<figcaption>
						{platform.platform} slides <span className="muted">({platform.status})</span>
					</figcaption>
					<ol className="slides">
						{platform.titles.map((title, i) => (
							<li key={`${platform.render} ${i + 1}`} className="slide">
								<img
									src={`files/${post.slug}/slides/${platform.platform}/${i + 1}?v=${encodeURIComponent(platform.render)}`}
									alt={`Slide ${i + 1}: ${title}`}
									loading="lazy"
									decoding="async"
								/>
							</li>
						))}
					</ol>
				</figure>
			))}
		</div>
	);
}

/** `draft check`'s findings on the draft, run once per render on the server. */
function DraftChecks({ slug, hash }: { readonly slug: string; readonly hash: string }) {
	const [checks, setChecks] = useState<Checks | "checking" | "failed">("checking");
	useEffect(() => {
		let current = true;
		setChecks("checking");
		getJson("GET /api/posts/:slug/checks", { slug }).then(
			(found) => current && setChecks(found),
			() => current && setChecks("failed"),
		);
		// A newer draft's check replaces this one, whichever finishes first.
		return () => {
			current = false;
		};
	}, [slug, hash]);
	if (checks === "checking") return <p className="muted">Checking the draft…</p>;
	if (checks === "failed")
		return <p className="muted">The checks couldn't run; they run again with the next draft.</p>;
	return (
		<div className="checks">
			{checks.problems.length === 0 ? (
				<p>No problems found.</p>
			) : (
				<ul className="problems" aria-label="Problems the checks found">
					{checks.problems.map((p) => (
						<li key={`${p.where} ${p.what}`}>
							{p.where}: {p.what}
						</li>
					))}
				</ul>
			)}
			{checks.skipped.map((why) => (
				<p key={why} className="muted">
					Not checked: {why}
				</p>
			))}
		</div>
	);
}
