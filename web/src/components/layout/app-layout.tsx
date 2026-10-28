import { Link, NavLink, Outlet, useNavigate } from "react-router-dom";
import { useAuth } from "../../auth/auth-provider";
import { useWorkspace } from "../../workspace/workspace-provider";

export function AppLayout() {
	const { signOut } = useAuth();
	const { availableWorkspaces, workspaceRole } = useWorkspace();
	const navigate = useNavigate();

	const handleSignOut = async () => {
		await signOut();
		navigate("/sign-in", { replace: true });
	};

	const dashboardPath = workspaceRole === "doctor" ? "/doctor" : "/station";
	const dashboardLabel =
		workspaceRole === "doctor" ? "Doctor dashboard" : "Testing station";

	return (
		<div className="app-shell">
			<a className="skip-link" href="#main-content">
				Skip to main content
			</a>
			<div
				aria-label="Clinical simulation disclaimer"
				className="disclaimer-bar"
				role="note"
			>
				<div className="disclaimer-bar-inner">
					<span className="disclaimer-badge">SIMULATION PLATFORM</span>
					<span className="disclaimer-text">
						Synthetic respiratory virus research data · Not for diagnostic use
						or patient care
					</span>
				</div>
			</div>

			<header className="app-header">
				<div className="app-header-inner">
					<div className="app-header-brand-group">
						<Link className="header-brand-link" to={dashboardPath}>
							<span className="header-brand-title">
								Respiratory Virus Platform
							</span>
							<span className="header-brand-role">
								{workspaceRole === "doctor"
									? "Doctor Workstation"
									: "Station Workstation"}
							</span>
						</Link>
					</div>

					<nav aria-label="Primary navigation" className="header-nav">
						<NavLink
							className={({ isActive }) =>
								`nav-link ${isActive ? "nav-link--active" : ""}`
							}
							end={workspaceRole === "doctor"}
							to={dashboardPath}
						>
							{dashboardLabel}
						</NavLink>

						{workspaceRole === "doctor" ? (
							<>
								<NavLink
									className={({ isActive }) =>
										`nav-link ${isActive ? "nav-link--active" : ""}`
									}
									end
									to="/doctor/orders"
								>
									Orders worklist
								</NavLink>
								<NavLink
									className={({ isActive }) =>
										`nav-link ${isActive ? "nav-link--active" : ""}`
									}
									to="/doctor/orders/new"
								>
									New order
								</NavLink>
							</>
						) : null}

						{workspaceRole === "operator" ? (
							<NavLink
								className={({ isActive }) =>
									`nav-link ${isActive ? "nav-link--active" : ""}`
								}
								to="/station/orders"
							>
								Station queue
							</NavLink>
						) : null}

						{availableWorkspaces.length > 1 ? (
							<Link
								className="nav-link nav-link--secondary"
								to="/select-workspace"
							>
								Switch workspace
							</Link>
						) : null}

						<button
							className="btn btn-secondary btn-sm header-signout-btn"
							onClick={() => void handleSignOut()}
							type="button"
						>
							Sign out
						</button>
					</nav>
				</div>
			</header>

			<main className="app-main" id="main-content" tabIndex={-1}>
				<Outlet />
			</main>
		</div>
	);
}
