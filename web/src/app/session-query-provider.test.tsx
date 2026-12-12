import type { AuthChangeEvent, Session } from "@supabase/supabase-js";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { act, render, screen, waitFor } from "@testing-library/react";
import { StrictMode } from "react";
import { expect, it, vi } from "vitest";
import { type AuthClient, AuthProvider, useAuth } from "../auth/auth-provider";
import { SessionQueryProvider } from "./session-query-provider";

const firstSession = {
	access_token: "first",
	user: { id: "user-1" },
} as Session;
const secondSession = {
	access_token: "second",
	user: { id: "user-2" },
} as Session;

function Probe({ fetchFirst }: { fetchFirst: () => Promise<string> }) {
	const { session } = useAuth();
	const queryClient = useQueryClient();
	const { data } = useQuery({
		queryKey: ["orders"],
		queryFn: () =>
			session?.user.id === "user-1"
				? fetchFirst()
				: Promise.resolve("Second account"),
		enabled: Boolean(session),
	});

	return (
		<>
			<p>{data ?? "Loading"}</p>
			<button
				type="button"
				onClick={() =>
					void queryClient.invalidateQueries({ queryKey: ["orders"] })
				}
			>
				Refresh
			</button>
		</>
	);
}

it("isolates cached data and a pending refetch when the authenticated user changes", async () => {
	let notify!: (event: AuthChangeEvent, session: Session | null) => void;
	const client: AuthClient = {
		auth: {
			getSession: vi.fn().mockResolvedValue({
				data: { session: firstSession },
				error: null,
			}),
			onAuthStateChange: vi.fn().mockImplementation((callback) => {
				notify = callback;
				return { data: { subscription: { unsubscribe: vi.fn() } } };
			}),
			signInWithPassword: vi.fn(),
			signOut: vi.fn(),
		},
	};
	let resolveLateResponse!: (value: string) => void;
	const lateResponse = new Promise<string>((resolve) => {
		resolveLateResponse = resolve;
	});
	const fetchFirst = vi
		.fn()
		.mockResolvedValueOnce("First account")
		.mockReturnValueOnce(lateResponse);

	render(
		<StrictMode>
			<AuthProvider client={client}>
				<SessionQueryProvider>
					<Probe fetchFirst={fetchFirst} />
				</SessionQueryProvider>
			</AuthProvider>
		</StrictMode>,
	);
	await screen.findByText("First account");
	act(() => screen.getByRole("button", { name: "Refresh" }).click());
	await waitFor(() => expect(fetchFirst).toHaveBeenCalledTimes(2));

	act(() => notify("SIGNED_IN", secondSession));
	expect(screen.queryByText("First account")).toBeNull();
	await screen.findByText("Second account");

	await act(async () => {
		resolveLateResponse("Late first-account response");
	});
	expect(screen.getByText("Second account")).toBeInTheDocument();
	expect(screen.queryByText("Late first-account response")).toBeNull();
});
