import { type FormEvent, useState } from "react";
import { Navigate, useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "../auth/auth-provider";
import { ErrorState } from "../components/feedback/error-state";
import { LoadingState } from "../components/feedback/loading-state";

export function SignInPage() {
	const { authNotice, isLoading, session, signIn } = useAuth();
	const location = useLocation();
	const navigate = useNavigate();
	const [error, setError] = useState<string | null>(null);
	const [isSubmitting, setIsSubmitting] = useState(false);

	if (isLoading) {
		return (
			<div className="auth-loading-wrap">
				<LoadingState label="Restoring session…" />
			</div>
		);
	}
	if (session) {
		return <Navigate replace to="/select-workspace" />;
	}

	const from = (location.state as { from?: { pathname?: string } } | null)?.from
		?.pathname;
	const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
		event.preventDefault();
		const values = new FormData(event.currentTarget);
		setError(null);
		setIsSubmitting(true);
		try {
			await signIn(
				String(values.get("email") ?? ""),
				String(values.get("password") ?? ""),
			);
			navigate(from ?? "/select-workspace", { replace: true });
		} catch (signInError) {
			setError(
				signInError instanceof Error
					? signInError.message
					: "Unable to sign in.",
			);
		} finally {
			setIsSubmitting(false);
		}
	};

	const hasError = Boolean(error || authNotice);
	const errorId = hasError ? "signin-error" : undefined;

	return (
		<div className="auth-canvas">
			<main className="auth-surface">
				<header className="auth-header">
					<h1 className="auth-title">AptaSense</h1>
					<p className="auth-subtitle">
						Sign in to open your Doctor or Testing Station workspace.
					</p>
				</header>

				{hasError ? (
					<div className="auth-error-wrap" id={errorId}>
						<ErrorState
							detail={error ?? authNotice ?? undefined}
							title="Sign-in failed"
						/>
					</div>
				) : null}

				<form className="auth-form" onSubmit={handleSubmit}>
					<div className="form-field">
						<label className="form-label" htmlFor="auth-email">
							Email
						</label>
						<input
							aria-describedby={errorId}
							aria-invalid={hasError}
							autoComplete="email"
							className="form-input"
							id="auth-email"
							name="email"
							placeholder="name@hospital.org"
							required
							type="email"
						/>
					</div>

					<div className="form-field">
						<label className="form-label" htmlFor="auth-password">
							Password
						</label>
						<input
							aria-describedby={errorId}
							aria-invalid={hasError}
							autoComplete="current-password"
							className="form-input"
							id="auth-password"
							name="password"
							required
							type="password"
						/>
					</div>

					<div className="auth-actions">
						<button
							className="btn btn-primary btn-block"
							disabled={isSubmitting}
							type="submit"
						>
							{isSubmitting ? "Signing in…" : "Sign in"}
						</button>
					</div>
				</form>
			</main>
		</div>
	);
}
