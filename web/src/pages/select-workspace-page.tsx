import { Navigate, useNavigate } from "react-router-dom";
import { useWorkspace } from "../workspace/workspace-provider";

export function SelectWorkspacePage() {
	const { availableWorkspaces, selectWorkspace, workspaceRole } =
		useWorkspace();
	const navigate = useNavigate();
	if (workspaceRole && availableWorkspaces.length === 1) {
		return (
			<Navigate
				replace
				to={workspaceRole === "doctor" ? "/doctor" : "/station/orders"}
			/>
		);
	}

	const select = (role: "doctor" | "operator") => {
		selectWorkspace(role);
		navigate(role === "doctor" ? "/doctor" : "/station/orders", {
			replace: true,
		});
	};

	return (
		<div className="auth-canvas">
			<main className="workspace-surface">
				<header className="workspace-header">
					<h1 className="workspace-title">Select workspace</h1>
					<p className="workspace-subtitle">Choose where you want to work.</p>
				</header>

				<ul className="workspace-options">
					{availableWorkspaces.includes("doctor") ? (
						<li className="workspace-card">
							<div className="workspace-card-info">
								<div className="workspace-card-header">
									<h2 className="workspace-card-title">Doctor</h2>
									{workspaceRole === "doctor" && (
										<span className="badge badge-accent">Current</span>
									)}
								</div>
								<p className="workspace-card-desc">
									Register patients, order tests, and review results.
								</p>
							</div>
							<button
								className="btn btn-primary"
								onClick={() => select("doctor")}
								type="button"
							>
								Doctor dashboard
							</button>
						</li>
					) : null}

					{availableWorkspaces.includes("operator") ? (
						<li className="workspace-card">
							<div className="workspace-card-info">
								<div className="workspace-card-header">
									<h2 className="workspace-card-title">Testing Station</h2>
									{workspaceRole === "operator" && (
										<span className="badge badge-accent">Current</span>
									)}
								</div>
								<p className="workspace-card-desc">
									Verify demo identities, prepare samples, and start simulated
									reader runs.
								</p>
							</div>
							<button
								className="btn btn-primary"
								onClick={() => select("operator")}
								type="button"
							>
								Testing station
							</button>
						</li>
					) : null}
				</ul>
			</main>
		</div>
	);
}
