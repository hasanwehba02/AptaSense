import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { useAuth } from "../auth/auth-provider";

export function SessionCacheBridge() {
	const { isLoading, session } = useAuth();
	const queryClient = useQueryClient();
	const userId = session?.user.id ?? null;
	const previousUserId = useRef<string | null | undefined>(undefined);

	useEffect(() => {
		if (isLoading) return;
		if (
			previousUserId.current !== undefined &&
			previousUserId.current !== userId
		) {
			queryClient.removeQueries({ type: "inactive" });
		}
		previousUserId.current = userId;
	}, [isLoading, queryClient, userId]);

	return null;
}
