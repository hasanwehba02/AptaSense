import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { Pool } from "pg";
import { PostgresReaderIngestionRepository } from "../../src/adapters/ingestion/postgres-reader-ingestion-repository.js";
import {
	ReaderIngestionError,
	ReaderIngestionService,
} from "../../src/modules/ingestion/reader-ingestion.js";

const databaseUrl = process.env.TEST_DATABASE_URL;
const suite =
	databaseUrl && process.env.TEST_DATABASE_ALLOW_WRITES === "true"
		? describe
		: describe.skip;
let pool: Pool;

async function fixture() {
	const sourceId = randomUUID();
	const patientId = randomUUID();
	const orderId = randomUUID();
	const sampleId = randomUUID();
	const deviceId = randomUUID();
	const attemptId = randomUUID();
	const userId = randomUUID();
	await pool.query(
		`insert into respiratory.integration_source (id, source_code, name, source_type)
	 values ($1, $2, 'Reader test', 'MOCK_HOSPITAL')`,
		[
			sourceId,
			`READER_${sourceId.replaceAll("-", "").slice(0, 16).toUpperCase()}`,
		],
	);
	await pool.query(
		`insert into respiratory.app_user (id, identity_provider, external_subject, display_name)
	 values ($1, 'test', $2, 'Reader Tester')`,
		[userId, `subject-${userId}`],
	);
	await pool.query(
		`insert into respiratory.patient_reference (id, integration_source_id, external_patient_id)
	 values ($1, $2, $3)`,
		[patientId, sourceId, `SYNTH-${patientId}`],
	);
	await pool.query(
		`insert into respiratory.test_order (id, integration_source_id, patient_reference_id, status)
	 values ($1, $2, $3, 'IN_PROGRESS')`,
		[orderId, sourceId, patientId],
	);
	await pool.query(
		`insert into respiratory.test_sample (id, test_order_id, integration_source_id, sample_code, status)
	 values ($1, $2, $3, $4, 'CONSUMED')`,
		[sampleId, orderId, sourceId, `SAMPLE-${sampleId}`],
	);
	await pool.query(
		`insert into respiratory.device (id, device_code, device_type)
	 values ($1, $2, 'WOKWI_SIMULATOR')`,
		[
			deviceId,
			`SIM_${deviceId.replaceAll("-", "").slice(0, 16).toUpperCase()}`,
		],
	);
	await pool.query(
		`insert into respiratory.test_attempt
	 (id, test_order_id, sample_id, device_id, attempt_number, status, started_at, deadline_at)
	 values ($1, $2, $3, $4, 1, 'RUNNING', $5, $6)`,
		[
			attemptId,
			orderId,
			sampleId,
			deviceId,
			new Date("2026-10-17T10:00:00Z"),
			new Date("2026-10-17T11:00:00Z"),
		],
	);
	return { attemptId, deviceId, orderId, userId };
}

