import type { AuthChangeEvent, Session } from "@supabase/supabase-js";
import {
	createContext,
	type ReactNode,
	useCallback,
	useContext,
	useEffect,
	useMemo,
	useRef,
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
	handleUnauthorized: (token: string | null) => Promise<void>;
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
	const [session, setSessionState] = useState<Session | null>(null);
	const currentSession = useRef<Session | null>(null);
	const setSession = useCallback((nextSession: Session | null) => {
		currentSession.current = nextSession;
		setSessionState(nextSession);
	}, []);
	const [isLoading, setIsLoading] = useState(true);
	const [authNotice, setAuthNotice] = useState<string | null>(null);

	useEffect(() => {
		let mounted = true;
		let receivedAuthEvent = false;
		const restore = async () => {
			const { data, error } = await client.auth.getSession();
			if (mounted && !receivedAuthEvent && !error) {
				setSession(data.session);
			}
			if (mounted) {
				setIsLoading(false);
			}
		};
		void restore();

		const { data } = client.auth.onAuthStateChange((_event, nextSession) => {
			if (mounted) {
				receivedAuthEvent = true;
				setSession(nextSession);
				if (nextSession) setAuthNotice(null);
				setIsLoading(false);
			}
		});

		return () => {
			mounted = false;
			data.subscription.unsubscribe();
		};
	}, [client, setSession]);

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
		const signingOutToken = currentSession.current?.access_token;
		const { error } = await client.auth.signOut();
		if (currentSession.current?.access_token === signingOutToken) {
			setSession(null);
		}
		if (error) {
			throw error;
		}
	}, [client, setSession]);

	const handleUnauthorized = useCallback(
		async (token: string | null) => {
			if (!token || token !== currentSession.current?.access_token) return;
			setAuthNotice("Your session is no longer authorized. Sign in again.");
			await signOut();
		},
		[signOut],
	);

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
