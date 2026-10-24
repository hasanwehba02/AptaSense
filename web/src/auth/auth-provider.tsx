import type { AuthChangeEvent, Session } from "@supabase/supabase-js";
import {
	createContext,
	type ReactNode,
	useCallback,
	useContext,
	useEffect,
	useMemo,
	useState,
} from "react";
import { getSupabaseClient } from "./supabase";

export type AuthClient = {
	auth: {
		getSession: () => Promise<{
			data: { session: Session | null };
			error: Error | null;
		}>;
		onAuthStateChange: (
			callback: (event: AuthChangeEvent, session: Session | null) => void,
		) => { data: { subscription: { unsubscribe: () => void } } };
		signInWithPassword: (credentials: {
			email: string;
			password: string;
		}) => Promise<{ error: Error | null }>;
		signOut: () => Promise<{ error: Error | null }>;
	};
};

type AuthContextValue = {
	isLoading: boolean;
	session: Session | null;
	authNotice: string | null;
	signIn: (email: string, password: string) => Promise<void>;
	signOut: () => Promise<void>;
	handleUnauthorized: () => Promise<void>;
	getAccessToken: () => Promise<string | null>;
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({
	children,
	client = getSupabaseClient(),
}: {
	children: ReactNode;
	client?: AuthClient;
}) {
	const [session, setSession] = useState<Session | null>(null);
	const [isLoading, setIsLoading] = useState(true);
	const [authNotice, setAuthNotice] = useState<string | null>(null);

	useEffect(() => {
		let mounted = true;
		const restore = async () => {
			const { data, error } = await client.auth.getSession();
			if (mounted && !error) {
				setSession(data.session);
			}
			if (mounted) {
				setIsLoading(false);
			}
		};
		void restore();

		const { data } = client.auth.onAuthStateChange((_event, nextSession) => {
			if (mounted) {
				setSession(nextSession);
				if (nextSession) setAuthNotice(null);
				setIsLoading(false);
			}
		});

		return () => {
			mounted = false;
			data.subscription.unsubscribe();
		};
	}, [client]);

	const signIn = useCallback(
		async (email: string, password: string) => {
			const { error } = await client.auth.signInWithPassword({
				email,
				password,
			});
			if (error) {
				throw error;
			}
			setAuthNotice(null);
		},
		[client],
	);

	const signOut = useCallback(async () => {
		const { error } = await client.auth.signOut();
		setSession(null);
		if (error) {
			throw error;
		}
	}, [client]);

	const handleUnauthorized = useCallback(async () => {
		setAuthNotice("Your session is no longer authorized. Sign in again.");
		await signOut();
	}, [signOut]);

	const getAccessToken = useCallback(
		async () => session?.access_token ?? null,
		[session],
	);

	const value = useMemo(
		() => ({
			isLoading,
			session,
			authNotice,
			signIn,
			signOut,
			handleUnauthorized,
			getAccessToken,
		}),
		[
			authNotice,
			getAccessToken,
			handleUnauthorized,
			isLoading,
			session,
			signIn,
			signOut,
		],
	);

	return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
	const value = useContext(AuthContext);
	if (!value) {
		throw new Error("useAuth must be used within AuthProvider");
	}
	return value;
}
