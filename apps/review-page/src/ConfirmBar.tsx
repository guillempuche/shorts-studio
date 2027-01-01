// The bar that stays at the bottom: how many waiting decisions are made, and the button that
// confirms them. Where the Mac asks its owner and there's one choice, the button makes it ask at
// once: its prompt says what it records. Otherwise "Review and confirm" opens a dialog listing every
// choice word for word, for one touch of a passkey, one yes to the Mac, or, where neither works, the
// terminal commands that record the same. Also warns when something else makes the Mac ask.

import { AlertDialog } from "@base-ui/react/alert-dialog";
import { Progress } from "@base-ui/react/progress";
import type { Asking, Receipt } from "@shorts-studio/review-contract";
import { useEffect, useRef, useState } from "react";
import {
	askWords,
	commandOf,
	foreignWords,
	heard,
	type PageBatch,
	type Press,
	saysItAll,
	summaryLine,
} from "./model.ts";
import { askTheMac, Cancelled, type Frozen, freeze, signAndSubmit } from "./sign.ts";

interface Props {
	readonly batch: PageBatch;
	/** A post's name as its card shows it. */
	readonly nameOf: (slug: string) => string;
	/** Entries waiting, and how many of them have a choice. */
	readonly waiting: number;
	readonly decided: number;
	/** Why nothing can be confirmed here; undefined when it can. */
	readonly cannotConfirm: string | undefined;
	/** The Mac asks its owner; otherwise one of `passkeys` signs. */
	readonly byComputer: boolean;
	readonly passkeys: ReadonlyArray<string>;
	/** What the Mac is asking its owner now, whoever made it ask. */
	readonly asking: Asking | undefined;
	/** `batch` was recorded. */
	readonly onRecorded: (receipt: Receipt, batch: PageBatch) => void;
	/** Nothing was recorded, for the error's reason; on `NoAnswer`, the batch may have been. */
	readonly onRefused: (error: unknown) => void;
	/** The user closed the dialog while the Mac asked: a yes given in that moment still counts. */
	readonly onStopped: () => void;
}

