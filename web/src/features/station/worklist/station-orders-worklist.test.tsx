import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, expect, it, vi } from "vitest";
import { ApiError } from "../../../api/client";
import { StationOrdersWorklist } from "./station-orders-worklist";

const mocks = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock("../../../api/api-provider", () => ({ useApiClient: () => mocks }));

const stationOrder = {
	id: "order-1",
	integrationSourceCode: "HOSPITAL_A",
	externalOrderId: "EXTERNAL-1",
	priority: "URGENT",
	status: "IN_PROGRESS",
	version: 2,
	orderedAt: "2026-10-20T10:00:00.000Z",
	updatedAt: "2026-10-20T10:10:00.000Z",
	sampleStatus: {
		total: 2,
		registered: 2,
		verified: 1,
		rejected: 0,
		consumed: 1,
		discarded: 0,
	},
	activeAttempt: {
		id: "attempt-1",
		sampleId: "sample-1",
		deviceId: null,
		attemptNumber: 1,
		status: "RUNNING",
		createdAt: "2026-10-20T10:05:00.000Z",
		startedAt: "2026-10-20T10:06:00.000Z",
		deadlineAt: null,
	},
};

function renderWorklist() {
	const queryClient = new QueryClient({
		defaultOptions: { queries: { retry: false } },
	});
	return render(
		<QueryClientProvider client={queryClient}>
			<MemoryRouter>
				<StationOrdersWorklist />
			</MemoryRouter>
		</QueryClientProvider>,
	);
}

beforeEach(() => mocks.request.mockReset());

it("requests all tests by default and links to completed tests", async () => {
	mocks.request.mockResolvedValue({
		items: [
			{
				...stationOrder,
				testId: "T-0001",
				status: "COMPLETED",
				activeAttempt: null,
			},
		],
		nextCursor: null,
	});
	renderWorklist();
	expect(await screen.findByRole("link", { name: "T-0001" })).toHaveAttribute(
		"href",
		"/station/orders/order-1",
	);
	expect(screen.getByLabelText("Status")).toHaveValue("ALL");
	expect(mocks.request).toHaveBeenCalledWith("get", "/v1/station/orders", {
		query: expect.objectContaining({ status: "ALL" }),
	});
});

it("shows only operational queue fields and links by order ID", async () => {
	mocks.request.mockResolvedValue({ items: [stationOrder], nextCursor: null });
	renderWorklist();
	await screen.findByRole("link", { name: "Open order" });
	expect(screen.getByText("HOSPITAL_A")).toBeInTheDocument();
	expect(screen.getByText(/2 total/)).toBeInTheDocument();
	expect(screen.getByText(/RUNNING · attempt 1/)).toBeInTheDocument();
	expect(screen.getByRole("link", { name: "Open order" })).toHaveAttribute(
		"href",
		"/station/orders/order-1",
	);
	expect(document.body).not.toHaveTextContent(
		/EXTERNAL-1|patient|DOB|result|interpretation/i,
	);
});

it("sends supported filters and carries an opaque cursor unchanged", async () => {
	mocks.request.mockImplementation(async (_method, _path, init) =>
		init?.query?.cursor
			? { items: [], nextCursor: null }
			: { items: [stationOrder], nextCursor: "opaque-cursor" },
	);
	renderWorklist();
	await screen.findByRole("link", { name: "Open order" });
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
	await screen.findByRole("link", { name: "Open order" });
	expect(mocks.request).toHaveBeenLastCalledWith("get", "/v1/station/orders", {
		query: expect.objectContaining({
			limit: 25,
			sourceCode: "HOSPITAL_A",
			status: "IN_PROGRESS",
			orderedFrom: expect.any(String),
		}),
	});
	fireEvent.click(screen.getByRole("button", { name: "Next" }));
	await screen.findByText("No orders match these filters.");
	expect(mocks.request).toHaveBeenLastCalledWith("get", "/v1/station/orders", {
		query: expect.objectContaining({
			limit: 25,
			sourceCode: "HOSPITAL_A",
			status: "IN_PROGRESS",
			cursor: "opaque-cursor",
		}),
	});
});

it("shows forbidden access without retry and offers retry for other failures", async () => {
	mocks.request.mockRejectedValueOnce(new ApiError(403, "FORBIDDEN", "Denied"));
	const view = renderWorklist();
	await screen.findByText("Access denied");
	expect(
		screen.queryByRole("button", { name: "Try again" }),
	).not.toBeInTheDocument();
	view.unmount();
	mocks.request
		.mockRejectedValueOnce(new Error("network error"))
		.mockResolvedValueOnce({ items: [], nextCursor: null });
	renderWorklist();
	await screen.findByRole("button", { name: "Try again" });
	fireEvent.click(screen.getByRole("button", { name: "Try again" }));
	await screen.findByText("No orders match these filters.");
});

it("polls open orders every 15 seconds for at most five minutes", async () => {
	vi.useFakeTimers();
	try {
		mocks.request.mockResolvedValue({
			items: [stationOrder],
			nextCursor: null,
		});
		renderWorklist();
		await vi.waitFor(() => expect(mocks.request).toHaveBeenCalledTimes(1));
		await vi.advanceTimersByTimeAsync(15_000);
		await vi.waitFor(() => expect(mocks.request).toHaveBeenCalledTimes(2));
		await vi.advanceTimersByTimeAsync(90_000);
		await vi.advanceTimersByTimeAsync(3 * 60_000);
		const callsAtFiveMinutes = mocks.request.mock.calls.length;
		await vi.advanceTimersByTimeAsync(30_000);
		expect(mocks.request.mock.calls.length).toBeLessThanOrEqual(
			callsAtFiveMinutes + 1,
		);
		const callsAfterLimit = mocks.request.mock.calls.length;
		await vi.advanceTimersByTimeAsync(30_000);
		expect(mocks.request.mock.calls.length).toBe(callsAfterLimit);
	} finally {
		vi.useRealTimers();
	}
});
