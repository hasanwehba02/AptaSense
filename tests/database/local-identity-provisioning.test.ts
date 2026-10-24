import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { Pool } from "pg";
import { PostgresHumanIdentityRepository } from "../../src/adapters/auth/postgres-human-identity-repository.js";
import { canHuman } from "../../src/modules/auth/authorization.js";
import {
	LocalProvisioningError,
	provisionLocalIdentity,
} from "../../src/modules/auth/local-identity-provisioning.js";

const databaseUrl = process.env.TEST_DATABASE_URL;
const suite =
	databaseUrl && process.env.TEST_DATABASE_ALLOW_WRITES === "true"
		? describe
		: describe.skip;
let pool: Pool;

suite("PostgreSQL local identity provisioning", { concurrency: false }, () => {
	before(() => {
		pool = new Pool({ connectionString: databaseUrl, max: 4 });
	});
	after(async () => pool.end());

	it("is idempotent and preserves exact role/source boundaries", async () => {
		const source = await pool.query<{ id: string }>(
			"select id from respiratory.integration_source where source_code = 'MOCK_HOSPITAL_DEMO'",
		);
		const sourceId = source.rows[0]?.id;
		assert.ok(sourceId);
		const subject = randomUUID();
		const input = {
			subject,
			role: "DOCTOR" as const,
			sourceCode: "MOCK_HOSPITAL_DEMO",
			displayName: "Synthetic Provisioned Doctor",
		};
		const [first, replay] = await Promise.all([
			provisionLocalIdentity(pool, input),
			provisionLocalIdentity(pool, input),
		]);
		assert.equal(first.userId, replay.userId);
		assert.deepEqual(
			new Set([first.replayed, replay.replayed]),
			new Set([false, true]),
		);

		const identity = await new PostgresHumanIdentityRepository(
			pool,
		).findByExternalIdentity("supabase", subject);
		assert.ok(identity);
		assert.deepEqual(identity.roles, ["DOCTOR"]);
		assert.deepEqual(identity.integrationSourceIds, [sourceId]);
		const principal = {
			type: "human" as const,
			userId: identity.userId,
			externalSubject: subject,
			roles: new Set(identity.roles),
			integrationSourceIds: new Set(identity.integrationSourceIds),
		};
		assert.equal(canHuman(principal, "READ_ORDER_WORKLIST", sourceId), true);
		assert.equal(canHuman(principal, "READ_STATION_WORKLIST", sourceId), false);

		const operatorSubject = randomUUID();
		await provisionLocalIdentity(pool, {
			subject: operatorSubject,
			role: "TEST_OPERATOR",
			sourceCode: "MOCK_HOSPITAL_DEMO",
			displayName: "Synthetic Provisioned Operator",
		});
		const operator = await new PostgresHumanIdentityRepository(
			pool,
		).findByExternalIdentity("supabase", operatorSubject);
		assert.ok(operator);
		const operatorPrincipal = {
			type: "human" as const,
			userId: operator.userId,
			externalSubject: operatorSubject,
			roles: new Set(operator.roles),
			integrationSourceIds: new Set(operator.integrationSourceIds),
		};
		assert.equal(
			canHuman(operatorPrincipal, "READ_STATION_WORKLIST", sourceId),
			true,
		);
		assert.equal(
			canHuman(operatorPrincipal, "READ_ORDER_WORKLIST", sourceId),
			false,
		);

		const adminSubject = randomUUID();
		const adminInput = {
			subject: adminSubject,
			role: "ADMIN" as const,
			sourceCode: "MOCK_HOSPITAL_DEMO",
			displayName: "Synthetic Provisioned Admin",
		};
		const adminFirst = await provisionLocalIdentity(pool, adminInput);
		const adminReplay = await provisionLocalIdentity(pool, adminInput);
		assert.equal(adminFirst.userId, adminReplay.userId);
		assert.equal(adminReplay.replayed, true);
		const admin = await new PostgresHumanIdentityRepository(
			pool,
		).findByExternalIdentity("supabase", adminSubject);
		assert.ok(admin);
		assert.deepEqual(admin.roles, ["ADMIN"]);
		const adminPrincipal = {
			type: "human" as const,
			userId: admin.userId,
			externalSubject: adminSubject,
			roles: new Set(admin.roles),
			integrationSourceIds: new Set(admin.integrationSourceIds),
		};
		assert.equal(
			canHuman(adminPrincipal, "READ_ORDER_WORKLIST", sourceId),
			true,
		);
		assert.equal(
			canHuman(adminPrincipal, "READ_STATION_WORKLIST", sourceId),
			true,
		);

		await assert.rejects(
			provisionLocalIdentity(pool, { ...input, role: "TEST_OPERATOR" }),
			LocalProvisioningError,
		);
		await pool.query(
			"update respiratory.app_user set status = 'DISABLED' where id = $1",
			[first.userId],
		);
		await assert.rejects(
			provisionLocalIdentity(pool, input),
			(error: unknown) =>
				error instanceof LocalProvisioningError &&
				error.message === "Existing identity is disabled",
		);
	});
});
