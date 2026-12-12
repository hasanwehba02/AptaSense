import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { type ReactNode, useEffect, useMemo, useRef } from "react";
import { useAuth } from "../auth/auth-provider";

export function SessionQueryProvider({ children }: { children: ReactNode }) {
	const { session } = useAuth();
	const userId = session?.user.id;
	const { client, key } = useMemo(
		() => ({
			key: userId,
			client: new QueryClient({
				defaultOptions: {
					queries: { retry: false },
				},
			}),
		}),
		[userId],
	);
	const previousClient = useRef(client);

	useEffect(() => {
		if (previousClient.current !== client) {
			previousClient.current.clear();
			previousClient.current = client;
		}
	}, [client]);

	return (
		<QueryClientProvider client={client} key={key}>
			{children}
		</QueryClientProvider>
	);
}
