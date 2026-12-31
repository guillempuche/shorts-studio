// The review page: one card per post, those that wait on the user first, and the bar that
// confirms every choice at once. The user's choices live here, above the cards, so the posts can
// be read again on every change without losing them. Pausing a draft and pressing N moves to the
// note box of the beat on screen.

import { Accordion } from "@base-ui/react/accordion";
import { Toast } from "@base-ui/react/toast";
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import {
	getJson,
	getPost,
	isUnread,
	listen,
	NoAnswer,
	PAGE_CLOSED,
	type PostsAnswer,
	type UnreadPost,
} from "./api.ts";
import { noteBoxId } from "./Board.tsx";
import { Card, stageWords, titleOf } from "./Card.tsx";
import { ConfirmBar } from "./ConfirmBar.tsx";
import type { DraftHandle } from "./Draft.tsx";
import {
	type Asking,
	batchOf,
	beatAt,
	type Choice,
	type Choices,
	cardsOf,
	choiceOn,
	choicesKey,
	choosableOf,
	endingOf,
	entryKey,
	fallbackReason,
	type InboxEntry,
	isDecided,
	keptChoices,
	type PageBatch,
	type PostView,
	storedChoices,
	withoutRecorded,
} from "./model.ts";
import { NO_POSTS, type PostsState, readsOf, withAll, withOne, without } from "./posts.ts";
import type { Receipt } from "./sign.ts";

type ChoicesAction =
	| { readonly type: "choose"; readonly entry: InboxEntry; readonly change: Partial<Choice> }
	| { readonly type: "keep"; readonly entries: ReadonlyArray<InboxEntry> }
	| { readonly type: "recorded"; readonly keys: ReadonlyArray<string> };

const choicesReducer = (choices: Choices, action: ChoicesAction): Choices => {
	switch (action.type) {
		case "choose": {
			const key = entryKey(action.entry);
			return { ...choices, [key]: choiceOn(action.entry, choices[key], action.change) };
		}
		case "keep":
			return keptChoices(choices, action.entries);
		case "recorded":
			return withoutRecorded(choices, action.keys);
	}
};

/**
 * `use` of the tab's storage, or nothing when the browser blocks it (site data turned off) or it's
 * full: choices then last only until the page reloads.
 */
const storage = <A,>(use: () => A): A | null => {
	try {
		return use();
	} catch {
		return null;
	}
};

/** How long the page tries to reach its server again before it says it's gone. */
const GONE_AFTER_MS = 5_000;

/** Whether a key press is typing, which N must never interrupt. */
const isTyping = (target: EventTarget | null) =>
	target instanceof HTMLInputElement ||
	target instanceof HTMLTextAreaElement ||
	target instanceof HTMLSelectElement ||
	(target instanceof HTMLElement && target.isContentEditable);

/** Why nothing was recorded, for a message whose title already says that nothing was. */
const reasonOf = (error: unknown): string => {
	const message = error instanceof Error ? error.message : String(error);
	const reason = message.replace(/^Nothing was recorded: /u, "");
	return reason.charAt(0).toUpperCase() + reason.slice(1);
};

/**
 * How long "Recorded" stays: twice Base UI's default, to read its lines. The time stops while the
 * pointer or the focus is on it, or another app is in front.
 */
const RECORDED_SHOWN_MS = 10_000;