export function ConfirmBar({
	batch,
	nameOf,
	waiting,
	decided,
	cannotConfirm,
	byComputer,
	passkeys,
	asking,
	onRecorded,
	onRefused,
	onStopped,
}: Props) {
	const [open, setOpen] = useState(false);
	const [frozen, setFrozen] = useState<Frozen | undefined>(undefined);
	// The batch as it was when the user pressed, until its answer comes: a post that changes
	// meanwhile changes neither what is listed nor what is sent.
	const [pressed, setPressed] = useState<PageBatch | undefined>(undefined);
	const [message, setMessage] = useState<string | undefined>(undefined);
	const [press, setPress] = useState<Press | undefined>(undefined);
	// Whether the last confirmation was recorded: the bar still says so once its message has closed.
	const [recorded, setRecorded] = useState(false);
	const { items, problems, approvedBefore } = pressed ?? batch;
	const count = items.length;
	const confirming = pressed !== undefined;
	const ready = cannotConfirm === undefined && problems.length === 0;
	const signs = ready && !byComputer;
	const atOnce = ready && byComputer && saysItAll(items);
	const bar = useRef<HTMLElement>(null);
	const stay = useRef<HTMLButtonElement>(null);
	const stop = useRef<AbortController | undefined>(undefined);
	// Set when a batch was recorded or refused: the button pressed may be disabled or go with its
	// choices, so the focus comes to the bar.
	const answered = useRef(false);

	// The bar's height, so the page keeps the focus clear of it however much it wraps (WCAG 2.4.11).
	useEffect(() => {
		const element = bar.current;
		if (element === null) return;
		const root = document.documentElement;
		const observer = new ResizeObserver(() =>
			root.style.setProperty("--bar-height", `${element.offsetHeight}px`),
		);
		observer.observe(element);
		return () => {
			observer.disconnect();
			root.style.removeProperty("--bar-height");
		};
	}, []);

	// While the dialog is open on a batch a passkey can sign, a nonce is ready, refreshed before it
	// runs out, so Confirm calls the passkey prompt at once and the user can take their time.
	useEffect(() => {
		if (!open || !signs || confirming) return;
		let current = true;
		let timer: ReturnType<typeof setTimeout> | undefined;
		const prepare = () =>
			freeze(batch.items).then(
				(next) => {
					if (!current) return;
					setFrozen(next);
					timer = setTimeout(prepare, Math.max(30_000, next.expiresInMs - 60_000));
				},
				(error: unknown) =>
					current && setMessage(error instanceof Error ? error.message : String(error)),
			);
		void prepare();
		return () => {
			current = false;
			clearTimeout(timer);
			setFrozen(undefined);
		};
	}, [open, signs, confirming, batch.items]);

	// The page hears of its own prompt too, up to a second late: that one is never a warning, also
	// just after its answer. Another is, even with the same words.
	const latest = confirming ? heard(press, asking) : press;
	useEffect(() => setPress(latest), [latest]);
	const warning = foreignWords(latest, asking);

	// After a refusal the choices may change, and the button pressed go with them: the focus, left
	// nowhere, comes to the bar.
	const shownButton = count === 0 ? "none" : atOnce && !open ? "ask" : "review";
	useEffect(() => {
		if (answered.current && document.activeElement === document.body) bar.current?.focus();
	}, [shownButton]);

	const confirm = async () => {
		// One prompt at a time: a second press while it asks would send the batch twice.
		if (confirming || (!byComputer && frozen === undefined)) return;
		const abort = new AbortController();
		stop.current = abort;
		answered.current = false;
		setPressed(batch);
		setPress(byComputer ? { before: asking?.id } : undefined);
		setMessage(undefined);
		setRecorded(false);
		try {
			const receipt =
				byComputer || frozen === undefined
					? await askTheMac(batch.items, abort.signal)
					: await signAndSubmit(frozen, passkeys);
			answered.current = true;
			setOpen(false);
			setRecorded(true);
			onRecorded(receipt, batch);
			// Pressed on the bar itself: no dialog closes to bring the focus back.
			if (!open) bar.current?.focus();
		} catch (error) {
			if (!(error instanceof Cancelled)) {
				answered.current = true;
				setOpen(false);
				onRefused(error);
			} else if (abort.signal.aborted) {
				onStopped();
			} else {
				setMessage(
					"Nothing was recorded: the passkey prompt was cancelled or timed out. Confirm again when you're ready.",
				);
			}
		} finally {
			stop.current = undefined;
			setPressed(undefined);
		}
	};

	const askLabel = confirming ? "Waiting for your Mac…" : askWords(items);
	return (
		<aside ref={bar} className="confirm-bar" aria-label="Your choices" tabIndex={-1}>
			<div role="alert" className="asking">
				{warning !== undefined && (
					<p className="problem">
						Something else is asking your Mac to {warning}. If that wasn't you, press Cancel.
					</p>
				)}
			</div>
			<Progress.Root
				className="progress"
				value={decided}
				max={Math.max(1, waiting)}
				aria-valuetext={`${decided} of ${waiting} decisions made`}
			>
				<Progress.Label className="label">
					{waiting === 0 ? "Nothing waits for you." : `${decided} of ${waiting} decisions made`}
				</Progress.Label>
				<Progress.Track className="progress-track">
					<Progress.Indicator className="progress-indicator" />
				</Progress.Track>
			</Progress.Root>
			<p className="status" role="status">
				{confirming && byComputer
					? "Your Mac is asking: use Touch ID or your password there."
					: count === 0
						? recorded
							? "Your last choices are recorded."
							: "Nothing chosen yet."
						: `${count} ${count === 1 ? "choice" : "choices"} ready to confirm.`}
			</p>
			{shownButton === "ask" ? (
				// aria-disabled, not disabled, so the focus stays here while the Mac asks.
				<button
					type="button"
					className="primary"
					aria-disabled={confirming}
					onClick={() => void confirm()}
				>
					{askLabel}
				</button>
			) : (
				<AlertDialog.Root
					open={open}
					onOpenChange={(next) => {
						setOpen(next);
						if (next) answered.current = false;
						else {
							setMessage(undefined);
							// Closes the Mac's prompt with the dialog; a passkey's prompt is the browser's own.
							if (byComputer) stop.current?.abort();
						}
					}}
				>
					<AlertDialog.Trigger className="primary" disabled={count === 0}>
						Review and confirm
					</AlertDialog.Trigger>
					<AlertDialog.Portal>
						<AlertDialog.Backdrop className="backdrop" />
						<AlertDialog.Popup
							className="dialog"
							// Opens on the safe choice, as it did while Confirm was disabled; closes on the bar once
							// answered, since the trigger may be disabled or gone.
							initialFocus={stay}
							finalFocus={() => (answered.current ? bar.current : true)}
						>
							{problems.length > 0 ? (
								<>
									<AlertDialog.Title>Fix these first</AlertDialog.Title>
									<ul className="problems">
										{problems.map((problem) => (
											<li key={problem}>{problem}</li>
										))}
									</ul>
								</>
							) : (
								<>
									<AlertDialog.Title>You're about to record</AlertDialog.Title>
									<ul className="summary">
										{items.map((item) => (
											<li key={JSON.stringify(item)}>
												{summaryLine(item, nameOf(item.post), approvedBefore.includes(item.post))}
											</li>
										))}
									</ul>
									{cannotConfirm !== undefined ? (
										<>
											<AlertDialog.Description>{cannotConfirm}</AlertDialog.Description>
											<p>Run these in your own terminal to record the same:</p>
											<div className="commands">
												{items.map((item) => (
													<code key={JSON.stringify(item)}>{commandOf(item)}</code>
												))}
											</div>
										</>
									) : byComputer ? (
										<AlertDialog.Description>
											Confirm only choices you made yourself. Your Mac asks once for all of these.
										</AlertDialog.Description>
									) : (
										<AlertDialog.Description>
											Confirm only choices you made yourself. One touch of your passkey records all
											of these; its prompt names localhost.
										</AlertDialog.Description>
									)}
								</>
							)}
							{message !== undefined && (
								<p className="problem" role="alert">
									{message}
								</p>
							)}
							<div className="dialog-actions">
								{ready && count > 0 && (
									// aria-disabled, not disabled: a button disabled while it has the focus drops it out
									// of the dialog. confirm ignores a press until the batch is ready and while it asks.
									<button
										type="button"
										className="primary"
										aria-disabled={confirming || (signs && frozen === undefined)}
										onClick={() => void confirm()}
									>
										{byComputer
											? askLabel
											: confirming
												? "Waiting for your passkey…"
												: "Confirm with your passkey"}
									</button>
								)}
								<AlertDialog.Close ref={stay}>Change something</AlertDialog.Close>
							</div>
						</AlertDialog.Popup>
					</AlertDialog.Portal>
				</AlertDialog.Root>
			)}
		</aside>
	);
}
