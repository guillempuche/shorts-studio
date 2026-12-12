// The review page: one card per post, those that wait on the user first, and the bar that
// confirms every choice at once. The user's choices live here, above the cards, so the posts can
// be read again on every change without losing them. Pausing a draft and pressing N moves to the
// note box of the beat on screen.

import { Accordion } from "@base-ui/react/accordion";
import { Toast } from "@base-ui/react/toast";
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { getJson, isUnread, listen, type PostsAnswer, type UnreadPost } from "./api.ts";
import { noteBoxId } from "./Board.tsx";
import { Card, stageWords, titleOf } from "./Card.tsx";
import { ConfirmBar } from "./ConfirmBar.tsx";
import type { DraftHandle } from "./Draft.tsx";
import {
	batchOf,
	beatAt,
	type Choice,
	type Choices,
	cardsOf,
	entryKey,
	fallbackReason,
	type InboxEntry,
	isDecided,
	keptChoices,
	type PostView,
} from "./model.ts";
import type { Receipt } from "./sign.ts";

type ChoicesAction =
	| { readonly type: "choose"; readonly key: string; readonly change: Partial<Choice> }
	| { readonly type: "keep"; readonly entries: ReadonlyArray<InboxEntry> }
	| { readonly type: "clear" };

const choicesReducer = (choices: Choices, action: ChoicesAction): Choices => {
	switch (action.type) {
		case "choose":
			return { ...choices, [action.key]: { ...choices[action.key], ...action.change } };
		case "keep":
			return keptChoices(choices, action.entries);
		case "clear":
			return {};
	}
};

/** Whether a key press is typing, which N must never interrupt. */
const isTyping = (target: EventTarget | null) =>
	target instanceof HTMLInputElement ||
	target instanceof HTMLTextAreaElement ||
	target instanceof HTMLSelectElement ||
	(target instanceof HTMLElement && target.isContentEditable);

