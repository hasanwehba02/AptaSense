import { Pool } from "pg";

export type PostgresSslMode = "disable" | "require" | "verify-full";

export interface PostgresDependencyOptions {
	sslMode?: PostgresSslMode;
	poolMax?: number;
}

export interface ReadinessDependency {
	pool: Pool;
	check(): Promise<void>;
	close(): Promise<void>;
}

export function createPostgresDependency(
	connectionString: string,
	connectionTimeoutMillis: number,
	options: PostgresDependencyOptions = {},
): ReadinessDependency {
	const sslMode = options.sslMode ?? "disable";
	const hostname = new URL(connectionString).hostname.replace(/^\[|\]$/g, "");
	const pool = new Pool({
		connectionString,
		connectionTimeoutMillis,
		max: options.poolMax ?? 5,
		ssl:
			sslMode === "disable"
				? false
				: { rejectUnauthorized: true, servername: hostname },
		application_name: "respiratory-virus-platform",
	});

	return {
		pool,
		async check(): Promise<void> {
			await pool.query("select 1");
		},
		async close(): Promise<void> {
			await pool.end();
		},
	};
}
