import {
	QueryClient,
	QueryClientProvider,
	useQueryClient,
} from "@tanstack/react-query";
import {
	fireEvent,
	render,
	screen,
	waitFor,
	within,
} from "@testing-library/react";
import React from "react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, expect, it, vi } from "vitest";
import { ApiError } from "../api/client";
import {
	DoctorOrderDetailPage,
	DoctorOrderResultsPage,
} from "./doctor-order-detail-page";

const mocks = vi.hoisted(() => ({ requestPath: vi.fn() }));
vi.mock("../api/api-provider", () => ({ useApiClient: () => mocks }));

function QueryClientCapture({
	onReady,
}: {
	onReady: (client: QueryClient) => void;
}) {
	const queryClient = useQueryClient();
	React.useEffect(() => onReady(queryClient), [onReady, queryClient]);
	return null;
}

const order = {
	id: "order-1",
	integrationSourceId: "source-1",
	integrationSourceCode: "HOSPITAL_A",
	externalPatientId: "PAT-1",
	externalOrderId: "EXT-1",
	panelType: "RESPIRATORY_8",
	priority: "URGENT",
	status: "COMPLETED",
	latestOutcome: "POSITIVE",
	version: 2,
	orderedAt: "2026-10-20T10:00:00.000Z",
	samples: [
		{
			id: "sample-1",
			orderId: "order-1",
			sampleCode: "S-1",
			sampleType: "NASAL_SWAB",
			status: "PROCESSED",
			collectedAt: "2026-10-20T10:00:00.000Z",
			createdAt: "2026-10-20T10:00:00.000Z",
		},
	],
};

const targetNames = [
	"Influenza A",
	"Influenza B",
	"RSV",
	"SARS-CoV-2",
	"Rhinovirus",
	"Adenovirus",
	"Metapneumovirus",
	"Parainfluenza",
];
const targets = targetNames.map((displayName, index) => ({
	targetCode: `TARGET_${index + 1}`,
	displayName,
	validity: index === 7 ? "INVALID" : "VALID",
	signalValue: index === 7 ? null : String(index + 1),
	classification:
		index === 0 || index === 2
			? "POSITIVE"
			: index === 1
				? "NEGATIVE"
				: index === 7
					? "UNAVAILABLE"
					: "INDETERMINATE",
	createdAt: "2026-10-20T12:00:00.000Z",
}));
const results = {
	orderId: "order-1",
	status: "COMPLETED",
	latestOutcome: "POSITIVE",
	currentRunId: "run-current",
	panelSummary: "Multiple targets detected",
	warnings: ["One target result is unavailable."],
	attempts: [
		{
			id: "attempt-1",
			attemptNumber: 1,
			status: "COMPLETED",
			completedAt: "2026-10-20T12:00:00.000Z",
			runs: [
				{
					id: "run-old",
					runNumber: 1,
					useStatus: "VOIDED",
					configurationVersion: 1,
					createdAt: "2026-10-20T11:00:00.000Z",
					finalizedAt: "2026-10-20T11:00:00.000Z",
					voidReason: "Superseded",
					targets: targets.slice(0, 1),
				},
				{
					id: "run-current",
					runNumber: 2,
					useStatus: "CURRENT",
					configurationVersion: 2,
					createdAt: "2026-10-20T12:00:00.000Z",
					finalizedAt: "2026-10-20T12:00:00.000Z",
					voidReason: null,
					targets,
				},
			],
		},
	],
	notes: [],
};
const partialResults = {
	...results,
	panelSummary: null as string | null,
	warnings: ["Processing failed before finalization."],
	attempts: [] as typeof results.attempts,
};

function renderDetail({
	resultsResponse = results,
	status = "COMPLETED",
}: {
	resultsResponse?: unknown;
	status?: string;
} = {}) {
	const queryClient = new QueryClient({
		defaultOptions: { queries: { retry: false, gcTime: 0 } },
	});
	const invalidate = vi.spyOn(queryClient, "invalidateQueries");
	let capturedClient: QueryClient | undefined;
	mocks.requestPath.mockImplementation(async (_method, path) => {
		if (path === "/v1/orders/{orderId}") return { ...order, status };
		if (path === "/v1/orders/{orderId}/results") return resultsResponse;
		if (path === "/v1/orders/{orderId}/attempts") return [];
		return {};
	});
	const view = render(
		<QueryClientProvider client={queryClient}>
			<QueryClientCapture
				onReady={(client) => {
					capturedClient = client;
				}}
			/>
			<MemoryRouter initialEntries={["/doctor/orders/order-1"]}>
				<Routes>
					<Route
						path="/doctor/orders/:orderId"
						element={<DoctorOrderDetailPage />}
					/>
					<Route
						path="/doctor/orders/:orderId/results"
						element={<DoctorOrderResultsPage />}
					/>
				</Routes>
			</MemoryRouter>
		</QueryClientProvider>,
	);
	return { ...view, invalidate, getQueryClient: () => capturedClient };
}

beforeEach(() => mocks.requestPath.mockReset());

