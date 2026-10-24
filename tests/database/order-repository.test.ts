import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { Pool } from "pg";
import { PostgresOrderRepository } from "../../src/adapters/orders/postgres-order-repository.js";
import { OrderWorkflowError } from "../../src/modules/orders/order-service.js";

const databaseUrl = process.env.TEST_DATABASE_URL;
const writesAllowed = process.env.TEST_DATABASE_ALLOW_WRITES === "true";
const suite = databaseUrl && writesAllowed ? describe : describe.skip;
let pool: Pool;

suite("PostgreSQL order repository races", { concurrency: false }, () => {
	before(() => {
		pool = new Pool({ connectionString: databaseUrl, max: 5 });
	});

	after(async () => {
		await pool.end();
	});

	it("serializes order idempotency and duplicate sample codes", async () => {
		const repository = new PostgresOrderRepository(pool);
		const sourceId = randomUUID();
		const userId = randomUUID();
		const sourceCode = `TEST_${sourceId.replaceAll("-", "").slice(0, 16).toUpperCase()}`;
		await pool.query(
			`insert into respiratory.integration_source
			   (id, source_code, name, source_type, status)
			 values ($1, $2, 'Synthetic race-test source', 'MOCK_HOSPITAL', 'ACTIVE')`,
			[sourceId, sourceCode],
		);
		await pool.query(
			`insert into respiratory.app_user
			   (id, identity_provider, external_subject, display_name)
			 values ($1, 'test', $2, 'Synthetic Race Tester')`,
			[userId, `subject-${userId}`],
		);

		const input = {
			source: { id: sourceId, code: sourceCode, status: "ACTIVE" as const },
			externalPatientId: `SYNTH-${sourceId}`,
			externalOrderId: null,
			priority: "ROUTINE" as const,
			orderedByUserId: userId,
			idempotencyKey: `key-${randomUUID()}`,
			requestHash: "a".repeat(64),
		};
		const [first, second] = await Promise.all([
			repository.createOrder(input),
			repository.createOrder(input),
		]);
		assert.equal(first.order.id, second.order.id);
		assert.deepEqual(
			new Set([first.replayed, second.replayed]),
			new Set([false, true]),
		);

		const duplicateCode = `DUPLICATE-${randomUUID()}`;
		const patient = await pool.query<{ id: string }>(
			`select patient_reference_id as id from respiratory.test_order where id = $1`,
			[first.order.id],
		);
		await pool.query(
			`insert into respiratory.patient_identity_verification
			   (test_order_id, patient_reference_id, integration_source_id, verified_by_user_id, outcome, expires_at)
			 values ($1, $2, $3, $4, 'VERIFIED', now() + interval '15 minutes')`,
			[first.order.id, patient.rows[0]?.id, sourceId, userId],
		);
		const duplicateResults = await Promise.allSettled([
			repository.registerSample({
				orderId: first.order.id,
				expectedSourceId: sourceId,
				sampleCode: duplicateCode,
				collectedAt: null,
				actorUserId: userId,
			}),
			repository.registerSample({
				orderId: first.order.id,
				expectedSourceId: sourceId,
				sampleCode: duplicateCode,
				collectedAt: null,
				actorUserId: userId,
			}),
		]);
		assert.equal(
			duplicateResults.filter((result) => result.status === "fulfilled").length,
			1,
		);
		const rejected = duplicateResults.find(
			(result) => result.status === "rejected",
		);
		assert.ok(rejected && rejected.status === "rejected");
		assert.ok(rejected.reason instanceof OrderWorkflowError);
		assert.equal(rejected.reason.code, "SAMPLE_CODE_EXISTS");
	});

	it("rejects sample registration when patient identity verification has expired", async () => {
		const repository = new PostgresOrderRepository(pool);
		const sourceId = randomUUID();
		const userId = randomUUID();
		const patientId = randomUUID();
		const orderId = randomUUID();
		const sourceCode = `TEST_${sourceId.replaceAll("-", "").slice(0, 16).toUpperCase()}`;
		await pool.query(
			`insert into respiratory.integration_source
			   (id, source_code, name, source_type, status)
			 values ($1, $2, 'Synthetic expired-verification source', 'MOCK_HOSPITAL', 'ACTIVE')`,
			[sourceId, sourceCode],
		);
		await pool.query(
			`insert into respiratory.app_user
			   (id, identity_provider, external_subject, display_name)
			 values ($1, 'test', $2, 'Synthetic Expired Verification Tester')`,
			[userId, `subject-${userId}`],
		);
		await pool.query(
			`insert into respiratory.patient_reference
			   (id, integration_source_id, external_patient_id)
			 values ($1, $2, $3)`,
			[patientId, sourceId, `SYNTH-${patientId}`],
		);
		await pool.query(
			`insert into respiratory.test_order
			   (id, integration_source_id, patient_reference_id, ordered_by_user_id)
			 values ($1, $2, $3, $4)`,
			[orderId, sourceId, patientId, userId],
		);
		await pool.query(
			`insert into respiratory.patient_identity_verification
			   (test_order_id, patient_reference_id, integration_source_id, verified_by_user_id, outcome, verified_at, expires_at)
			 values ($1, $2, $3, $4, 'VERIFIED', now() - interval '2 minutes', now() - interval '1 minute')`,
			[orderId, patientId, sourceId, userId],
		);

		await assert.rejects(
			repository.registerSample({
				orderId,
				expectedSourceId: sourceId,
				sampleCode: `EXPIRED-${randomUUID()}`,
				collectedAt: null,
				actorUserId: userId,
			}),
			(error: unknown) =>
				error instanceof OrderWorkflowError &&
				error.code === "IDENTITY_VERIFICATION_REQUIRED",
		);
	});
});
