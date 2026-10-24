import { Link } from "react-router-dom";
import { DoctorOrdersWorklist } from "../features/doctor/worklist/doctor-orders-worklist";

export function DoctorOrdersPage() {
	return (
		<section>
			<header>
				<h1>Doctor orders</h1>
				<Link to="/doctor/orders/new">Create test order</Link>
			</header>
			<DoctorOrdersWorklist />
		</section>
	);
}
