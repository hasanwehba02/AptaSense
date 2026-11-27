import {
	QueryClient,
	QueryClientProvider,
	useQueryClient,
} from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import React from "react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, expect, it, vi } from "vitest";
import { ApiError } from "../api/client";
import { StationOrderDetailPage } from "./station-order-detail-page";

const mocks = vi.hoisted(() => ({ requestPath: vi.fn() }));
vi.mock("../api/api-provider", () => ({ useApiClient: () => mocks }));

const order = {
	id: "order-1",
	integrationSourceCode: "HOSPITAL_A",
	externalOrderId: "OP-1",
	priority: "URGENT",
	status: "REQUESTED",
	version: 1,
	orderedAt: "2026-10-20T10:00:00.000Z",
	updatedAt: "2026-10-20T10:00:00.000Z",
	sampleStatus: {
		total: 0,
		registered: 0,
		verified: 0,
		rejected: 0,
		consumed: 0,
		discarded: 0,
	},
	activeAttempt: null,
	panelType: "RESPIRATORY_8",
	samples: [],
	attempts: [],
};

function Capture({ onReady }: { onReady: (client: QueryClient) => void }) {
	const client = useQueryClient();
	React.useEffect(() => onReady(client), [client, onReady]);
	return null;
}

function renderPage(detail: unknown = order) {
	const queryClient = new QueryClient({
		defaultOptions: { queries: { retry: false, gcTime: 0 } },
	});
	const invalidate = vi.spyOn(queryClient, "invalidateQueries");
	mocks.requestPath.mockImplementation(
		async (_method: string, path: string) => {
			if (path === "/v1/station/orders/{orderId}") return detail;
			if (path === "/v1/station/orders/{orderId}/notes") return [];
			if (path === "/v1/orders/{orderId}/patient-identity-verifications")
				return {
					status: "VERIFIED",
					verifiedAt: "2026-10-20T10:00:00.000Z",
					expiresAt: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
				};
		},
	);
	render(
		<QueryClientProvider client={queryClient}>
			<Capture onReady={() => undefined} />
			<MemoryRouter initialEntries={["/station/orders/order-1"]}>
				<Routes>
					<Route
						path="/station/orders/:orderId"
						element={<StationOrderDetailPage />}
					/>
				</Routes>
			</MemoryRouter>
		</QueryClientProvider>,
	);
	return { invalidate, queryClient };
}

beforeEach(() => {
	mocks.requestPath.mockReset();
	vi.unstubAllEnvs();
});

it("shows a restricted operational detail and requires verification before disabled sample actions", async () => {
	renderPage();
	await screen.findByRole("heading", { name: "Testing order" });
	expect(
		screen.getByText(
			"Enter the ID and date of birth presented for this sample.",
		),
	).toBeInTheDocument();
	expect(
		screen.getByRole("button", { name: "Register sample" }),
	).toBeDisabled();
	expect(screen.queryByText("PAT-1")).not.toBeInTheDocument();
	expect(screen.queryByText("Jane Example")).not.toBeInTheDocument();
});

it("validates, clears submitted input, displays server expiry, and invalidates operational queries", async () => {
	const { invalidate, queryClient } = renderPage();
	await screen.findByRole("heading", { name: "Testing order" });
	const identifier = screen.getByLabelText("Patient-presented identifier");
	const dob = screen.getByLabelText("Patient-presented date of birth");
	fireEvent.click(screen.getByRole("button", { name: "Verify identity" }));
	expect(await screen.findByRole("alert")).toHaveTextContent(
		"Enter both patient-presented identity details.",
	);
	fireEvent.change(identifier, { target: { value: "PRESENTED-1" } });
	fireEvent.change(dob, { target: { value: "1990-01-01" } });
	fireEvent.click(screen.getByRole("button", { name: "Verify identity" }));
	await screen.findByRole("status");
	expect(identifier).toHaveValue("");
	expect(dob).toHaveValue("");
	expect(mocks.requestPath).toHaveBeenCalledWith(
		"post",
		"/v1/orders/{orderId}/patient-identity-verifications",
		{ orderId: "order-1" },
		expect.objectContaining({
			body: JSON.stringify({
				patientIdentifier: "PRESENTED-1",
				dateOfBirth: "1990-01-01",
			}),
		}),
	);
	expect(
		queryClient
			.getQueryCache()
			.findAll()
			.some((query) =>
				JSON.stringify(query.state.data ?? null).includes("PRESENTED-1"),
			),
	).toBe(false);
	await waitFor(() =>
		expect(invalidate).toHaveBeenCalledWith({
			queryKey: ["station-order", "order-1"],
		}),
	);
	expect(invalidate).toHaveBeenCalledWith({ queryKey: ["station-orders"] });
});

