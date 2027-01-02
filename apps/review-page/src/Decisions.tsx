// What waits on the user, one block per entry, each where it belongs in the card: the script and
// its hook with their approval, a beat's attempts side by side, the draft's review under the
// draft and its board, a carousel's slides with a note box each. A choice here records nothing
// yet: it joins the batch the user confirms.

import { Radio } from "@base-ui/react/radio";
import { RadioGroup } from "@base-ui/react/radio-group";
import { Toggle } from "@base-ui/react/toggle";
import { ToggleGroup } from "@base-ui/react/toggle-group";
import type { AttemptShown, InboxEntry } from "@shorts-studio/review-contract";
import { useId, useState } from "react";
import { saveSlideNote } from "./api.ts";
import { cropStyle } from "./crop.ts";
import { againWords, type Choice, clock, hasEdits, type Verdict } from "./model.ts";
import { TextField } from "./TextField.tsx";

type Entry<Kind extends InboxEntry["kind"]> = Extract<InboxEntry, { kind: Kind }>;

interface Props<Kind extends InboxEntry["kind"]> {
	readonly entry: Entry<Kind>;
	readonly choice: Choice;
	readonly choose: (change: Partial<Choice>) => void;
}

/** One decision as radio buttons, "Not yet" among them, named by `legend`. */
function DecisionGroup<Value extends string>({
	legend,
	options,
	value,
	onChange,
}: {
	readonly legend: string;
	readonly options: ReadonlyArray<readonly [Value, string]>;
	readonly value: Value | undefined;
	readonly onChange: (value: Value | undefined) => void;
}) {
	const id = useId();
	return (
		<div className="decision">
			<p id={id} className="label">
				{legend}
			</p>
			<RadioGroup
				aria-labelledby={id}
				className="choices"
				value={value ?? ""}
				onValueChange={(chosen) => onChange(chosen === "" ? undefined : (chosen as Value))}
			>
				{[...options, ["" as Value, "Not yet"] as const].map(([option, label]) => (
					// biome-ignore lint/a11y/noLabelWithoutControl: Radio.Root inside is the control; Base UI names it by this label (aria-labelledby).
					<label key={option || "not-yet"} className="choice">
						<Radio.Root value={option} className="radio">
							<Radio.Indicator className="radio-dot" />
						</Radio.Root>
						{label}
					</label>
				))}
			</RadioGroup>
		</div>
	);
}

/** Says that what the user chose on is gone, and what is left of their choice. */
function Changed({
	choice,
	choose,
	editable = true,
}: {
	readonly choice: Choice;
	/** False where the entry has no boxes to edit, though the user may have typed in some before. */
	readonly editable?: boolean;
	readonly choose: (change: Partial<Choice>) => void;
}) {
	const edits = editable && hasEdits(choice);
	return (
		// Always there, so a screen reader hears the words when they come.
		<div role="status">
			{choice.changed === true && (
				<p className="problem">
					This changed since you chose, so your choice was taken back. Look at it, then choose
					again.{edits && " The boxes still have your own text."}
				</p>
			)}
			{choice.changed === true && edits && (
				<button
					type="button"
					className="quiet"
					onClick={(event) => {
						// This button goes with the notice: the focus moves to the text it brought back.
						event.currentTarget.closest(".block")?.querySelector("textarea")?.focus();
						choose({ text: undefined, hook: undefined, prompts: undefined });
					}}
				>
					Show the new text instead of mine
				</button>
			)}
		</div>
	);
}

const REVIEW = [
	["approve", "Approve"],
	["fix", "Ask for fixes"],
	["reject", "Reject"],
] as const;

/** The reference pictures the script's approval lets go out, by character and world. */
function Pictures({ sets }: { readonly sets: Entry<"script">["pictures"] }) {
	if (sets.length === 0) return null;
	return (
		<div className="pictures">
			{sets.map((set) => (
				<figure key={`${set.kind} ${set.name}`}>
					{set.pictures.map((hash, i) => (
						<img
							key={hash}
							src={`pictures/${set.kind}/${set.name}/${hash}`}
							alt={`${set.kind} ${set.name}, ${i + 1} of ${set.pictures.length}`}
							loading="lazy"
							decoding="async"
						/>
					))}
					<figcaption>
						{set.kind} {set.name}
						{set.pictures.length === 0 ? ": no pictures" : ""}
					</figcaption>
				</figure>
			))}
		</div>
	);
}

/**
 * A script the user approved, shown again because a picture or a voice changed since: to read, not
 * to edit. A decision like the others while the next step `waits` for it, else a line to tick.
 */
