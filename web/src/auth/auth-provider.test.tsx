import type { AuthChangeEvent, Session } from "@supabase/supabase-js";
import { act, render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { ApiClient } from "../api/client";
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

function ApiProbe({ fetchImpl }: { fetchImpl: typeof fetch }) {
	const { getAccessToken, handleUnauthorized } = useAuth();
	const request = () => {
		const api = new ApiClient({
			baseUrl: "http://api.test",
			getAccessToken,
			onUnauthorized: handleUnauthorized,
			fetchImpl,
		});
		void api.request("get", "/health").catch(() => {});
	};
	return (
		<button type="button" onClick={request}>
			Request
		</button>
	);
}

it("ignores a delayed 401 for an old token but signs out the current session on 401", async () => {
	const client = createAuthClient(session);
	let notify!: (event: AuthChangeEvent, next: Session | null) => void;
	vi.mocked(client.auth.onAuthStateChange).mockImplementation((callback) => {
		notify = callback;
		return { data: { subscription: { unsubscribe: vi.fn() } } };
	});
	let resolveResponse!: (response: Response) => void;
	const response = new Promise<Response>((resolve) => {
		resolveResponse = resolve;
	});
	const fetchImpl = vi
		.fn<typeof fetch>()
		.mockReturnValueOnce(response)
		.mockImplementation(async () => new Response(null, { status: 401 }));

	render(
		<AuthProvider client={client}>
			<SessionProbe />
			<ApiProbe fetchImpl={fetchImpl} />
		</AuthProvider>,
	);
	await screen.findByText("access-token");
	act(() => screen.getByRole("button", { name: "Request" }).click());
	await waitFor(() => expect(fetchImpl).toHaveBeenCalledTimes(1));

	act(() =>
		notify("SIGNED_IN", {
			...session,
			access_token: "new-token",
			user: { ...session.user, id: "user-2" },
		}),
	);
	await act(async () => resolveResponse(new Response(null, { status: 401 })));
	expect(client.auth.signOut).not.toHaveBeenCalled();
	expect(screen.getByText("new-token")).toBeInTheDocument();

	act(() => screen.getByRole("button", { name: "Request" }).click());
	await screen.findByText("signed-out");
	expect(client.auth.signOut).toHaveBeenCalledTimes(1);
});

it("keeps a newer auth event when the initial session lookup finishes late", async () => {
	const client = createAuthClient(null);
	type SessionResult = Awaited<ReturnType<AuthClient["auth"]["getSession"]>>;
	let resolveRestoration!: (value: SessionResult) => void;
	const restoration = new Promise<SessionResult>((resolve) => {
		resolveRestoration = resolve;
	});
	vi.mocked(client.auth.getSession).mockReturnValue(restoration);
	vi.mocked(client.auth.onAuthStateChange).mockImplementation((notify) => {
		notify("SIGNED_IN", session);
		return { data: { subscription: { unsubscribe: vi.fn() } } };
	});
	render(
		<AuthProvider client={client}>
			<SessionProbe />
		</AuthProvider>,
	);
	await screen.findByText("access-token");

	await act(async () =>
		resolveRestoration({ data: { session: null }, error: null }),
	);
	expect(screen.getByText("access-token")).toBeInTheDocument();
});
