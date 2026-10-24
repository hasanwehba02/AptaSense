import type { AuthChangeEvent, Session } from "@supabase/supabase-js";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { type AuthClient, AuthProvider, useAuth } from "../auth/auth-provider";
import { SessionCacheBridge } from "./session-cache-bridge";

const firstSession = {
	access_token: "first",
	user: { id: "user-1" },
} as Session;
const secondSession = {
	access_token: "second",
	user: { id: "user-2" },
} as Session;

function SessionProbe() {
	const { isLoading } = useAuth();
	return <p>{isLoading ? "loading" : "restored"}</p>;
}

it("does not clear data while restoring the initial session", async () => {
	const queryClient = new QueryClient();
	queryClient.setQueryData(["bootstrap"], { retained: true });

	render(
		<QueryClientProvider client={queryClient}>
			<AuthProvider
				client={{
					auth: {
						getSession: vi.fn().mockResolvedValue({
							data: { session: firstSession },
							error: null,
						}),
						onAuthStateChange: vi.fn().mockReturnValue({
							data: { subscription: { unsubscribe: vi.fn() } },
						}),
						signInWithPassword: vi.fn(),
						signOut: vi.fn(),
					},
				}}
			>
				<SessionCacheBridge />
				<SessionProbe />
			</AuthProvider>
		</QueryClientProvider>,
	);

	await waitFor(() => expect(document.body).toHaveTextContent("restored"));
	expect(queryClient.getQueryData(["bootstrap"])).toEqual({ retained: true });
});

it("clears cached data when the authenticated user changes", async () => {
	let notify:
		| ((event: AuthChangeEvent, session: Session | null) => void)
		| undefined;
	const authClient: AuthClient = {
		auth: {
			getSession: vi
				.fn()
				.mockResolvedValue({ data: { session: firstSession }, error: null }),
			onAuthStateChange: vi.fn().mockImplementation((callback) => {
				notify = callback;
				return { data: { subscription: { unsubscribe: vi.fn() } } };
			}),
			signInWithPassword: vi.fn().mockResolvedValue({ error: null }),
			signOut: vi.fn().mockResolvedValue({ error: null }),
		},
	};
	const queryClient = new QueryClient();

	render(
		<QueryClientProvider client={queryClient}>
			<AuthProvider client={authClient}>
				<SessionCacheBridge />
				<SessionProbe />
			</AuthProvider>
		</QueryClientProvider>,
	);
	await waitFor(() => expect(document.body).toHaveTextContent("restored"));
	expect(notify).toBeDefined();
	queryClient.setQueryData(["doctor", "user-1"], { sensitive: true });

	act(() => notify?.("TOKEN_REFRESHED", secondSession));

	await waitFor(() =>
		expect(queryClient.getQueryData(["doctor", "user-1"])).toBeUndefined(),
	);
});