export function App() {
	const toasts = Toast.useToastManager();
	// How decisions are confirmed here, from the last read of every post.
	const [confirming, setConfirming] = useState<Omit<PostsAnswer, "posts"> | undefined>(undefined);
	const [read, setRead] = useState<PostsState>(NO_POSTS);
	const [connection, setConnection] = useState("");
	const [asking, setAsking] = useState<Asking | undefined>(undefined);
	// Choices not yet confirmed survive a reload of the page; those whose entry left are dropped.
	const [choices, dispatch] = useReducer(choicesReducer, undefined, () =>
		storedChoices(storage(() => sessionStorage.getItem(choicesKey(location.pathname)))),
	);
	const [openFolded, setOpenFolded] = useState<ReadonlyArray<string>>([]);
	// The shortcut can be turned off, for screen readers and speech input that send single letters.
	const [noteKey, setNoteKey] = useState(true);
	const [announcement, setAnnouncement] = useState("");
	const drafts = useRef(new Map<string, DraftHandle>());
	const lastPlayed = useRef<string | undefined>(undefined);
	// Each read's number, so an older answer that arrives last doesn't replace a newer one.
	const reads = useRef(0);

	const failed = useCallback((error: unknown) => {
		setConnection(
			error instanceof Error
				? error.message
				: "The posts couldn't be read; trying again with the next change.",
		);
	}, []);

	/** Every post, read now, or undefined when they can't be: on connecting, and after a batch. */
	const load = useCallback(async () => {
		const readNumber = ++reads.current;
		try {
			const answer = await getJson<PostsAnswer>("api/posts");
			const { posts, ...rest } = answer;
			setConfirming(rest);
			setRead((state) => withAll(state, posts, readNumber, Date.now()));
			setConnection("");
			return posts;
		} catch (error) {
			failed(error);
			return undefined;
		}
	}, [failed]);

	/** One post, read again because it changed. */
	const loadOne = useCallback(
		async (slug: string) => {
			const readNumber = ++reads.current;
			try {
				const post = await getPost(slug);
				setRead((state) => withOne(state, post, readNumber, Date.now()));
				setConnection("");
			} catch (error) {
				failed(error);
			}
		},
		[failed],
	);

	useEffect(() => {
		let goneTimer: ReturnType<typeof setTimeout> | undefined;
		const stop = listen({
			connected: () => {
				clearTimeout(goneTimer);
				goneTimer = undefined;
				void load();
			},
			changed: (data) => {
				const named = readsOf(data);
				if (named === undefined) return void load();
				setRead((state) => named.gone.reduce(without, state));
				for (const slug of named.changed) void loadOne(slug);
			},
			asking: setAsking,
			// The browser keeps trying, and each failure comes here: only the first starts the clock.
			lost: () => {
				if (goneTimer !== undefined) return;
				setConnection("Reconnecting…");
				goneTimer = setTimeout(() => {
					setConnection(PAGE_CLOSED);
					setAsking(undefined);
				}, GONE_AFTER_MS);
			},
		});
		return () => {
			clearTimeout(goneTimer);
			stop();
		};
	}, [load, loadOne]);

	// The choices follow the posts: one on an entry no longer waiting goes. Not before the first
	// read, which would drop every choice a reload brought back.
	useEffect(() => {
		if (confirming === undefined) return;
		dispatch({
			type: "keep",
			entries: read.posts.flatMap((post) => (isUnread(post) ? [] : choosableOf(post))),
		});
	}, [read.posts, confirming]);

	useEffect(() => {
		storage(() => sessionStorage.setItem(choicesKey(location.pathname), JSON.stringify(choices)));
	}, [choices]);

	const posts = useMemo(
		() => read.posts.filter((post): post is PostView => !isUnread(post)),
		[read.posts],
	);
	const unread = read.posts.filter((post): post is UnreadPost => isUnread(post));
	const entries = useMemo(() => posts.flatMap((post) => post.entries), [posts]);
	const batch = useMemo(() => batchOf(posts.flatMap(choosableOf), choices), [posts, choices]);
	const decided = entries.filter((entry) => isDecided(entry, choices[entryKey(entry)])).length;
	const cards = cardsOf(posts);

	const cannotConfirm =
		confirming === undefined
			? "The page is still reading the posts."
			: fallbackReason(
					{
						...confirming,
						atLocalhost: location.hostname === "localhost",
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
		dispatch({ type: "choose", entry, change });

	const nameOf = (slug: string) => titleOf(posts.find((post) => post.slug === slug) ?? { slug });

	/** Says how the last confirmation ended, in place of what the one before it said. */
	const report = (outcome: Parameters<typeof toasts.add>[0]) => {
		for (const toast of toasts.toasts) toasts.close(toast.id);
		toasts.add(outcome);
	};

	const recorded = async (receipt: Receipt, { items, keys }: PageBatch) => {
		dispatch({ type: "recorded", keys });
		const now = await load();
		const { title, lines, stays } = endingOf(
			items,
			now?.filter((post): post is PostView => !isUnread(post)),
			nameOf,
		);
		report({
			title,
			description: [...receipt.recorded.map((r) => `${nameOf(r.post)}: ${r.what}`), ...lines].join(
				"\n",
			),
			priority: "low",
			timeout: stays ? 0 : RECORDED_SHOWN_MS,
		});
	};

	const refused = (error: unknown) => {
		// Choices on posts that didn't change stay, and so does what the user typed. A server that
		// stops finishes the batch it is recording, though its answer may not get here.
		const unsure = error instanceof NoAnswer;
		report({
			title: unsure ? "Your choices may be recorded or not" : "Nothing was recorded",
			description: unsure
				? `${error.message} Ask for it again in your chat: it shows what's still to decide.`
				: reasonOf(error),
			priority: "high",
			// Stays until dismissed: there's something to do about it, and the user may be away.
			timeout: 0,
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
		reload: () => void loadOne(post.slug),
		terminal: confirming?.confirmWith !== "computer",
		readAt: read.readAt[post.slug] ?? 0,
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
					{cannotConfirm !== undefined
						? `${cannotConfirm} Until then, the page gives you the terminal commands for your choices.`
						: confirming?.confirmWith === "computer"
							? "Read it, tick Approve, then use Touch ID or your Mac's password. Only your Mac's own window asks for the password: never type it on this page or in your chat."
							: "Make your choices, then confirm them all at once with your passkey."}
				</p>
				<label className="switch">
					<input
						type="checkbox"
						checked={noteKey}
						onChange={(event) => setNoteKey(event.target.checked)}
					/>
					Pause a draft, then press <kbd>N</kbd> to note the beat on screen
				</label>
				{confirming === undefined && connection === "" && <p className="muted">Loading…</p>}
				{confirming !== undefined && posts.length === 0 && unread.length === 0 && (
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
										<span className="muted">
											{stageWords(post)}
											{post.again !== undefined && " Its script can be approved again."}
										</span>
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
				batch={batch}
				nameOf={nameOf}
				waiting={entries.length}
				decided={decided}
				cannotConfirm={cannotConfirm}
				byComputer={confirming?.confirmWith === "computer"}
				passkeys={confirming?.passkeys ?? []}
				asking={asking}
				onRecorded={(receipt, recordedBatch) => void recorded(receipt, recordedBatch)}
				onRefused={refused}
				onStopped={() => void load()}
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
