import type { Session } from "@supabase/supabase-js";
import { render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { type AuthClient, AuthProvider, useAuth } from "./auth-provider";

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

function SessionProbe() {
	const { isLoading, session } = useAuth();
	return (
		<p>{isLoading ? "loading" : (session?.access_token ?? "signed-out")}</p>
	);
}

it("restores the existing Supabase session", async () => {
	render(
		<AuthProvider client={createAuthClient(session)}>
			<SessionProbe />
		</AuthProvider>,
	);

	await waitFor(() =>
		expect(screen.getByText("access-token")).toBeInTheDocument(),
	);
});
