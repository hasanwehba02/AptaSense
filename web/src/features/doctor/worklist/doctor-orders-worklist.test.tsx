import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, expect, it, vi } from "vitest";
import { DoctorOrdersWorklist } from "./doctor-orders-worklist";

const mocks = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock("../../../api/api-provider", () => ({ useApiClient: () => mocks }));

const order = {
	id: "order-1",
	integrationSourceCode: "HOSPITAL_A",
	externalPatientId: "PAT-1",
	externalOrderId: "EXT-1",
	priority: "URGENT",
	status: "IN_PROGRESS",
	latestOutcome: null,
	resultAvailability: "NONE",
	version: 1,
	orderedAt: "2026-10-20T10:00:00.000Z",
	updatedAt: "2026-10-20T10:00:00.000Z",
};

function renderWorklist() {
	const queryClient = new QueryClient({
		defaultOptions: { queries: { retry: false } },
	});
	return render(
		<QueryClientProvider client={queryClient}>
			<MemoryRouter>
				<DoctorOrdersWorklist />
			</MemoryRouter>
		</QueryClientProvider>,
	);
}

beforeEach(() => mocks.request.mockReset());

it("lists orders with clear status and applies contract filters", async () => {
	mocks.request.mockResolvedValue({ items: [order], nextCursor: null });
	renderWorklist();
	await screen.findByText("PAT-1");
	expect(screen.getByRole("cell", { name: "IN PROGRESS" })).toBeInTheDocument();
	fireEvent.change(screen.getByLabelText("Source code"), {
		target: { value: "hospital_a" },
	});
	fireEvent.change(screen.getByLabelText("Status"), {
		target: { value: "IN_PROGRESS" },
	});
	fireEvent.change(screen.getByLabelText("Ordered from"), {
		target: { value: "2026-10-01T09:00" },
	});
	fireEvent.click(screen.getByRole("button", { name: "Apply filters" }));
	await waitFor(() => expect(mocks.request).toHaveBeenCalledTimes(2));
	expect(mocks.request).toHaveBeenLastCalledWith("get", "/v1/orders", {
		query: expect.objectContaining({
			limit: 25,
			sourceCode: "HOSPITAL_A",
			status: "IN_PROGRESS",
			orderedFrom: expect.any(String),
		}),
	});
});

it("uses an opaque cursor with unchanged filters and resets pagination on filter change", async () => {
	mocks.request.mockImplementation(async (_method, _path, init) =>
		init?.query?.cursor
			? { items: [], nextCursor: null }
			: { items: [order], nextCursor: "opaque-cursor" },
	);
	renderWorklist();
	await screen.findByText("PAT-1");
	fireEvent.click(screen.getByRole("button", { name: "Next" }));
	await screen.findByText("No orders match these filters.");
	expect(mocks.request).toHaveBeenLastCalledWith("get", "/v1/orders", {
		query: { limit: 25, cursor: "opaque-cursor" },
	});
	fireEvent.change(screen.getByLabelText("Status"), {
		target: { value: "REQUESTED" },
	});
	fireEvent.click(screen.getByRole("button", { name: "Apply filters" }));
	await screen.findByText("PAT-1");
	expect(screen.getByText("Page 1")).toBeInTheDocument();
	expect(mocks.request).toHaveBeenLastCalledWith("get", "/v1/orders", {
		query: expect.objectContaining({ status: "REQUESTED", cursor: undefined }),
	});
});

it("prevents malformed source requests", async () => {
	mocks.request.mockResolvedValue({ items: [], nextCursor: null });
	renderWorklist();
	await screen.findByText("No orders match these filters.");
	fireEvent.change(screen.getByLabelText("Source code"), {
		target: { value: "bad source" },
	});
	fireEvent.click(screen.getByRole("button", { name: "Apply filters" }));
	expect(screen.getByRole("alert")).toHaveTextContent("Source code");
	expect(mocks.request).toHaveBeenCalledTimes(1);
});
