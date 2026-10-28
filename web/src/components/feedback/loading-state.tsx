export function LoadingState({
	label = "Loading…",
	variant = "block",
}: {
	label?: string;
	variant?: "block" | "inline";
}) {
	if (variant === "inline") {
		return (
			<div
				aria-live="polite"
				className="loading-state loading-state--inline"
				role="status"
			>
				<span aria-hidden="true" className="loading-spinner" />
				<span className="loading-label">{label}</span>
			</div>
		);
	}

	return (
		<div
			aria-live="polite"
			className="loading-state loading-state--block"
			role="status"
		>
			<span className="visually-hidden">{label}</span>
			<span aria-hidden="true" className="loading-skeleton">
				<span className="loading-skeleton-bar loading-skeleton-bar--title" />
				<span className="loading-skeleton-bar loading-skeleton-bar--medium" />
				<span className="loading-skeleton-bar loading-skeleton-bar--short" />
				<span className="loading-skeleton-panel" />
			</span>
		</div>
	);
}
