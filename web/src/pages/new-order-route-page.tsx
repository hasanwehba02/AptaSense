import { useNavigate } from "react-router-dom";
import { NewOrderPage } from "../features/doctor/order-creation/new-order-page";
import { useWorkspace } from "../workspace/workspace-provider";

export function NewOrderRoutePage() {
	const navigate = useNavigate();
	const { orderSources } = useWorkspace();
	return (
		<NewOrderPage
			sources={orderSources}
			onCreated={(orderId) =>
				navigate(`/doctor/orders/${orderId}`, { replace: true })
			}
		/>
	);
}
