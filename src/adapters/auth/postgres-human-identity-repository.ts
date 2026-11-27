import type { Pool } from "pg";
import type {
	HumanIdentityRecord,
	HumanIdentityRepository,
} from "../../modules/auth/human-authentication.js";
import type { HumanRole } from "../../modules/auth/principal.js";

interface IdentityRow {
	user_id: string;
	status: "ACTIVE" | "DISABLED";
	roles: HumanRole[];
	integration_source_ids: string[];
}

export class PostgresHumanIdentityRepository
	implements HumanIdentityRepository
{
	constructor(private readonly pool: Pool) {}

	async listActiveSources(
		sourceIds: readonly string[],
		userId: string,
	): Promise<{ code: string; name: string }[]> {
		if (sourceIds.length === 0) return [];
		const { rows } = await this.pool.query<{ code: string; name: string }>(
			`select source.source_code as code, source.name
			 from respiratory.integration_source source
			 join respiratory.user_integration_access access on access.integration_source_id = source.id
			 where source.id = any($1::uuid[]) and source.status = 'ACTIVE' and access.user_id = $2
			 order by access.created_at, source.name, source.source_code`,
			[sourceIds, userId],
		);
		return rows;
	}

	async findByExternalIdentity(
		identityProvider: "supabase",
		externalSubject: string,
	): Promise<HumanIdentityRecord | null> {
		const result = await this.pool.query<IdentityRow>(
			`select
			   app_user.id as user_id,
			   app_user.status,
			   coalesce(array_agg(distinct user_role.role_code)
			     filter (where user_role.role_code is not null), '{}') as roles,
			   coalesce(array_agg(distinct user_integration_access.integration_source_id::text)
			     filter (where user_integration_access.integration_source_id is not null), '{}')
			     as integration_source_ids
			 from respiratory.app_user
			 left join respiratory.user_role
			   on user_role.user_id = app_user.id
			 left join respiratory.user_integration_access
			   on user_integration_access.user_id = app_user.id
			 where app_user.identity_provider = $1
			   and app_user.external_subject = $2
			 group by app_user.id, app_user.status`,
			[identityProvider, externalSubject],
		);
		const row = result.rows[0];
		return row
			? {
					userId: row.user_id,
					status: row.status,
					roles: row.roles,
					integrationSourceIds: row.integration_source_ids,
				}
			: null;
	}
}
