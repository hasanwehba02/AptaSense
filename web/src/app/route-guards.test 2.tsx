import type { Session } from "@supabase/supabase-js";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { expect, it, vi } from "vitest";
import { type AuthClient, AuthProvider } from "../auth/auth-provider";
import { DoctorDashboardPage } from "../pages/doctor-dashboard-page";
import { SelectWorkspacePage } from "../pages/select-workspace-page";
import { SignInPage } from "../pages/sign-in-page";
import { StationDashboardPage } from "../pages/station-dashboard-page";
import { RequireAuthentication, RequireWorkspaceRole } from "./route-guards";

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

function renderRouter(initialPath: string, client: AuthClient) {
	const router = createMemoryRouter(
		[
			{ path: "/sign-in", element: <SignInPage /> },
			{
				element: <RequireAuthentication />,
				children: [
					{ path: "/select-workspace", element: <SelectWorkspacePage /> },
					{
						element: <RequireWorkspaceRole workspaceRole="doctor" />,
						children: [{ path: "/doctor", element: <DoctorDashboardPage /> }],
					},
					{
						element: <RequireWorkspaceRole workspaceRole="operator" />,
						children: [{ path: "/station", element: <StationDashboardPage /> }],
					},
				],
			},
		],
		{ initialEntries: [initialPath] },
	);
	return render(
		<AuthProvider client={client}>
			<RouterProvider router={router} />
		</AuthProvider>,
	);
}

it("redirects an unauthenticated user to sign-in", async () => {
	renderRouter("/doctor", createAuthClient(null));

	await waitFor(() =>
		expect(
			screen.getByRole("heading", { name: "Respiratory Virus Platform" }),
		).toBeInTheDocument(),
	);
});

it("requires a workspace choice before showing a role route", async () => {
	renderRouter("/doctor", createAuthClient(session));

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

it("navigates an operator to the testing-station route", async () => {
	renderRouter("/station", createAuthClient(session));

	await waitFor(() =>
		expect(
			screen.getByRole("button", { name: "Testing station" }),
		).toBeInTheDocument(),
	);
	fireEvent.click(screen.getByRole("button", { name: "Testing station" }));
	await waitFor(() =>
		expect(
			screen.getByRole("heading", { name: "Testing station" }),
		).toBeInTheDocument(),
	);
});
