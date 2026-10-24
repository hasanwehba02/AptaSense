import { Link } from "react-router-dom";

export function DoctorDashboardPage() {
	return (
		<section className="doctor-dashboard">
			<div className="page-title-band">
				<div className="page-title-row">
					<h1 className="page-title">Doctor dashboard</h1>
				</div>
				<p className="page-context">
					Respiratory virus research panel — synthetic data only
				</p>
			</div>

			<p>
				Review submitted respiratory test orders, track processing status, and
				view eight-channel panel results. This platform processes simulated
				synthetic data; results are not for clinical use or patient care.
			</p>

			<div className="doctor-dashboard-actions">
				<Link to="/doctor/orders" className="btn btn-primary">
					View orders
				</Link>
				<Link to="/doctor/orders/new" className="btn btn-secondary">
					Create test order
				</Link>
			</div>
		</section>
	);
}