it("puts notes next to activity for a cancelled test and hides retry", async () => {
	renderDetail({
		status: "CANCELLED",
		resultsResponse: { ...partialResults, warnings: [], currentRunId: null },
	});
	await screen.findByText("No result was issued for this cancelled test.");
	expect(
		screen.getByRole("heading", { name: "Order notes" }),
	).toBeInTheDocument();
	expect(
		screen.getByRole("heading", { name: "Test activity" }),
	).toBeInTheDocument();
	expect(screen.queryByText("Retry sample")).not.toBeInTheDocument();
});

it("shows eight returned targets, independent positives, validity, and run history", async () => {
	renderDetail();
	await screen.findByText("Panel summary: Multiple targets detected");
	expect(
		within(
			screen.getByRole("region", { name: "Respiratory panel results" }),
		).getAllByRole("row"),
	).toHaveLength(9);
	const mainHeadings = screen
		.getAllByRole("heading", { level: 2 })
		.map((heading) => heading.textContent);
	expect(mainHeadings.slice(0, 2)).toEqual([
		"Respiratory panel results",
		"Order notes",
	]);
	const history = screen.getByText("Previous runs");
	expect(history.closest("details")).not.toHaveAttribute("open");
	fireEvent.click(history);
	expect(history.closest("details")).toHaveAttribute("open");
	expect(screen.getAllByRole("row")).toHaveLength(11);
	expect(screen.getAllByRole("cell", { name: "POSITIVE" })).toHaveLength(3);
	expect(screen.getByText("INVALID")).toBeInTheDocument();
	expect(screen.getByText("UNAVAILABLE")).toBeInTheDocument();
	expect(screen.getByText("Unavailable")).toBeInTheDocument();
	expect(screen.getByText("Current run 2: CURRENT")).toBeInTheDocument();
	expect(screen.getByText("Historical run 1: VOIDED")).toBeInTheDocument();
	expect(screen.getByText("Void reason: Superseded")).toBeInTheDocument();
	expect(
		screen.getByRole("region", { name: "Result warnings" }),
	).toHaveTextContent("One target result is unavailable.");
});

it("shows partial data and gives failed runs no invented target outcomes", async () => {
	renderDetail({ resultsResponse: partialResults, status: "FAILED" });
	await screen.findByText("The test ended without a current result.");
	expect(screen.queryByText(/Panel summary:/)).not.toBeInTheDocument();
	expect(
		screen.getByRole("region", { name: "Result warnings" }),
	).toBeInTheDocument();
	expect(screen.queryByRole("row")).not.toBeInTheDocument();
});

it("polls active orders and stops after terminal status", async () => {
	const { getQueryClient } = renderDetail({ status: "IN_PROGRESS" });
	await screen.findByText("Panel summary: Multiple targets detected");
	const resultQuery = getQueryClient()
		?.getQueryCache()
		.find({
			queryKey: ["doctor-order-results", "order-1"],
		});
	expect(resultQuery).toBeDefined();
	const orderQuery = getQueryClient()
		?.getQueryCache()
		.find({
			queryKey: ["doctor-order", "order-1"],
		});
	const interval = (
		orderQuery as unknown as {
			options: { refetchInterval?: unknown };
		}
	).options.refetchInterval;
	expect(interval).toBeTypeOf("function");
	if (typeof interval === "function") {
		expect(
			interval({ state: { data: { status: "IN_PROGRESS" } } } as never),
		).toBe(5000);
		expect(
			interval({ state: { data: { status: "COMPLETED" } } } as never),
		).toBe(false);
	}
});

it("renders safe authorization and API failure states", async () => {
	mocks.requestPath.mockRejectedValueOnce(
		new ApiError(403, "FORBIDDEN", "No access"),
	);
	renderDetail();
	await screen.findByRole("heading", { name: "Access denied" });
});

it("invalidates order result caches after actions and notes", async () => {
	const { invalidate } = renderDetail({ status: "IN_PROGRESS" });
	await screen.findByText("Panel summary: Multiple targets detected");
	fireEvent.change(screen.getByLabelText("Add a note"), {
		target: { value: "reviewed" },
	});
	fireEvent.click(
		screen.getByRole("checkbox", { name: "Share with Testing Station" }),
	);
	fireEvent.click(screen.getByRole("button", { name: "Add note" }));
	await waitFor(() =>
		expect(mocks.requestPath).toHaveBeenCalledWith(
			"post",
			"/v1/orders/{orderId}/notes",
			expect.anything(),
			expect.objectContaining({
				body: JSON.stringify({ text: "reviewed", shareWithStation: true }),
			}),
		),
	);
	await waitFor(() =>
		expect(invalidate).toHaveBeenCalledWith({
			queryKey: ["doctor-order-results", "order-1"],
		}),
	);
	fireEvent.click(screen.getByText("Order actions"));
	fireEvent.change(screen.getByLabelText("Cancel order reason"), {
		target: { value: "duplicate" },
	});
	fireEvent.click(screen.getByRole("button", { name: "Cancel order" }));
	await waitFor(() =>
		expect(invalidate).toHaveBeenCalledWith({
			queryKey: ["doctor-order", "order-1"],
		}),
	);
	expect(invalidate).toHaveBeenCalledWith({ queryKey: ["doctor-orders"] });
	expect(invalidate).toHaveBeenCalledWith({
		queryKey: ["doctor-order-attempts", "order-1"],
	});
});
