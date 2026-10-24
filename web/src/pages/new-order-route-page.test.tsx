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

it("navigates to the doctor worklist after order creation", () => {
	render(
		<MemoryRouter initialEntries={["/doctor/orders/new"]}>
			<Routes>
				<Route element={<NewOrderRoutePage />} path="/doctor/orders/new" />
				<Route element={<h1>Doctor orders</h1>} path="/doctor/orders" />
			</Routes>
		</MemoryRouter>,
	);

	fireEvent.click(screen.getByRole("button", { name: "Complete order" }));

	expect(
		screen.getByRole("heading", { name: "Doctor orders" }),
	).toBeInTheDocument();
});
