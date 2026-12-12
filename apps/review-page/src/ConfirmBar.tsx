// The bar that stays at the bottom: how many waiting decisions are made, and "Review and confirm",
// which opens a dialog listing every choice word for word. Where the page can sign, one passkey
// touch records them all; where it can't, the dialog gives the terminal commands that do.

import { AlertDialog } from "@base-ui/react/alert-dialog";
import { Progress } from "@base-ui/react/progress";
import { useEffect, useRef, useState } from "react";
import { type BatchItem, commandOf, summaryLine } from "./model.ts";
import { Cancelled, type Frozen, freeze, type Receipt, signAndSubmit } from "./sign.ts";

interface Props {
	readonly items: ReadonlyArray<BatchItem>;
	readonly problems: ReadonlyArray<string>;
	/** Entries waiting, and how many of them have a choice. */
	readonly waiting: number;
	readonly decided: number;
	/** Why the page can't sign here; undefined when it can. */
	readonly cannotSign: string | undefined;
	readonly passkeys: ReadonlyArray<string>;
	readonly onRecorded: (receipt: Receipt) => void;
	/** The server refused the batch: nothing was recorded, for this reason. */
	readonly onRefused: (reason: string) => void;
}

export function ConfirmBar({
	items,
	problems,
	waiting,
	decided,
	cannotSign,
	passkeys,
	onRecorded,
	onRefused,
}: Props) {
	const [open, setOpen] = useState(false);
	const [frozen, setFrozen] = useState<Frozen | undefined>(undefined);
	const [signing, setSigning] = useState(false);
	const [message, setMessage] = useState<string | undefined>(undefined);
	const ready = cannotSign === undefined && problems.length === 0;
	const bar = useRef<HTMLElement>(null);
	const stay = useRef<HTMLButtonElement>(null);
	// Set when a batch is recorded: the trigger is disabled then, so the focus comes to the bar.
	const recorded = useRef(false);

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

	// While the dialog is open on a batch it can sign, a nonce is ready, refreshed before it runs out,
	// so Confirm calls the passkey prompt at once and the user can take their time.
	useEffect(() => {
		if (!open || !ready) return;
		let current = true;
		let timer: ReturnType<typeof setTimeout> | undefined;
		const prepare = () =>
			freeze(items).then(
				(batch) => {
					if (!current) return;
					setFrozen(batch);
					timer = setTimeout(prepare, Math.max(30_000, batch.expiresInMs - 60_000));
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
	}, [open, ready, items]);

	const confirm = async () => {
		if (frozen === undefined || signing) return;
		// One prompt at a time: a second click while the passkey asks would sign the batch twice.
		setSigning(true);
		setMessage(undefined);
		try {
			const receipt = await signAndSubmit(frozen, passkeys);
			recorded.current = true;
			setOpen(false);
			onRecorded(receipt);
		} catch (error) {
			if (error instanceof Cancelled) {
				setMessage(
					"Nothing was recorded: the passkey prompt was cancelled or timed out. Confirm again when you're ready.",
				);
			} else {
				setOpen(false);
				onRefused(error instanceof Error ? error.message : String(error));
			}
		} finally {
			setSigning(false);
		}
	};

	const count = items.length;
	return (
		<aside ref={bar} className="confirm-bar" aria-label="Your choices" tabIndex={-1}>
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
				{count === 0
					? "Nothing chosen yet."
					: `${count} ${count === 1 ? "choice" : "choices"} ready to confirm.`}
			</p>
			<AlertDialog.Root
				open={open}
				onOpenChange={(next) => {
					setOpen(next);
					if (next) recorded.current = false;
					else setMessage(undefined);
				}}
			>
				<AlertDialog.Trigger className="primary" disabled={count === 0}>
					Review and confirm
				</AlertDialog.Trigger>
				<AlertDialog.Portal>
					<AlertDialog.Backdrop className="backdrop" />
					<AlertDialog.Popup
						className="dialog"
						// Opens on the safe choice, as it did while Confirm was disabled; closes on the bar after
						// recording, since the trigger is disabled once nothing is chosen.
						initialFocus={stay}
						finalFocus={() => (recorded.current ? bar.current : true)}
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
										<li key={JSON.stringify(item)}>{summaryLine(item)}</li>
									))}
								</ul>
								{cannotSign === undefined ? (
									<AlertDialog.Description>
										Confirm only choices you made yourself. One touch of your passkey records all of
										these; its prompt names localhost.
									</AlertDialog.Description>
								) : (
									<>
										<AlertDialog.Description>{cannotSign}</AlertDialog.Description>
										<p>Run these in your own terminal to record the same:</p>
										<div className="commands">
											{items.map((item) => (
												<code key={JSON.stringify(item)}>{commandOf(item)}</code>
											))}
										</div>
									</>
								)}
							</>
						)}
						{message !== undefined && (
							<p className="problem" role="alert">
								{message}
							</p>
						)}
						<div className="dialog-actions">
							{ready && (
								// aria-disabled, not disabled: a button disabled while it has the focus drops it out of
								// the dialog. confirm ignores a press until the batch is ready and while it signs.
								<button
									type="button"
									className="primary"
									aria-disabled={frozen === undefined || signing}
									onClick={() => void confirm()}
								>
									{signing ? "Waiting for your passkey…" : "Confirm with your passkey"}
								</button>
							)}
							<AlertDialog.Close ref={stay}>Change something</AlertDialog.Close>
						</div>
					</AlertDialog.Popup>
				</AlertDialog.Portal>
			</AlertDialog.Root>
		</aside>
	);
}
