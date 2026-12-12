// A labelled text box, one line or several, with an optional hint read with it. Plain elements:
// Base UI's Field.Control renders only an <input>, and most boxes here hold paragraphs.

import { type KeyboardEvent, useId } from "react";

interface Props {
	readonly label: string;
	readonly value: string;
	readonly onChange: (value: string) => void;
	/** Rows for a box of several lines; none for a one-line box. */
	readonly rows?: number;
	readonly hint?: string;
	/** A fixed id, for a box the page moves the focus to. */
	readonly id?: string;
	readonly onKeyDown?: (event: KeyboardEvent<HTMLTextAreaElement>) => void;
	readonly disabled?: boolean;
}

export function TextField({ label, value, onChange, rows, hint, id, onKeyDown, disabled }: Props) {
	const ownId = useId();
	const boxId = id ?? ownId;
	const hintId = `${boxId}-hint`;
	const described = hint === undefined ? {} : { "aria-describedby": hintId };
	return (
		<div className="field">
			<label className="label" htmlFor={boxId}>
				{label}
			</label>
			{rows === undefined ? (
				<input
					id={boxId}
					type="text"
					value={value}
					disabled={disabled}
					onChange={(event) => onChange(event.target.value)}
					{...described}
				/>
			) : (
				<textarea
					id={boxId}
					rows={rows}
					value={value}
					disabled={disabled}
					onChange={(event) => onChange(event.target.value)}
					onKeyDown={onKeyDown}
					{...described}
				/>
			)}
			{hint !== undefined && (
				<p id={hintId} className="hint">
					{hint}
				</p>
			)}
		</div>
	);
}