export function App() {
	const toasts = Toast.useToastManager();
	const [answer, setAnswer] = useState<PostsAnswer | undefined>(undefined);
	const [readAt, setReadAt] = useState(0);
	const [connection, setConnection] = useState("");
	const [choices, dispatch] = useReducer(choicesReducer, {});
	const [openFolded, setOpenFolded] = useState<ReadonlyArray<string>>([]);
	// The shortcut can be turned off, for screen readers and speech input that send single letters.
	const [noteKey, setNoteKey] = useState(true);
	const [announcement, setAnnouncement] = useState("");
	const drafts = useRef(new Map<string, DraftHandle>());
	const lastPlayed = useRef<string | undefined>(undefined);
	// Each read's number, so an older answer that arrives last doesn't replace a newer one.
	const reads = useRef(0);

	const load = useCallback(async () => {
		const thisRead = ++reads.current;
		try {
			const read = await getJson<PostsAnswer>("api/posts");
			if (thisRead !== reads.current) return;
			setAnswer(read);
			setReadAt(Date.now());
			setConnection("");
			dispatch({
				type: "keep",
				entries: read.posts.flatMap((post) => (isUnread(post) ? [] : post.entries)),
			});
		} catch (error) {
			if (thisRead === reads.current)
				setConnection(
					error instanceof Error
						? error.message
						: "The posts couldn't be read; trying again with the next change.",
				);
		}
	}, []);

	useEffect(
		() =>
			listen({
				change: () => void load(),
				lost: () => setConnection("Reconnecting… (is review serve still running?)"),
			}),
		[load],
	);

	const posts = useMemo(
		() => (answer?.posts ?? []).filter((post): post is PostView => !isUnread(post)),
		[answer],
	);
	const unread = (answer?.posts ?? []).filter((post): post is UnreadPost => isUnread(post));
	const entries = useMemo(() => posts.flatMap((post) => post.entries), [posts]);
	const batch = useMemo(() => batchOf(entries, choices), [entries, choices]);
	const decided = entries.filter((entry) => isDecided(entry, choices[entryKey(entry)])).length;
	const cards = cardsOf(posts);

	const cannotSign =
		answer === undefined
			? "The page is still reading the posts."
			: fallbackReason(
					{
						atLocalhost: location.hostname === "localhost",
						canDecide: answer.canDecide,
						pageDecisions: answer.pageDecisions,
						passkeys: answer.passkeys,
						browserHasPasskeys: "PublicKeyCredential" in window,
					},
					{ port: location.port, path: location.pathname },
				);

	useEffect(() => {
		document.title =
			entries.length > 0 ? `(${entries.length}) Review · shorts-studio` : "Review · shorts-studio";
	}, [entries.length]);

	// Choices not yet confirmed live only in this tab: closing it asks first.
	const unsent = batch.items.length > 0;
	useEffect(() => {
		if (!unsent) return;
		const ask = (event: BeforeUnloadEvent) => {
			event.preventDefault();
			// Older browsers ask only when returnValue is set.
			event.returnValue = "";
		};
		window.addEventListener("beforeunload", ask);
		return () => window.removeEventListener("beforeunload", ask);
	}, [unsent]);

	// N: pause the draft of the card with the focus, else the one played last, and move to the note
	// box of the beat on screen.
	useEffect(() => {
		const onKey = (event: KeyboardEvent) => {
			if (!noteKey || isTyping(event.target) || event.key.toLowerCase() !== "n") return;
			// The dialog holds the focus while it's open: nothing behind it is reachable.
			if (document.querySelector("[role=alertdialog]") !== null) return;
			if (event.metaKey || event.ctrlKey || event.altKey) return;
			const focused = document.activeElement?.closest<HTMLElement>("[data-slug]")?.dataset["slug"];
			const slug = [focused, lastPlayed.current, ...drafts.current.keys()].find(
				(candidate) => candidate !== undefined && drafts.current.has(candidate),
			);
			const draft = slug === undefined ? undefined : drafts.current.get(slug);
			const post = posts.find((p) => p.slug === slug);
			if (draft === undefined || post === undefined) return;
			event.preventDefault();
			const beat = beatAt(post.board, draft.pause());
			const box =
				beat === undefined ? null : document.getElementById(noteBoxId(post.slug, beat.beat));
			if (beat === undefined || box === null) {
				setAnnouncement(
					"This draft doesn't say which beat is on screen: render it again to see its beats.",
				);
				return;
			}
			box.focus();
			box.scrollIntoView({ block: "nearest", inline: "nearest" });
			setAnnouncement(`Beat ${beat.beat}: ${beat.text}`);
		};
		document.addEventListener("keydown", onKey);
		return () => document.removeEventListener("keydown", onKey);
	}, [noteKey, posts]);

	const choose = (entry: InboxEntry, change: Partial<Choice>) =>
		dispatch({ type: "choose", key: entryKey(entry), change });

	const recorded = (receipt: Receipt) => {
		dispatch({ type: "clear" });
		toasts.add({
			title: "Recorded. The agent hears of it.",
			description: receipt.recorded.map((r) => `${r.post}: ${r.what}`).join("\n"),
			timeout: 0,
			priority: "low",
		});
		void load();
	};

	const refused = (reason: string) => {
		// Nothing was recorded; the choices stay, on the new versions, for the user to look again.
		toasts.add({
			title: "Nothing was recorded",
			description: reason,
			timeout: 0,
			priority: "high",
		});
		void load();
	};

	const cardProps = (post: PostView) => ({
		post,
		choices,
		choose,
		draftRef: (handle: DraftHandle | null) => {
			if (handle === null) drafts.current.delete(post.slug);
			else drafts.current.set(post.slug, handle);
		},
		onPlay: () => {
			lastPlayed.current = post.slug;
		},
		reload: () => void load(),
		readAt,
	});

	const waiting = cards.filter((card) => !card.folded);
	const folded = cards.filter((card) => card.folded);

	return (
		<>
			<header className="page-header">
				<h1>Review</h1>
				<p className="connection" role="status">
					{connection}
				</p>
			</header>
			<main className="page">
				<p className="banner">
					{cannotSign === undefined
						? "Make your choices, then confirm them all at once with your passkey."
						: `${cannotSign} Until then, the page gives you the terminal commands for your choices.`}
				</p>
				<label className="switch">
					<input
						type="checkbox"
						checked={noteKey}
						onChange={(event) => setNoteKey(event.target.checked)}
					/>
					Pause a draft, then press <kbd>N</kbd> to note the beat on screen
				</label>
				{answer === undefined && connection === "" && <p className="muted">Loading…</p>}
				{answer !== undefined && posts.length === 0 && unread.length === 0 && (
					<p>No posts match yet. This page shows them as they come.</p>
				)}
				{entries.length === 0 && posts.length > 0 && <p>Nothing is waiting for you.</p>}
				{unread.map((post) => (
					<section key={post.slug} className="card" aria-label={post.slug}>
						<h2>{post.slug}</h2>
						<p className="problem">{post.error.message}</p>
					</section>
				))}
				{waiting.map(({ post }) => (
					<Card key={post.slug} heading {...cardProps(post)} />
				))}
				{folded.length > 0 && (
					<Accordion.Root
						className="folded"
						multiple
						hiddenUntilFound
						value={[...openFolded]}
						onValueChange={(value) => setOpenFolded(value as ReadonlyArray<string>)}
					>
						{folded.map(({ post }) => (
							<Accordion.Item key={post.slug} value={post.slug} className="folded-item">
								<Accordion.Header className="folded-header">
									<Accordion.Trigger className="folded-trigger">
										<span className="folded-title">{titleOf(post)}</span>
										<span className="muted">{stageWords(post)}</span>
									</Accordion.Trigger>
								</Accordion.Header>
								<Accordion.Panel className="folded-panel">
									<Card heading={false} {...cardProps(post)} />
								</Accordion.Panel>
							</Accordion.Item>
						))}
					</Accordion.Root>
				)}
			</main>
			<ConfirmBar
				items={batch.items}
				problems={batch.problems}
				waiting={entries.length}
				decided={decided}
				cannotSign={cannotSign}
				passkeys={answer?.passkeys ?? []}
				onRecorded={recorded}
				onRefused={refused}
			/>
			<p className="visually-hidden" role="status">
				{announcement}
			</p>
			<Toast.Portal>
				<Toast.Viewport className="toasts">
					{toasts.toasts.map((toast) => (
						<Toast.Root key={toast.id} toast={toast} className="toast">
							<Toast.Content>
								<Toast.Title className="toast-title" />
								<Toast.Description className="toast-description" />
								<Toast.Close className="quiet">Dismiss</Toast.Close>
							</Toast.Content>
						</Toast.Root>
					))}
				</Toast.Viewport>
			</Toast.Portal>
		</>
	);
}
