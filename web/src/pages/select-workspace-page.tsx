import { Navigate, useNavigate } from "react-router-dom";
import { useWorkspace } from "../workspace/workspace-provider";

export function SelectWorkspacePage() {
	const { availableWorkspaces, selectWorkspace, workspaceRole } =
		useWorkspace();
	const navigate = useNavigate();
	if (workspaceRole) {
		return (
			<Navigate
				replace
				to={workspaceRole === "doctor" ? "/doctor" : "/station"}
			/>
		);
	}

	const select = (role: "doctor" | "operator") => {
		selectWorkspace(role);
		navigate(role === "doctor" ? "/doctor" : "/station", { replace: true });
	};

	return (
		<div className="auth-canvas">
			<main className="workspace-surface">
				<header className="workspace-header">
					<div className="auth-disclaimer-pill" role="note">
						<span className="badge badge-neutral">Workstation Access</span>
						<span className="auth-disclaimer-text">
							Synthetic Research Session
						</span>
					</div>
					<h1 className="workspace-title">Select workspace</h1>
					<p className="workspace-subtitle">
						Choose an authorized workspace for this session. Your assigned
						permissions determine accessible controls.
					</p>
				</header>

				<ul className="workspace-options">
					{availableWorkspaces.includes("doctor") ? (
						<li className="workspace-card">
							<div className="workspace-card-info">
								<div className="workspace-card-header">
									<h2 className="workspace-card-title">
										Physician Workstation
									</h2>
									<span className="badge badge-accent">Authorized</span>
								</div>
								<p className="workspace-card-desc">
									Manage orders, review verified sample attempts, and interpret
									finalized eight-channel viral panels.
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
									<span className="badge badge-accent">Authorized</span>
								</div>
								<p className="workspace-card-desc">
									Verify patient presentation, register sample cartridges, and
									manage simulator reader runs.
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

				<footer className="workspace-footer">
					<p className="workspace-footer-note">
						Simulated data only. Access rights are governed by hospital source
						authorization policies.
					</p>
				</footer>
			</main>
		</div>
	);
}
