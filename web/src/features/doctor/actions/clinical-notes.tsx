import { type FormEvent, useState } from "react";

export type ClinicalNote = {
	id: string;
	authorId: string;
	text: string;
	createdAt: string;
	kind?: "DOCTOR" | "STATION";
	sharedWithStation?: boolean;
};

export function ClinicalNotes({
	notes,
	onAdd,
	disabled = false,
	loading = false,
	error,
	station = false,
}: {
	notes: ClinicalNote[];
	onAdd: (text: string, shareWithStation: boolean) => void | Promise<void>;
	disabled?: boolean;
	loading?: boolean;
	error?: string;
	station?: boolean;
}) {
	const [text, setText] = useState("");
	const [shareWithStation, setShareWithStation] = useState(false);
	const [submitting, setSubmitting] = useState(false);
	async function submit(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		const value = text.trim();
		if (!value || value.length > 4000 || submitting || disabled) return;
		setSubmitting(true);
		try {
			await onAdd(value, shareWithStation);
			setText("");
			setShareWithStation(false);
		} catch {
			// The caller displays the request error. Keep the draft for retry.
		} finally {
			setSubmitting(false);
		}
	}
	return (
		<section className="sidebar-panel" aria-labelledby="clinical-notes-title">
			<h2 id="clinical-notes-title" className="sidebar-panel-title">
				{station ? "Testing Station notes" : "Order notes"}
			</h2>
			{station && (
				<p className="note-handoff-hint">
					Read handoff notes or leave an update for the Doctor.
				</p>
			)}
			{loading ? <p role="status">Loading notes…</p> : null}
			{notes.length ? (
				<div className="clinical-notes-list">
					{notes.map((note) => (
						<article className="clinical-note" key={note.id}>
							<p className="clinical-note-text">{note.text}</p>
							<p className="clinical-note-meta">
								<time dateTime={note.createdAt}>
									{new Date(note.createdAt).toLocaleString()}
								</time>
								{" · "}
								{note.kind === "STATION" ? "Testing Station" : "Doctor"}
								{!station &&
									note.kind !== "STATION" &&
									note.sharedWithStation &&
									" · Shared with Testing Station"}
							</p>
						</article>
					))}
				</div>
			) : (
				<p className="text-muted">No notes yet.</p>
			)}
			<form className="clinical-notes-form" onSubmit={submit}>
				<label htmlFor="clinical-note">Add a note</label>
				<textarea
					id="clinical-note"
					maxLength={4000}
					rows={4}
					placeholder={
						station
							? "Add a testing or handoff note…"
							: "Add an observation or follow-up…"
					}
					value={text}
					onChange={(event) => setText(event.target.value)}
				/>
				{!station && (
					<label className="note-audience">
						<input
							type="checkbox"
							checked={shareWithStation}
							onChange={(event) => setShareWithStation(event.target.checked)}
						/>{" "}
						Share with Testing Station
					</label>
				)}
				<button
					className="btn btn-primary"
					type="submit"
					disabled={disabled || submitting || !text.trim()}
				>
					Add note
				</button>
			</form>
			{submitting ? <p role="status">Saving note…</p> : null}
			{error ? <p role="alert">{error}</p> : null}
		</section>
	);
}
