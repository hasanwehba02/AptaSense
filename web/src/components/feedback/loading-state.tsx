export function LoadingState({
	label = "Loading…",
	variant = "block",
}: {
	label?: string;
	variant?: "block" | "inline";
}) {
	return (
		<div
			aria-live="polite"
			className={`loading-state loading-state--${variant}`}
			role="status"
		>
			<span aria-hidden="true" className="loading-spinner" />
			<span className="loading-label">{label}</span>
		</div>
	);
}
