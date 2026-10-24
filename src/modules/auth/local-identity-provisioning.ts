import type { Pool } from "pg";

export type SyntheticHumanRole = "DOCTOR" | "TEST_OPERATOR" | "ADMIN";

export interface LocalIdentityInput {
	subject: string;
	role: SyntheticHumanRole;
	sourceCode: string;
	displayName: string;
}

export interface ProvisionedLocalIdentity extends LocalIdentityInput {
	userId: string;
	replayed: boolean;
}

export class LocalProvisioningError extends Error {
	override readonly name = "LocalProvisioningError";
}

const UUID =
	/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function isLoopback(hostname: string): boolean {
	return ["127.0.0.1", "localhost", "[::1]"].includes(hostname);
}

export function assertLocalProvisioningEnvironment(
	source: NodeJS.ProcessEnv,
): string {
	if (source.NODE_ENV === "production") {
		throw new LocalProvisioningError(
			"Local provisioning is disabled in production",
		);
	}
	if (source.LOCAL_PROVISION_CONFIRM !== "WRITE_SYNTHETIC_LOCAL_DATA") {
		throw new LocalProvisioningError(
			"Set LOCAL_PROVISION_CONFIRM=WRITE_SYNTHETIC_LOCAL_DATA",
		);
	}
	if (!source.DATABASE_URL) {
		throw new LocalProvisioningError("DATABASE_URL is required");
	}
	let database: URL;
	try {
		database = new URL(source.DATABASE_URL);
	} catch {
		throw new LocalProvisioningError("DATABASE_URL must be a valid local URL");
	}
	if (
		!["postgres:", "postgresql:"].includes(database.protocol) ||
		!isLoopback(database.hostname)
	) {
		throw new LocalProvisioningError(
			"Local provisioning requires a loopback PostgreSQL database",
		);
	}
	return source.DATABASE_URL;
}

export function parseLocalIdentityArguments(
	args: readonly string[],
): LocalIdentityInput {
	if (args[0] === "--") args = args.slice(1);
	const values = new Map<string, string>();
	for (let index = 0; index < args.length; index += 2) {
		const name = args[index];
		const value = args[index + 1];
		if (!name?.startsWith("--") || !value || value.startsWith("--")) {
			throw new LocalProvisioningError("Provisioning arguments are incomplete");
		}
		if (values.has(name)) {
			throw new LocalProvisioningError(`Duplicate argument: ${name}`);
		}
		values.set(name, value);
	}
	const allowed = new Set([
		"--subject",
		"--role",
		"--source",
		"--display-name",
	]);
	if ([...values.keys()].some((name) => !allowed.has(name))) {
		throw new LocalProvisioningError("Unknown provisioning argument");
	}
	const subject = values.get("--subject") ?? "";
	const role = values.get("--role") ?? "";
	const sourceCode = values.get("--source") ?? "";
	const displayName = values.get("--display-name") ?? "";
	if (!UUID.test(subject)) {
		throw new LocalProvisioningError("--subject must be a UUID");
	}
	if (role !== "DOCTOR" && role !== "TEST_OPERATOR" && role !== "ADMIN") {
		throw new LocalProvisioningError(
			"--role must be DOCTOR, TEST_OPERATOR, or ADMIN",
		);
	}
	if (!/^[A-Z][A-Z0-9_]{1,63}$/.test(sourceCode)) {
		throw new LocalProvisioningError("--source has invalid format");
	}
	if (!displayName.startsWith("Synthetic ") || displayName.length > 200) {
		throw new LocalProvisioningError(
			"--display-name must begin with 'Synthetic ' and be at most 200 characters",
		);
	}
	return { subject, role, sourceCode, displayName };
}

export async function provisionLocalIdentity(
	pool: Pool,
	input: LocalIdentityInput,
): Promise<ProvisionedLocalIdentity> {
	const client = await pool.connect();
	try {
		await client.query("begin");
		await client.query(
			"select pg_advisory_xact_lock(hashtextextended($1, 0))",
			[`local-supabase:${input.subject}`],
		);
		const source = await client.query<{ id: string }>(
			`select id from respiratory.integration_source
			 where source_code = $1 and source_type = 'MOCK_HOSPITAL' and status = 'ACTIVE'
			 for share`,
			[input.sourceCode],
		);
		const sourceId = source.rows[0]?.id;
		if (!sourceId) {
			throw new LocalProvisioningError(
				"Active mock integration source not found",
			);
		}
		const existing = await client.query<{ id: string; status: string }>(
			`select id, status from respiratory.app_user
			 where identity_provider = 'supabase' and external_subject = $1
			 for update`,
			[input.subject],
		);
		let userId = existing.rows[0]?.id;
		const replayed = Boolean(userId);
		if (existing.rows[0]?.status === "DISABLED") {
			throw new LocalProvisioningError("Existing identity is disabled");
		}
		if (!userId) {
			const inserted = await client.query<{ id: string }>(
				`insert into respiratory.app_user
				   (identity_provider, external_subject, display_name)
				 values ('supabase', $1, $2) returning id`,
				[input.subject, input.displayName],
			);
			userId = inserted.rows[0]?.id;
		}
		if (!userId) throw new Error("Provisioned user ID is missing");

		const [roles, sources] = await Promise.all([
			client.query<{ role_code: string }>(
				"select role_code from respiratory.user_role where user_id = $1",
				[userId],
			),
			client.query<{ integration_source_id: string }>(
				"select integration_source_id::text from respiratory.user_integration_access where user_id = $1",
				[userId],
			),
		]);
		if (roles.rows.some((row) => row.role_code !== input.role)) {
			throw new LocalProvisioningError(
				"Existing identity has a conflicting role",
			);
		}
		if (sources.rows.some((row) => row.integration_source_id !== sourceId)) {
			throw new LocalProvisioningError(
				"Existing identity has conflicting source access",
			);
		}
		await client.query(
			`insert into respiratory.user_role (user_id, role_code)
			 values ($1, $2) on conflict do nothing`,
			[userId, input.role],
		);
		await client.query(
			`insert into respiratory.user_integration_access
			   (user_id, integration_source_id)
			 values ($1, $2) on conflict do nothing`,
			[userId, sourceId],
		);
		await client.query("commit");
		return { ...input, userId, replayed };
	} catch (error) {
		await client.query("rollback");
		throw error;
	} finally {
		client.release();
	}
}
