import { createContext, type ReactNode, useContext, useMemo } from "react";
import { useAuth } from "../auth/auth-provider";
import { ApiClient } from "./client";

const ApiClientContext = createContext<ApiClient | null>(null);

const apiBaseUrl = import.meta.env.VITE_API_BASE_URL ?? "http://127.0.0.1:3000";

export function ApiProvider({
	children,
	client: providedClient,
}: {
	children: ReactNode;
	client?: ApiClient;
}) {
	const { getAccessToken, handleUnauthorized } = useAuth();
	const client = useMemo(
		() =>
			new ApiClient({
				baseUrl: apiBaseUrl,
				getAccessToken,
				onUnauthorized: handleUnauthorized,
			}),
		[getAccessToken, handleUnauthorized],
	);

	return (
		<ApiClientContext.Provider value={providedClient ?? client}>
			{children}
		</ApiClientContext.Provider>
	);
}

export function useApiClient(): ApiClient {
	const client = useContext(ApiClientContext);
	if (!client) {
		throw new Error("useApiClient must be used within ApiProvider");
	}
	return client;
}
