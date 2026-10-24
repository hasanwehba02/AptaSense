import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { Pool } from "pg";
import { PostgresStationRepository } from "../../src/adapters/station/postgres-station-repository.js";

const databaseUrl = process.env.TEST_DATABASE_URL;
const suite =
	databaseUrl && process.env.TEST_DATABASE_ALLOW_WRITES === "true"
		? describe
		: describe.skip;
let pool: Pool;

suite("PostgreSQL station read model", { concurrency: false }, () => {
	before(() => {
		pool = new Pool({ connectionString: databaseUrl, max: 5 });
	});

	after(async () => pool.end());

	it("returns source-scoped queue/details without side effects and reflects committed changes", async () => {
		const repository = new PostgresStationRepository(pool);
		const sourceId = randomUUID();
		const otherSourceId = randomUUID();
		const actorId = randomUUID();
		const sourceCode = `STATION_${sourceId.replaceAll("-", "").slice(0, 12).toUpperCase()}`;
		for (const [id, code] of [
			[sourceId, sourceCode],
			[
				otherSourceId,
				`OTHER_${otherSourceId.replaceAll("-", "").slice(0, 12).toUpperCase()}`,
			],
		]) {
			await pool.query(
				`insert into respiratory.integration_source
				   (id, source_code, name, source_type, status)
				 values ($1, $2, 'Synthetic station test', 'MOCK_HOSPITAL', 'ACTIVE')`,
				[id, code],
			);
		}
		await pool.query(
			`insert into respiratory.app_user
			   (id, identity_provider, external_subject, display_name)
			 values ($1, 'test', $2, 'Synthetic station actor')`,
			[actorId, `station-${actorId}`],
		);

		const createOrder = async (integrationSourceId: string) => {
			const patientId = randomUUID();
			const orderId = randomUUID();
			await pool.query(
				`insert into respiratory.patient_reference
				   (id, integration_source_id, external_patient_id)
				 values ($1, $2, $3)`,
				[patientId, integrationSourceId, `PRIVATE-${patientId}`],
			);
			await pool.query(
				`insert into respiratory.test_order
				   (id, integration_source_id, patient_reference_id, external_order_id)
				 values ($1, $2, $3, $4)`,
				[orderId, integrationSourceId, patientId, `SYNTH-ORDER-${orderId}`],
			);
			return orderId;
		};

		const orderId = await createOrder(sourceId);
		const otherOrderId = await createOrder(otherSourceId);
		const sampleId = randomUUID();
		await pool.query(
			`insert into respiratory.test_sample
			   (id, test_order_id, integration_source_id, sample_code, status)
			 values ($1, $2, $3, $4, 'VERIFIED')`,
			[sampleId, orderId, sourceId, `SAMPLE-${sampleId}`],
		);
		const attempt = await pool.query<{ id: string }>(
			`insert into respiratory.test_attempt
			   (test_order_id, sample_id, attempt_number)
			 values ($1, $2, 1) returning id`,
			[orderId, sampleId],
		);
		await pool.query(
			"update respiratory.test_order set status = 'IN_PROGRESS' where id = $1",
			[orderId],
		);

		const auditBefore = await pool.query<{ count: string }>(
			"select count(*)::text as count from respiratory.audit_event where test_order_id = $1",
			[orderId],
		);
		const query = {
			integrationSourceIds: [sourceId],
			sourceCode: null,
			statuses: ["REQUESTED", "IN_PROGRESS"] as const,
			orderedFrom: null,
			orderedBefore: null,
			after: null,
			limit: 100,
		};
		const queue = await repository.listOrders(query);
		assert.ok(queue.some((item) => item.id === orderId));
		assert.equal(
			queue.some((item) => item.id === otherOrderId),
			false,
		);
		const item = queue.find((candidate) => candidate.id === orderId);
		assert.equal(item?.sampleStatus.verified, 1);
		assert.equal(item?.activeAttempt?.id, attempt.rows[0]?.id);

		const detail = await repository.findOrder(orderId, [sourceId]);
		assert.equal(detail?.samples[0]?.orderId, orderId);
		assert.equal(detail?.attempts[0]?.sampleId, sampleId);
		assert.equal(await repository.findOrder(orderId, [otherSourceId]), null);
		const attemptDetail = await repository.findAttempt(
			attempt.rows[0]?.id as string,
			[sourceId],
		);
		assert.equal(attemptDetail?.orderId, orderId);
		assert.equal(attemptDetail?.sample.orderId, orderId);
		assert.equal(
			await repository.findAttempt(attempt.rows[0]?.id as string, [
				otherSourceId,
			]),
			null,
		);

		await pool.query(
			`update respiratory.test_attempt
			 set status = 'CANCELLED', completed_at = now(), failure_code = 'TEST', failure_reason = 'Synthetic test'
			 where id = $1`,
			[attempt.rows[0]?.id],
		);
		await pool.query(
			`update respiratory.test_order
			 set status = 'CANCELLED', cancelled_at = now(),
			     cancelled_by_user_id = $2, cancellation_reason = 'Synthetic test'
			 where id = $1`,
			[orderId, actorId],
		);
		assert.equal(
			(await repository.listOrders(query)).some(
				(candidate) => candidate.id === orderId,
			),
			false,
		);
		assert.equal(
			(await repository.listOrders({ ...query, statuses: ["CANCELLED"] }))[0]
				?.activeAttempt,
			null,
		);

		const auditAfter = await pool.query<{ count: string }>(
			"select count(*)::text as count from respiratory.audit_event where test_order_id = $1",
			[orderId],
		);
		assert.equal(auditAfter.rows[0]?.count, auditBefore.rows[0]?.count);
	});
});