suite("PostgreSQL reader ingestion races", { concurrency: false }, () => {
	before(() => {
		pool = new Pool({ connectionString: databaseUrl, max: 6 });
	});
	after(async () => {
		await pool.end();
	});

	it("serializes concurrent replay and creates exactly eight readings", async () => {
		const data = await fixture();
		const service = new ReaderIngestionService(
			new PostgresReaderIngestionRepository(pool),
		);
		const principal = {
			type: "device" as const,
			deviceId: data.deviceId,
			credentialId: randomUUID(),
		};
		const envelope = {
			messageId: "concurrent-replay",
			attemptId: data.attemptId,
			channels: [{ targetCode: "RSV", value: 42 }],
		};
		const results = await Promise.all([
			service.ingest(principal, envelope),
			service.ingest(principal, envelope),
		]);
		assert.deepEqual(results.map((result) => result.replayed).sort(), [
			false,
			true,
		]);
		const counts = await pool.query<{ messages: string; readings: string }>(
			`select (select count(*) from respiratory.reader_message where attempt_id = $1) as messages,
			        (select count(*) from respiratory.sensor_reading where attempt_id = $1) as readings`,
			[data.attemptId],
		);
		assert.deepEqual(counts.rows[0], { messages: "1", readings: "8" });
	});

	it("rejects concurrent message-ID conflict without changing accepted data", async () => {
		const data = await fixture();
		const service = new ReaderIngestionService(
			new PostgresReaderIngestionRepository(pool),
		);
		const principal = {
			type: "device" as const,
			deviceId: data.deviceId,
			credentialId: randomUUID(),
		};
		const base = {
			messageId: "concurrent-conflict",
			attemptId: data.attemptId,
		};
		const results = await Promise.allSettled([
			service.ingest(principal, {
				...base,
				channels: [{ targetCode: "RSV", value: 1 }],
			}),
			service.ingest(principal, {
				...base,
				channels: [{ targetCode: "RSV", value: 2 }],
			}),
		]);
		assert.equal(
			results.filter((result) => result.status === "fulfilled").length,
			1,
		);
		const rejected = results.find((result) => result.status === "rejected");
		assert.ok(
			rejected?.status === "rejected" &&
				rejected.reason instanceof ReaderIngestionError,
		);
		assert.equal(rejected.reason.code, "MESSAGE_ID_CONFLICT");
	});

	it("rejects wrong-device and terminal submissions without persistence", async () => {
		const data = await fixture();
		const service = new ReaderIngestionService(
			new PostgresReaderIngestionRepository(pool),
		);
		const envelope = {
			messageId: "guarded",
			attemptId: data.attemptId,
			channels: [],
		};
		await assert.rejects(
			service.ingest(
				{ type: "device", deviceId: randomUUID(), credentialId: randomUUID() },
				envelope,
			),
			(error: unknown) =>
				error instanceof ReaderIngestionError &&
				error.code === "DEVICE_NOT_ASSIGNED",
		);
		await pool.query(
			`update respiratory.test_attempt
			 set status = 'TIMED_OUT', failure_code = 'DEADLINE_EXCEEDED',
			     failure_reason = 'Synthetic timeout', completed_at = statement_timestamp()
			 where id = $1`,
			[data.attemptId],
		);
		await assert.rejects(
			service.ingest(
				{ type: "device", deviceId: data.deviceId, credentialId: randomUUID() },
				envelope,
			),
			(error: unknown) =>
				error instanceof ReaderIngestionError &&
				error.code === "ATTEMPT_TERMINAL_OR_SUPERSEDED",
		);
		const messages = await pool.query(
			"select 1 from respiratory.reader_message where attempt_id = $1",
			[data.attemptId],
		);
		assert.equal(messages.rowCount, 0);

		const cancelled = await fixture();
		await pool.query(
			`update respiratory.test_order
			 set status = 'CANCELLED', cancelled_at = statement_timestamp(),
			     cancelled_by_user_id = $2, cancellation_reason = 'Synthetic cancellation'
			 where id = $1`,
			[cancelled.orderId, cancelled.userId],
		);
		await assert.rejects(
			service.ingest(
				{
					type: "device",
					deviceId: cancelled.deviceId,
					credentialId: randomUUID(),
				},
				{
					messageId: "cancelled",
					attemptId: cancelled.attemptId,
					channels: [],
				},
			),
			(error: unknown) =>
				error instanceof ReaderIngestionError &&
				error.code === "ORDER_CANCELLED",
		);
	});

	it("rolls back message and readings when normalization persistence fails", async () => {
		const data = await fixture();
		const repository = new PostgresReaderIngestionRepository(pool);
		await assert.rejects(
			repository.ingest({
				deviceId: data.deviceId,
				messageId: "rollback",
				attemptId: data.attemptId,
				payloadHash: "a".repeat(64),
				payloadSizeBytes: 1,
				rawPayload: null,
				rawPayloadExpiresAt: null,
				readings: [
					{
						targetCode: "UNKNOWN",
						value: 1,
						validity: "VALID",
						invalidReason: null,
					},
				],
			}),
			/Panel target is unavailable/,
		);
		const persisted = await pool.query(
			`select 1 from respiratory.reader_message where attempt_id = $1
			 union all select 1 from respiratory.sensor_reading where attempt_id = $1`,
			[data.attemptId],
		);
		assert.equal(persisted.rowCount, 0);
	});
});
