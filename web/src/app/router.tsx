import {
	createBrowserRouter,
	Navigate,
	RouterProvider,
} from "react-router-dom";
import { AppLayout } from "../components/layout/app-layout";
import { DoctorDashboardPage } from "../pages/doctor-dashboard-page";
import {
	DoctorOrderDetailPage,
	DoctorOrderResultsPage,
} from "../pages/doctor-order-detail-page";
import { DoctorOrdersPage } from "../pages/doctor-orders-page";
import { NewOrderRoutePage } from "../pages/new-order-route-page";
import { SelectWorkspacePage } from "../pages/select-workspace-page";
import { SignInPage } from "../pages/sign-in-page";
import { StationDashboardPage } from "../pages/station-dashboard-page";
import { StationOrderDetailPage } from "../pages/station-order-detail-page";
import {
	RequireAuthentication,
	RequireWorkspace,
	RequireWorkspaceRole,
} from "./route-guards";

const router = createBrowserRouter([
	{ path: "/sign-in", element: <SignInPage /> },
	{
		element: <RequireAuthentication />,
		children: [
			{
				element: <RequireWorkspace />,
				children: [
					{ path: "/select-workspace", element: <SelectWorkspacePage /> },
					{
						element: <AppLayout />,
						children: [
							{
								element: <RequireWorkspaceRole workspaceRole="doctor" />,
								children: [
									{ path: "/doctor", element: <DoctorDashboardPage /> },
									{ path: "/doctor/orders", element: <DoctorOrdersPage /> },
									{
										path: "/doctor/orders/:orderId",
										element: <DoctorOrderDetailPage />,
									},
									{
										path: "/doctor/orders/:orderId/results",
										element: <DoctorOrderResultsPage />,
									},
									{
										path: "/doctor/orders/new",
										element: <NewOrderRoutePage />,
									},
								],
							},
							{
								element: <RequireWorkspaceRole workspaceRole="operator" />,
								children: [
									{
										path: "/station",
										element: <Navigate replace to="/station/orders" />,
									},
									{
										path: "/station/orders",
										element: <StationDashboardPage />,
									},
									{
										path: "/station/orders/:orderId",
										element: <StationOrderDetailPage />,
									},
								],
							},
						],
					},
				],
			},
		],
	},
	{ path: "*", element: <Navigate replace to="/sign-in" /> },
]);

export function AppRouter() {
	return <RouterProvider router={router} />;
}
