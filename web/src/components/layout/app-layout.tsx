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

	const isDoctor = workspaceRole === "doctor";
	const homePath = isDoctor ? "/doctor" : "/station/orders";

	return (
		<div className="app-shell">
			<a className="skip-link" href="#main-content">
				Skip to main content
			</a>

			<header className="app-header">
				<div className="app-header-inner">
					<div className="app-header-brand-group">
						<Link className="header-brand-link" to={homePath}>
							<span className="header-brand-title">AptaSense</span>
							<span className="header-brand-role">
								{isDoctor ? "Doctor" : "Testing Station"}
							</span>
						</Link>
					</div>

					<nav aria-label="Primary navigation" className="header-nav">
						<NavLink className="nav-link" end={isDoctor} to={homePath}>
							{isDoctor ? "Doctor dashboard" : "Station queue"}
						</NavLink>

						{isDoctor ? (
							<>
								<NavLink className="nav-link" end to="/doctor/orders">
									Orders
								</NavLink>
								<NavLink className="nav-link" to="/doctor/orders/new">
									New test
								</NavLink>
							</>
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