it.each([
	[422, "IDENTITY_VERIFICATION_FAILED", "could not be verified"],
	[429, "IDENTITY_VERIFICATION_RATE_LIMITED", "Too many unsuccessful"],
	[503, "INTEGRATION_UNAVAILABLE", "temporarily unavailable"],
	[401, "UNAUTHENTICATED", "session has expired"],
	[403, "FORBIDDEN", "do not have access"],
	[404, "ORDER_NOT_FOUND", "unavailable"],
	[409, "IDENTITY_VERIFICATION_REQUIRED", "no longer eligible"],
])("shows safe verification failures for %s", async (status, code, message) => {
	renderPage();
	await screen.findByRole("heading", { name: "Testing order" });
	mocks.requestPath.mockRejectedValueOnce(
		new ApiError(status, code, "sensitive backend message"),
	);
	fireEvent.change(screen.getByLabelText("Patient-presented identifier"), {
		target: { value: "PRESENTED-1" },
	});
	fireEvent.change(screen.getByLabelText("Patient-presented date of birth"), {
		target: { value: "1990-01-01" },
	});
	fireEvent.click(screen.getByRole("button", { name: "Verify identity" }));
	expect(await screen.findByRole("alert")).toHaveTextContent(message);
	expect(
		screen.queryByText("sensitive backend message"),
	).not.toBeInTheDocument();
});

it("uses polling only while the operational order remains active", async () => {
	const { queryClient } = renderPage();
	await screen.findByRole("heading", { name: "Testing order" });
	const query = queryClient
		.getQueryCache()
		.find({ queryKey: ["station-order", "order-1"] });
	const interval = (
		query as unknown as {
			options: { refetchInterval: (value: unknown) => unknown };
		}
	).options.refetchInterval;
	expect(interval({ state: { data: { status: "REQUESTED" } } })).toBe(5000);
	expect(interval({ state: { data: { status: "COMPLETED" } } })).toBe(false);
});

it("registers a sample only after fresh verification and keeps identity input out of rendered data", async () => {
	renderPage();
	await screen.findByRole("heading", { name: "Testing order" });
	const register = screen.getByRole("button", { name: "Register sample" });
	expect(register).toBeDisabled();
	fireEvent.change(screen.getByLabelText("Patient-presented identifier"), {
		target: { value: "PRESENTED-1" },
	});
	fireEvent.change(screen.getByLabelText("Patient-presented date of birth"), {
		target: { value: "1990-01-01" },
	});
	fireEvent.click(screen.getByRole("button", { name: "Verify identity" }));
	await screen.findByText(/Identity verified until/);
	fireEvent.change(screen.getByLabelText("Sample code"), {
		target: { value: "SAMPLE-1" },
	});
	fireEvent.click(register);
	await waitFor(() =>
		expect(mocks.requestPath).toHaveBeenCalledWith(
			"post",
			"/v1/orders/{orderId}/samples",
			{ orderId: "order-1" },
			expect.objectContaining({
				body: JSON.stringify({ sampleCode: "SAMPLE-1" }),
			}),
		),
	);
	expect(screen.queryByText("PRESENTED-1")).not.toBeInTheDocument();
});

it("relocks follow-up actions when verification has already expired", async () => {
	renderPage();
	await screen.findByRole("heading", { name: "Testing order" });
	mocks.requestPath.mockImplementation(
		async (_method: string, path: string) => {
			if (path === "/v1/station/orders/{orderId}") return order;
			if (path === "/v1/orders/{orderId}/patient-identity-verifications")
				return {
					status: "VERIFIED",
					verifiedAt: "2020-01-01T10:00:00.000Z",
					expiresAt: "2020-01-01T10:15:00.000Z",
				};
		},
	);
	fireEvent.change(screen.getByLabelText("Patient-presented identifier"), {
		target: { value: "PRESENTED-1" },
	});
	fireEvent.change(screen.getByLabelText("Patient-presented date of birth"), {
		target: { value: "1990-01-01" },
	});
	fireEvent.click(screen.getByRole("button", { name: "Verify identity" }));
	await screen.findByText(/Identity verification expired at/);
	expect(
		screen.getByRole("button", { name: "Register sample" }),
	).toBeDisabled();
	expect(
		screen.getByText("Available after identity verification."),
	).toBeInTheDocument();
});

