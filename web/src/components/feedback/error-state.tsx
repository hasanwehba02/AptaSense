import type { ReactNode } from "react";

export function ErrorState({
	title,
	detail,
	action,
}: {
	title: string;
	detail?: string;
	action?: ReactNode;
}) {
	return (
		<section aria-live="assertive" className="error-state" role="alert">
			<div className="error-state-header">
				<span aria-hidden="true" className="error-state-icon">
					!
				</span>
				<h2 className="error-state-title">{title}</h2>
			</div>
			{detail ? <p className="error-state-detail">{detail}</p> : null}
			{action ? <div className="error-state-action">{action}</div> : null}
		</section>
	);
}
