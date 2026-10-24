import type { Pool, PoolClient } from "pg";
import type {
	DeviceCredentialRepository,
	NewDeviceCredential,
	StoredDeviceCredential,
} from "../../modules/auth/device-credentials.js";

interface CredentialRow {
	id: string;
	device_id: string;
	device_status: "ACTIVE" | "DISABLED" | "RETIRED";
	key_prefix: string;
	secret_hash: string;
	expires_at: Date | null;
	revoked_at: Date | null;
}

async function insertCredential(
	client: Pool | PoolClient,
	input: NewDeviceCredential,
): Promise<{ id: string }> {
	const result = await client.query<{ id: string }>(
		`insert into respiratory.device_credential
		   (device_id, key_prefix, secret_hash, expires_at, created_at)
		 values ($1, $2, $3, $4, $5)
		 returning id`,
		[
			input.deviceId,
			input.keyPrefix,
			input.secretHash,
			input.expiresAt,
			input.createdAt,
		],
	);
	const row = result.rows[0];
	if (!row) throw new Error("Device credential insert returned no row");
	return row;
}

export class PostgresDeviceCredentialRepository
	implements DeviceCredentialRepository
{
	constructor(private readonly pool: Pool) {}

	create(input: NewDeviceCredential): Promise<{ id: string }> {
		return insertCredential(this.pool, input);
	}

	async findByPrefix(
		keyPrefix: string,
	): Promise<StoredDeviceCredential | null> {
		const result = await this.pool.query<CredentialRow>(
			`select
			   device_credential.id,
			   device_credential.device_id,
			   device.status as device_status,
			   device_credential.key_prefix,
			   device_credential.secret_hash,
			   device_credential.expires_at,
			   device_credential.revoked_at
			 from respiratory.device_credential
			 join respiratory.device on device.id = device_credential.device_id
			 where device_credential.key_prefix = $1`,
			[keyPrefix],
		);
		const row = result.rows[0];
		return row
			? {
					id: row.id,
					deviceId: row.device_id,
					deviceStatus: row.device_status,
					keyPrefix: row.key_prefix,
					secretHash: row.secret_hash,
					expiresAt: row.expires_at,
					revokedAt: row.revoked_at,
				}
			: null;
	}

	async rotate(
		currentCredentialId: string,
		currentExpiresAt: Date,
		input: NewDeviceCredential,
	): Promise<{ id: string }> {
		const client = await this.pool.connect();
		try {
			await client.query("begin");
			const current = await client.query(
				`update respiratory.device_credential
				 set expires_at = least(coalesce(expires_at, $3), $3)
				 where id = $1 and device_id = $2 and revoked_at is null
				 returning id`,
				[currentCredentialId, input.deviceId, currentExpiresAt],
			);
			if (current.rowCount !== 1) {
				throw new Error("Current device credential is unavailable");
			}
			const inserted = await insertCredential(client, input);
			await client.query("commit");
			return inserted;
		} catch (error) {
			await client.query("rollback");
			throw error;
		} finally {
			client.release();
		}
	}

	async revoke(credentialId: string, revokedAt: Date): Promise<boolean> {
		const result = await this.pool.query(
			`update respiratory.device_credential
			 set revoked_at = $2
			 where id = $1 and revoked_at is null`,
			[credentialId, revokedAt],
		);
		return result.rowCount === 1;
	}
}
