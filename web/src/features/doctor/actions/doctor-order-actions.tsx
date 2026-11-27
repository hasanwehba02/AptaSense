import { type FormEvent, useState } from "react";

type ActionProps = { disabled?: boolean; loading?: boolean; error?: string };

function ReasonAction({
	label,
	id,
	disabled,
	loading,
	error,
	onConfirm,
}: ActionProps & {
	label: string;
	id: string;
	onConfirm: (reason: string) => void | Promise<void>;
}) {
	const [reason, setReason] = useState("");
	const [submitting, setSubmitting] = useState(false);
	async function submit(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		const value = reason.trim();
		if (!value || value.length > 1000 || submitting || disabled) return;
		setSubmitting(true);
		try {
			await onConfirm(value);
			setReason("");
		} catch {
			// The parent displays the request error. Keep the reason for retry.
		} finally {
			setSubmitting(false);
		}
	}
	return (
		<form className="order-action-form" onSubmit={submit}>
			<p className="order-action-title">{label}</p>
			<label htmlFor={`${id}-reason`}>{label} reason</label>
			<textarea
				id={`${id}-reason`}
				maxLength={1000}
				value={reason}
				onChange={(event) => setReason(event.target.value)}
			/>
			<button
				className="btn btn-danger"
				type="submit"
				disabled={disabled || loading || submitting || !reason.trim()}
			>
				{loading || submitting ? `${label}…` : label}
			</button>
			{error ? <p role="alert">{error}</p> : null}
		</form>
	);
}

export function DoctorOrderActions({
	retrySamples = [],
	onRetry,
	onCancel,
	onClose,
	disabled = false,
	loadingAction,
	error,
}: ActionProps & {
	retrySamples?: readonly { id: string; sampleCode: string }[];
	onRetry?: (sampleId: string, reason: string) => void | Promise<void>;
	onCancel?: (reason: string) => void | Promise<void>;
	onClose?: (reason: string) => void | Promise<void>;
	loadingAction?: "retry" | "cancel" | "close";
}) {
	const [sampleId, setSampleId] = useState("");
	const [retryReason, setRetryReason] = useState("");
	const [retrying, setRetrying] = useState(false);
	async function retry(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		const reason = retryReason.trim();
		if (
			!onRetry ||
			!retrySamples.some((sample) => sample.id === sampleId) ||
			!reason ||
			reason.length > 1000 ||
			retrying ||
			disabled
		)
			return;
		setRetrying(true);
		try {
			await onRetry(sampleId, reason);
			setRetryReason("");
		} catch {
			// The parent displays the request error. Keep the sample and reason.
		} finally {
			setRetrying(false);
		}
	}
	return (
		<details className="sidebar-panel test-actions">
			<summary>Order actions</summary>
			{onRetry && retrySamples.length > 0 && (
				<form className="order-action-form" onSubmit={retry}>
					<p className="order-action-title">Retry sample</p>
					<label htmlFor="retry-sample-id">Sample</label>
					<select
						id="retry-sample-id"
						value={sampleId}
						onChange={(event) => setSampleId(event.target.value)}
					>
						<option value="">Choose a sample</option>
						{retrySamples.map((sample) => (
							<option key={sample.id} value={sample.id}>
								{sample.sampleCode}
							</option>
						))}
					</select>
					<label htmlFor="retry-reason">Retry reason</label>
					<textarea
						id="retry-reason"
						maxLength={1000}
						value={retryReason}
						onChange={(event) => setRetryReason(event.target.value)}
					/>
					<button
						className="btn btn-primary"
						type="submit"
						disabled={
							disabled ||
							retrying ||
							loadingAction === "retry" ||
							!retrySamples.some((sample) => sample.id === sampleId) ||
							!retryReason.trim()
						}
					>
						{retrying || loadingAction === "retry"
							? "Retrying…"
							: "Retry sample"}
					</button>
				</form>
			)}
			{onCancel && (
				<ReasonAction
					id="cancel-order"
					label="Cancel order"
					disabled={disabled}
					loading={loadingAction === "cancel"}
					onConfirm={onCancel}
				/>
			)}
			{onClose && (
				<ReasonAction
					id="close-order"
					label="Close order"
					disabled={disabled}
					loading={loadingAction === "close"}
					onConfirm={onClose}
				/>
			)}
			{error ? <p role="alert">{error}</p> : null}
		</details>
	);
}
