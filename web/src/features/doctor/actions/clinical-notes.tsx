import { type FormEvent, useState } from "react";

export type ClinicalNote = {
	id: string;
	authorId: string;
	text: string;
	createdAt: string;
};

export function ClinicalNotes({
	notes,
	onAdd,
	disabled = false,
	loading = false,
	error,
}: {
	notes: ClinicalNote[];
	onAdd: (text: string) => void | Promise<void>;
	disabled?: boolean;
	loading?: boolean;
	error?: string;
}) {
	const [text, setText] = useState("");
	const [submitting, setSubmitting] = useState(false);
	async function submit(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		const value = text.trim();
		if (!value || value.length > 4000 || submitting || disabled) return;
		setSubmitting(true);
		try {
			await onAdd(value);
			setText("");
		} finally {
			setSubmitting(false);
		}
	}
	return (
		<section className="sidebar-panel" aria-labelledby="clinical-notes-title">
			<h2 id="clinical-notes-title" className="sidebar-panel-title">
				Clinical notes
			</h2>
			{loading ? <p role="status">Loading notes…</p> : null}
			{notes.length ? (
				<div className="clinical-notes-list">
					{notes.map((note) => (
						<article className="clinical-note" key={note.id}>
							<p className="clinical-note-text">{note.text}</p>
							<p className="clinical-note-meta">
								<time dateTime={note.createdAt}>
									{new Date(note.createdAt).toLocaleString()}
								</time>{" "}
								· {note.authorId}
							</p>
						</article>
					))}
				</div>
			) : (
				<p className="text-muted">No clinical notes recorded.</p>
			)}
			<form className="clinical-notes-form" onSubmit={submit}>
				<label htmlFor="clinical-note">Add a note</label>
				<textarea
					id="clinical-note"
					maxLength={4000}
					value={text}
					onChange={(event) => setText(event.target.value)}
				/>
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
