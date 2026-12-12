import type { Session } from "@supabase/supabase-js";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createMemoryRouter, Navigate, RouterProvider } from "react-router-dom";
import { expect, it, vi } from "vitest";
import { ApiProvider } from "../api/api-provider";
import { ApiClient } from "../api/client";
import { type AuthClient, AuthProvider } from "../auth/auth-provider";
import { AppLayout } from "../components/layout/app-layout";
import { DoctorDashboardPage } from "../pages/doctor-dashboard-page";
import { SelectWorkspacePage } from "../pages/select-workspace-page";
import { SignInPage } from "../pages/sign-in-page";
import { StationDashboardPage } from "../pages/station-dashboard-page";
import { WorkspaceProvider } from "../workspace/workspace-provider";
import {
	RequireAuthentication,
	RequireWorkspace,
	RequireWorkspaceRole,
} from "./route-guards";

const session = {
	access_token: "access-token",
	user: { id: "user-1" },
} as Session;

function createAuthClient(activeSession: Session | null): AuthClient {
	return {
		auth: {
			getSession: vi
				.fn()
				.mockResolvedValue({ data: { session: activeSession }, error: null }),
			onAuthStateChange: vi.fn().mockReturnValue({
				data: { subscription: { unsubscribe: vi.fn() } },
			}),
			signInWithPassword: vi.fn().mockResolvedValue({ error: null }),
			signOut: vi.fn().mockResolvedValue({ error: null }),
		},
	};
}

function apiFor(workspaces: string[], status = 200, orders: unknown[] = []) {
	return new ApiClient({
		baseUrl: "http://api.test",
		getAccessToken: async () => "access-token",
		fetchImpl: vi.fn().mockImplementation(async (url: string) =>
			url.includes("/v1/orders")
				? new Response(JSON.stringify({ items: orders, nextCursor: null }))
				: new Response(
						JSON.stringify(
							status === 200
								? {
										userId: "00000000-0000-4000-8000-000000000001",
										roles: [],
										workspaces,
									}
								: { code: "UNAUTHENTICATED", message: "Authentication failed" },
						),
						{ status },
					),
		),
	});
}

it("shows recent tests and links to available results on the doctor dashboard", async () => {
	renderRouter(
		"/doctor",
		createAuthClient(session),
		apiFor(["DOCTOR_DASHBOARD"], 200, [
			{
				id: "waiting",
				testId: "T-0005",
				status: "REQUESTED",
				resultAvailability: "NONE",
				orderedAt: "2026-11-27T10:00:00Z",
			},
			{
				id: "completed",
				testId: "T-0004",
				status: "COMPLETED",
				resultAvailability: "CURRENT",
				orderedAt: "2026-11-26T10:00:00Z",
			},
		]),
	);
	expect(
		await screen.findByText("Waiting for Testing Station"),
	).toBeInTheDocument();
	expect(screen.getByRole("link", { name: "T-0005" })).toHaveAttribute(
		"href",
		"/doctor/orders/waiting",
	);
	expect(
		screen.getByRole("link", { name: "Results for T-0004" }),
	).toHaveAttribute("href", "/doctor/orders/completed/results");
	expect(
		screen.queryByRole("link", { name: "Results for T-0005" }),
	).not.toBeInTheDocument();
});

function failingThenSuccessfulApi() {
	let calls = 0;
	return new ApiClient({
		baseUrl: "http://api.test",
		getAccessToken: async () => "access-token",
		fetchImpl: vi.fn().mockImplementation(async () => {
			calls += 1;
			return calls <= 2
				? new Response("network unavailable", { status: 503 })
				: new Response(
						JSON.stringify({
							userId: "00000000-0000-4000-8000-000000000001",
							roles: ["DOCTOR"],
							workspaces: ["DOCTOR_DASHBOARD"],
						}),
						{ status: 200 },
					);
		}),
	});
}

