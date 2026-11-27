import { Navigate, Outlet, useLocation } from "react-router-dom";
import { isApiError } from "../api/client";
import { useAuth } from "../auth/auth-provider";
import { ErrorState } from "../components/feedback/error-state";
import { LoadingState } from "../components/feedback/loading-state";
import {
	useWorkspace,
	type WorkspaceRole,
} from "../workspace/workspace-provider";

export function RequireAuthentication() {
	const { isLoading, session } = useAuth();
	const location = useLocation();

	if (isLoading) {
		return <LoadingState label="Restoring session…" />;
	}
	if (!session) {
		return <Navigate replace state={{ from: location }} to="/sign-in" />;
	}
	return <Outlet />;
}

export function RequireWorkspaceRole({
	workspaceRole: requiredRole,
}: {
	workspaceRole: WorkspaceRole;
}) {
	const { workspaceRole } = useWorkspace();
	if (!workspaceRole) {
		return <Navigate replace to="/select-workspace" />;
	}
	if (workspaceRole !== requiredRole) {
		return (
			<Navigate
				replace
				to={workspaceRole === "doctor" ? "/doctor" : "/station/orders"}
			/>
		);
	}
	return <Outlet />;
}

export function RequireWorkspace() {
	const { isLoading, error, availableWorkspaces, retry } = useWorkspace();
	if (isLoading) return <LoadingState label="Loading authorized workspaces…" />;
	if (error) {
		return (
			<section>
				<ErrorState
					detail={
						isApiError(error) && error.status === 403
							? "Your account cannot access this application."
							: "Unable to load your authorized workspaces."
					}
					title="Access unavailable"
				/>
				<button onClick={retry} type="button">
					Retry workspace loading
				</button>
			</section>
		);
	}
	if (availableWorkspaces.length === 0) {
		return (
			<ErrorState
				detail="Your active account has no workspace access."
				title="Access denied"
			/>
		);
	}
	return <Outlet />;
}
