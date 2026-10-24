import { useNavigate } from "react-router-dom";
import { NewOrderPage } from "../features/doctor/order-creation/new-order-page";

export function NewOrderRoutePage() {
	const navigate = useNavigate();
	return (
		<NewOrderPage
			onCreated={() => navigate("/doctor/orders", { replace: true })}
		/>
	);
}
