import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { expect, it, vi } from "vitest";
import { NewOrderRoutePage } from "./new-order-route-page";

vi.mock("../features/doctor/order-creation/new-order-page", () => ({
	NewOrderPage: ({ onCreated }: { onCreated: (orderId: string) => void }) => (
		<button onClick={() => onCreated("order-1")} type="button">
			Complete order
		</button>
	),
}));

vi.mock("../workspace/workspace-provider", () => ({
	useWorkspace: () => ({ orderSources: [] }),
}));

it("opens the new order after creation", () => {
	render(
		<MemoryRouter initialEntries={["/doctor/orders/new"]}>
			<Routes>
				<Route element={<NewOrderRoutePage />} path="/doctor/orders/new" />
				<Route
					element={<h1>Order details</h1>}
					path="/doctor/orders/:orderId"
				/>
			</Routes>
		</MemoryRouter>,
	);

	fireEvent.click(screen.getByRole("button", { name: "Complete order" }));

	expect(
		screen.getByRole("heading", { name: "Order details" }),
	).toBeInTheDocument();
});