it("starts only with a configured local simulator UUID and stops polling at terminal status", async () => {
	const running = {
		...order,
		status: "IN_PROGRESS",
		activeAttempt: {
			id: "attempt-1",
			sampleId: "sample-1",
			deviceId: null,
			attemptNumber: 1,
			status: "CREATED",
			createdAt: "2026-10-20T10:00:00.000Z",
			startedAt: "2026-10-20T10:01:00.000Z",
			deadlineAt: null,
		},
		attempts: [
			{
				id: "attempt-1",
				orderId: "order-1",
				sampleId: "sample-1",
				deviceId: null,
				attemptNumber: 1,
				status: "CREATED",
				failureCode: null,
				failureReason: null,
				createdAt: "2026-10-20T10:00:00.000Z",
				startedAt: "2026-10-20T10:01:00.000Z",
				deadlineAt: null,
				completedAt: null,
			},
		],
	};
	mocks.requestPath.mockImplementation(async (_method: string, path: string) =>
		path === "/v1/station/orders/{orderId}"
			? running
			: path === "/v1/station/attempts/{attemptId}"
				? {
						...running.attempts[0],
						integrationSourceCode: "HOSPITAL_A",
						orderStatus: "IN_PROGRESS",
						externalOrderId: "OP-1",
						sample: {
							id: "sample-1",
							orderId: "order-1",
							sampleCode: "SAMPLE-1",
							sampleType: "NASAL_SWAB",
							status: "CONSUMED",
							collectedAt: null,
							createdAt: "2026-10-20T10:00:00.000Z",
						},
					}
				: undefined,
	);
	renderPage(running);
	expect(
		await screen.findByText(/Device start is unavailable/),
	).toBeInTheDocument();
	vi.stubEnv(
		"VITE_LOCAL_SIMULATOR_DEVICE_ID",
		"7c954df5-4cd5-4bb9-b3e8-3b239584cbfc",
	);
	const { queryClient } = renderPage(running);
	const start = await screen.findByRole("button", { name: "Start attempt" });
	fireEvent.click(start);
	await waitFor(() =>
		expect(mocks.requestPath).toHaveBeenCalledWith(
			"post",
			"/v1/attempts/{attemptId}/start",
			{ attemptId: "attempt-1" },
			expect.objectContaining({
				body: JSON.stringify({
					deviceId: "7c954df5-4cd5-4bb9-b3e8-3b239584cbfc",
				}),
			}),
		),
	);
	const query = queryClient
		.getQueryCache()
		.find({ queryKey: ["station-attempt", "attempt-1"] }) as unknown as {
		options: { refetchInterval: (value: unknown) => unknown };
	};
	expect(
		query.options.refetchInterval({ state: { data: { status: "RUNNING" } } }),
	).toBe(5000);
	expect(
		query.options.refetchInterval({ state: { data: { status: "CANCELLED" } } }),
	).toBe(false);
});

it("shares a station note through the station endpoint", async () => {
	renderPage();
	await screen.findByRole("heading", { name: "Testing Station notes" });
	fireEvent.change(screen.getByLabelText("Add a note"), {
		target: { value: "Simulator restarted before the run." },
	});
	fireEvent.click(screen.getByRole("button", { name: "Add note" }));
	await waitFor(() =>
		expect(mocks.requestPath).toHaveBeenCalledWith(
			"post",
			"/v1/station/orders/{orderId}/notes",
			{ orderId: "order-1" },
			expect.objectContaining({
				body: JSON.stringify({ text: "Simulator restarted before the run." }),
			}),
		),
	);
});

it("shows the history of a completed test without asking for verification again", async () => {
	renderPage({
		...order,
		testId: "T-0001",
		status: "COMPLETED",
		samples: [{ id: "sample-1", sampleCode: "SAMPLE-1", status: "CONSUMED" }],
		attempts: [{ id: "attempt-1", attemptNumber: 1, status: "COMPLETED" }],
	});
	expect(await screen.findByText("T-0001")).toBeInTheDocument();
	expect(
		screen.getByRole("table", { name: "Sample ledger" }),
	).toHaveTextContent("SAMPLE-1");
	expect(
		screen.getByRole("table", { name: "Attempt history" }),
	).toBeInTheDocument();
	expect(
		screen.queryByRole("button", { name: "Verify identity" }),
	).not.toBeInTheDocument();
});
