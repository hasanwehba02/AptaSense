import { Pool } from "pg";

export interface ReadinessDependency {
	pool: Pool;
	check(): Promise<void>;
	close(): Promise<void>;
}

export function createPostgresDependency(
	connectionString: string,
	connectionTimeoutMillis: number,
): ReadinessDependency {
	const pool = new Pool({
		connectionString,
		connectionTimeoutMillis,
		max: 5,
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
