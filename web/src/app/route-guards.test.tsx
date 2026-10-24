import type { Session } from "@supabase/supabase-js";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { expect, it, vi } from "vitest";
import { ApiProvider } from "../api/api-provider";
import { ApiClient } from "../api/client";
import { type AuthClient, AuthProvider } from "../auth/auth-provider";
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

function apiFor(workspaces: string[], status = 200) {
	return new ApiClient({
		baseUrl: "http://api.test",
		getAccessToken: async () => "access-token",
		fetchImpl: vi.fn().mockResolvedValue(
			new Response(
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
									{ path: "/doctor", element: <DoctorDashboardPage /> },
								],
							},
							{
								element: <RequireWorkspaceRole workspaceRole="operator" />,
								children: [
									{ path: "/station", element: <StationDashboardPage /> },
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

it("routes an operator directly to the testing station", async () => {
	renderRouter(
		"/station",
		createAuthClient(session),
		apiFor(["TESTING_STATION"]),
	);
	await waitFor(() =>
		expect(
			screen.getByRole("heading", { name: "Testing station" }),
		).toBeInTheDocument(),
	);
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