export function ScriptAgain({
	entry,
	again,
	waits,
	choice,
	choose,
}: Props<"script"> & {
	readonly again: NonNullable<Entry<"script">["again"]>;
	readonly waits: boolean;
}) {
	const approve = choice.decision === "approve" ? "approve" : undefined;
	return (
		<div className="block again">
			{waits && <h3>Script to approve again</h3>}
			<p className={waits ? undefined : "muted"}>{againWords(again, waits)}</p>
			{entry.problem !== undefined && <p className="problem">{entry.problem}</p>}
			<Pictures sets={entry.pictures} />
			<details className="script-text">
				<summary>Read the script</summary>
				{entry.hook !== undefined && <p>Hook: {entry.hook}</p>}
				<p>{entry.text.trim()}</p>
				<ul>
					{entry.beats.map(({ beat, prompt }) => (
						<li key={beat}>
							Beat {beat}: {prompt ?? "no image prompt"}
						</li>
					))}
				</ul>
			</details>
			<Changed choice={choice} choose={choose} editable={false} />
			{entry.problem !== undefined ? null : waits ? (
				<DecisionGroup
					legend="The script, with its pictures and voices as they are now"
					options={[["approve", "Approve again"]]}
					value={approve}
					onChange={(decision) => choose({ decision })}
				/>
			) : (
				<label className="choice">
					<input
						type="checkbox"
						checked={approve !== undefined}
						onChange={(event) => choose({ decision: event.target.checked ? "approve" : undefined })}
					/>
					Approve the script again
				</label>
			)}
		</div>
	);
}

export function ScriptDecision({ entry, choice, choose }: Props<"script">) {
	return (
		<div className="block">
			<h3>Script to approve</h3>
			{entry.problem !== undefined && <p className="problem">{entry.problem}</p>}
			<TextField
				label="Script"
				rows={Math.min(20, Math.max(3, (choice.text ?? entry.text).split("\n").length + 1))}
				value={choice.text ?? entry.text}
				onChange={(text) => choose({ text })}
			/>
			<TextField
				label="Hook"
				hint="The title shown on screen over the first beats."
				value={choice.hook ?? entry.hook ?? ""}
				onChange={(hook) => choose({ hook })}
			/>
			<p className="hint">Each beat's image prompt is on its tile, above.</p>
			<Pictures sets={entry.pictures} />
			<Changed choice={choice} choose={choose} />
			<DecisionGroup
				legend="The script, its prompts and pictures"
				options={[["approve", "Approve"]]}
				value={choice.decision === "approve" ? "approve" : undefined}
				onChange={(decision) => choose({ decision })}
			/>
		</div>
	);
}

/** The looks offered for the opening, side by side, each with its world and cost, to pick one. */
export function LookDecision({ entry, choice, choose }: Props<"look">) {
	return (
		<div className="block">
			<h3>A look for the opening</h3>
			<div className="attempts">
				{entry.offers.map((offer) => (
					<figure key={offer.id} className="attempt">
						<img
							src={`files/${entry.post}/attempts/${offer.id}`}
							alt={`The opening in ${offer.world}`}
							width={240}
							height={427}
							loading="lazy"
							decoding="async"
						/>
						<figcaption>
							{offer.world}
							{offer.cost === undefined ? "" : <span className="muted"> {offer.cost}</span>}
						</figcaption>
					</figure>
				))}
			</div>
			<Changed choice={choice} choose={choose} />
			<DecisionGroup
				legend="The look the whole video is drawn in"
				options={entry.offers.map((offer) => [offer.world, offer.world] as const)}
				value={choice.look}
				onChange={(look) => choose({ look })}
			/>
		</div>
	);
}

export function AttemptsDecision({ entry, choice, choose }: Props<"attempts">) {
	const verdicts = choice.verdicts ?? {};
	const picture = ({ id, prompt, focus }: AttemptShown, label: string) => (
		<img
			src={`files/${entry.post}/attempts/${id}`}
			alt={`${label}: ${prompt ?? "no prompt recorded"}`}
			style={cropStyle(focus)}
			width={240}
			height={427}
			loading="lazy"
			decoding="async"
		/>
	);
	return (
		<div className="block">
			<h3>Beat {entry.beat}'s images</h3>
			<Changed choice={choice} choose={choose} />
			<div className="attempts">
				{entry.current !== undefined && (
					<figure className="attempt">
						{picture(entry.current, "Shown now")}
						<figcaption>
							Shown now <span className="muted">{entry.current.model}</span>
						</figcaption>
					</figure>
				)}
				{entry.candidates.map((attempt, i) => (
					<figure key={attempt.id} className="attempt">
						{picture(attempt, `Option ${i + 1}`)}
						<figcaption>
							Option {i + 1}{" "}
							<span className="muted">
								{attempt.model}
								{attempt.world === undefined ? "" : `, world ${attempt.world}`}, {attempt.id}
							</span>
						</figcaption>
						<ToggleGroup
							className="verdict"
							aria-label={`Option ${i + 1}: pick or reject`}
							value={verdicts[attempt.id] === undefined ? [] : [verdicts[attempt.id] as Verdict]}
							onValueChange={([verdict]) =>
								choose({ verdicts: { ...verdicts, [attempt.id]: verdict as Verdict | undefined } })
							}
						>
							<Toggle value="pick" className="toggle">
								Pick
							</Toggle>
							<Toggle value="reject" className="toggle">
								Reject
							</Toggle>
						</ToggleGroup>
					</figure>
				))}
			</div>
		</div>
	);
}