function renderRouter(
	initialPath: string,
	client: AuthClient,
	api = apiFor([]),
) {
	const router = createMemoryRouter(
		[
			{ path: "/sign-in", element: <SignInPage /> },
			{
				element: <RequireAuthentication />,
				children: [
					{
						element: <RequireWorkspace />,
						children: [
							{ path: "/select-workspace", element: <SelectWorkspacePage /> },
							{
								element: <RequireWorkspaceRole workspaceRole="doctor" />,
								children: [
									{
										element: <AppLayout />,
										children: [
											{ path: "/doctor", element: <DoctorDashboardPage /> },
										],
									},
								],
							},
							{
								element: <RequireWorkspaceRole workspaceRole="operator" />,
								children: [
									{
										element: <AppLayout />,
										children: [
											{
												path: "/station",
												element: <Navigate replace to="/station/orders" />,
											},
											{
												path: "/station/orders",
												element: <StationDashboardPage />,
											},
										],
									},
								],
							},
						],
					},
				],
			},
		],
		{ initialEntries: [initialPath] },
	);
	return render(
		<QueryClientProvider client={new QueryClient()}>
			<AuthProvider client={client}>
				<ApiProvider client={api}>
					<WorkspaceProvider>
						<RouterProvider router={router} />
					</WorkspaceProvider>
				</ApiProvider>
			</AuthProvider>
		</QueryClientProvider>,
	);
}

it("redirects an unauthenticated doctor deep link to sign-in", async () => {
	renderRouter("/doctor", createAuthClient(null), apiFor(["DOCTOR_DASHBOARD"]));
	expect(
		await screen.findByRole("button", { name: /sign in/i }),
	).toBeInTheDocument();
	expect(
		screen.queryByRole("heading", { name: "Doctor dashboard" }),
	).not.toBeInTheDocument();
});

it("routes a doctor directly to the doctor workspace", async () => {
	renderRouter(
		"/doctor",
		createAuthClient(session),
		apiFor(["DOCTOR_DASHBOARD"]),
	);
	await waitFor(() =>
		expect(
			screen.getByRole("heading", { name: "Doctor dashboard" }),
		).toBeInTheDocument(),
	);
});

it("recovers workspace navigation after a failed lookup", async () => {
	renderRouter(
		"/doctor",
		createAuthClient(session),
		failingThenSuccessfulApi(),
	);

	await waitFor(() =>
		expect(
			screen.getByRole("button", { name: "Retry workspace loading" }),
		).toBeInTheDocument(),
	);
	fireEvent.click(
		screen.getByRole("button", { name: "Retry workspace loading" }),
	);
	await waitFor(() =>
		expect(
			screen.getByRole("heading", { name: "Doctor dashboard" }),
		).toBeInTheDocument(),
	);
});

it("redirects the old station URL to the single station queue", async () => {
	renderRouter(
		"/station",
		createAuthClient(session),
		apiFor(["TESTING_STATION"]),
	);
	await waitFor(() =>
		expect(
			screen.getByRole("heading", { name: "Station queue" }),
		).toBeInTheDocument(),
	);
	expect(screen.getByRole("link", { name: "Station queue" })).toHaveAttribute(
		"aria-current",
		"page",
	);
	expect(
		screen.queryByRole("link", { name: "Testing station" }),
	).not.toBeInTheDocument();
});

it("requires workspace selection for an administrator", async () => {
	renderRouter(
		"/doctor",
		createAuthClient(session),
		apiFor(["DOCTOR_DASHBOARD", "TESTING_STATION"]),
	);
	await waitFor(() =>
		expect(
			screen.getByRole("heading", { name: "Select workspace" }),
		).toBeInTheDocument(),
	);
	fireEvent.click(screen.getByRole("button", { name: "Doctor dashboard" }));
	await waitFor(() =>
		expect(
			screen.getByRole("heading", { name: "Doctor dashboard" }),
		).toBeInTheDocument(),
	);
});

it("lets a user with both workspaces switch in either direction", async () => {
	renderRouter(
		"/select-workspace",
		createAuthClient(session),
		apiFor(["DOCTOR_DASHBOARD", "TESTING_STATION"]),
	);
	fireEvent.click(
		await screen.findByRole("button", { name: "Doctor dashboard" }),
	);
	fireEvent.click(
		await screen.findByRole("link", { name: "Switch workspace" }),
	);
	fireEvent.click(
		await screen.findByRole("button", { name: "Testing station" }),
	);
	fireEvent.click(
		await screen.findByRole("link", { name: "Switch workspace" }),
	);
	fireEvent.click(
		await screen.findByRole("button", { name: "Doctor dashboard" }),
	);
	expect(
		await screen.findByRole("heading", { name: "Doctor dashboard" }),
	).toBeInTheDocument();
});
