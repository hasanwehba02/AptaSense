import { useQuery } from "@tanstack/react-query";
import {
	createContext,
	type ReactNode,
	useContext,
	useEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { useApiClient } from "../api/api-provider";
import type { paths } from "../api/generated/schema";
import { useAuth } from "../auth/auth-provider";

export type WorkspaceRole = "doctor" | "operator";
type MeResponse =
	paths["/v1/me"]["get"]["responses"][200]["content"]["application/json"];

const workspaceRoles: Record<MeResponse["workspaces"][number], WorkspaceRole> =
	{
		DOCTOR_DASHBOARD: "doctor",
		TESTING_STATION: "operator",
	};

type WorkspaceContextValue = {
	isLoading: boolean;
	error: unknown;
	retry: () => void;
	availableWorkspaces: WorkspaceRole[];
	orderSources: MeResponse["orderSources"];
	workspaceRole: WorkspaceRole | null;
	selectWorkspace: (role: WorkspaceRole) => void;
};

const WorkspaceContext = createContext<WorkspaceContextValue | null>(null);

export function WorkspaceProvider({ children }: { children: ReactNode }) {
	const { session } = useAuth();
	const client = useApiClient();
	const userId = session?.user.id ?? null;
	const [selectedWorkspace, setSelectedWorkspace] =
		useState<WorkspaceRole | null>(null);
	const previousUserId = useRef<string | null | undefined>(undefined);
	const query = useQuery({
		queryKey: ["authenticated-user", session?.user.id],
		enabled: Boolean(session),
		retry: 1,
		retryDelay: 100,
		refetchOnMount: "always",
		queryFn: () => client.request("get", "/v1/me") as Promise<MeResponse>,
	});
	const availableWorkspaces =
		query.data?.workspaces.map((workspace) => workspaceRoles[workspace]) ?? [];
	useEffect(() => {
		if (previousUserId.current !== userId) {
			setSelectedWorkspace(null);
			previousUserId.current = userId;
		}
	}, [userId]);

	const workspaceRole =
		availableWorkspaces.length === 1
			? availableWorkspaces[0]
			: selectedWorkspace;
	const value = useMemo(
		() => ({
			isLoading: Boolean(session) && query.isPending,
			error: query.error,
			retry: () => {
				void query.refetch();
			},
			availableWorkspaces,
			orderSources: query.data?.orderSources ?? [],
			workspaceRole,
			selectWorkspace: (role: WorkspaceRole) => {
				if (availableWorkspaces.includes(role)) setSelectedWorkspace(role);
			},
		}),
		[
			availableWorkspaces,
			query.data?.orderSources,
			query.error,
			query.isPending,
			query.refetch,
			session,
			workspaceRole,
		],
	);

	return (
		<WorkspaceContext.Provider value={value}>
			{children}
		</WorkspaceContext.Provider>
	);
}

export function useWorkspace(): WorkspaceContextValue {
	const value = useContext(WorkspaceContext);
	if (!value)
		throw new Error("useWorkspace must be used within WorkspaceProvider");
	return value;
}