export function DraftDecision({ entry, choice, choose }: Props<"draft">) {
	const left = choice.leaveNotes ?? [];
	return (
		<div className="block">
			<h3>Draft to review</h3>
			{entry.soundWarning !== undefined && <p className="problem">{entry.soundWarning}</p>}
			{entry.notes.length > 0 && (
				<fieldset className="taken-in">
					<legend className="label">Notes the review takes in</legend>
					{entry.notes.map((note) => (
						<label key={note.id} className="choice">
							<input
								type="checkbox"
								checked={!left.includes(note.id)}
								onChange={(event) =>
									choose({
										leaveNotes: event.target.checked
											? left.filter((id) => id !== note.id)
											: [...left, note.id],
									})
								}
							/>
							{clock(note.frame)}
							{note.beat === undefined ? "" : `, beat ${note.beat}`}
							{note.draftHash === entry.version ? "" : " (an earlier draft)"}: {note.text}
						</label>
					))}
				</fieldset>
			)}
			<Changed choice={choice} choose={choose} />
			<DecisionGroup
				legend="The draft"
				options={REVIEW}
				value={choice.decision}
				onChange={(decision) => choose({ decision })}
			/>
			<TextField
				label="Note on the whole draft"
				rows={2}
				value={choice.note ?? ""}
				onChange={(note) => choose({ note })}
			/>
		</div>
	);
}

export function CarouselDecision({
	entry,
	choice,
	choose,
	onSaved,
}: Props<"carousel"> & { readonly onSaved: () => void }) {
	const platform = entry.platform === "tiktok" ? "TikTok" : "Instagram";
	return (
		<div className="block">
			<h3>{platform} slides to review</h3>
			<ol className="slides">
				{entry.titles.map((title, i) => (
					<Slide
						key={`${entry.version} ${i + 1}`}
						entry={entry}
						n={i + 1}
						title={title}
						notes={entry.notes.filter((note) => note.slide === i + 1)}
						onSaved={onSaved}
					/>
				))}
			</ol>
			<Changed choice={choice} choose={choose} />
			<DecisionGroup
				legend={`The ${platform} carousel`}
				options={REVIEW}
				value={choice.decision}
				onChange={(decision) => choose({ decision })}
			/>
			<TextField
				label="Note on the whole carousel"
				rows={2}
				value={choice.note ?? ""}
				onChange={(note) => choose({ note })}
			/>
		</div>
	);
}

/** One slide with its own note box, saved at once on that slide. */
function Slide({
	entry,
	n,
	title,
	notes,
	onSaved,
}: {
	readonly entry: Entry<"carousel">;
	readonly n: number;
	readonly title: string;
	readonly notes: Entry<"carousel">["notes"];
	readonly onSaved: () => void;
}) {
	const [text, setText] = useState("");
	const [status, setStatus] = useState("");
	const save = async () => {
		if (!text.trim()) return;
		try {
			await saveSlideNote(entry.post, {
				platform: entry.platform,
				slide: n,
				render: entry.version,
				text,
			});
			setText("");
			setStatus("Saved: the review takes it in.");
			onSaved();
		} catch (error) {
			setStatus(error instanceof Error ? error.message : String(error));
		}
	};
	return (
		<li className="slide">
			<img
				src={`files/${entry.post}/slides/${entry.platform}/${n}?v=${encodeURIComponent(entry.version)}`}
				alt={`Slide ${n}: ${title}`}
				loading="lazy"
				decoding="async"
			/>
			{notes.map((note) => (
				<p key={note.id} className="note">
					{note.text}
				</p>
			))}
			<TextField label={`Note on slide ${n}`} rows={2} value={text} onChange={setText} />
			{/* aria-disabled, not disabled: saving empties the box, and a disabled button would drop
			    the focus of the user who just pressed it. save ignores an empty note. */}
			<button type="button" onClick={() => void save()} aria-disabled={!text.trim()}>
				Save note<span className="visually-hidden"> on slide {n}</span>
			</button>
			<p className="status" role="status">
				{status}
			</p>
		</li>
	);
}
