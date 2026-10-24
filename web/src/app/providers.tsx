import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { type ReactNode, useState } from "react";
import { ApiProvider } from "../api/api-provider";
import { AuthProvider } from "../auth/auth-provider";
import { WorkspaceProvider } from "../workspace/workspace-provider";
import { SessionCacheBridge } from "./session-cache-bridge";

export function AppProviders({ children }: { children: ReactNode }) {
	const [queryClient] = useState(
		() =>
			new QueryClient({
				defaultOptions: {
					queries: { retry: false },
				},
			}),
	);

	return (
		<QueryClientProvider client={queryClient}>
			<AuthProvider>
				<ApiProvider>
					<SessionCacheBridge />
					<WorkspaceProvider>{children}</WorkspaceProvider>
				</ApiProvider>
			</AuthProvider>
		</QueryClientProvider>
	);
}
