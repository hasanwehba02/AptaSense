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
