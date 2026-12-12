import type { ReactNode } from "react";
import { ApiProvider } from "../api/api-provider";
import { AuthProvider } from "../auth/auth-provider";
import { WorkspaceProvider } from "../workspace/workspace-provider";
import { SessionQueryProvider } from "./session-query-provider";

export function AppProviders({ children }: { children: ReactNode }) {
	return (
		<AuthProvider>
			<SessionQueryProvider>
				<ApiProvider>
					<WorkspaceProvider>{children}</WorkspaceProvider>
				</ApiProvider>
			</SessionQueryProvider>
		</AuthProvider>
	);
}
