import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { Pool } from "pg";
import { PostgresReaderIngestionRepository } from "../../src/adapters/ingestion/postgres-reader-ingestion-repository.js";
import { PostgresProcessingRepository } from "../../src/adapters/processing/postgres-processing-repository.js";
import { PostgresResultRepository } from "../../src/adapters/results/postgres-result-repository.js";
import {
	ReaderIngestionService,
	TARGET_CODES,
} from "../../src/modules/ingestion/reader-ingestion.js";

const databaseUrl = process.env.TEST_DATABASE_URL;
const suite =
	databaseUrl && process.env.TEST_DATABASE_ALLOW_WRITES === "true"
		? describe
		: describe.skip;
let pool: Pool;

async function fixture() {
	const ids = {
		source: randomUUID(),
		patient: randomUUID(),
		order: randomUUID(),
		sample: randomUUID(),
		device: randomUUID(),
		attempt: randomUUID(),
		user: randomUUID(),
	};
	await pool.query(
		`insert into respiratory.integration_source (id, source_code, name, source_type)
		 values ($1, $2, 'Processing test', 'MOCK_HOSPITAL')`,
		[
			ids.source,
			`PROC_${ids.source.replaceAll("-", "").slice(0, 16).toUpperCase()}`,
		],
	);
	await pool.query(
		`insert into respiratory.app_user (id, identity_provider, external_subject, display_name)
		 values ($1, 'test', $2, 'Processing Tester')`,
		[ids.user, `subject-${ids.user}`],
	);
	await pool.query(
		`insert into respiratory.patient_reference (id, integration_source_id, external_patient_id)
		 values ($1, $2, $3)`,
		[ids.patient, ids.source, `SYNTH-${ids.patient}`],
	);
	await pool.query(
		`insert into respiratory.test_order (id, integration_source_id, patient_reference_id, status)
		 values ($1, $2, $3, 'IN_PROGRESS')`,
		[ids.order, ids.source, ids.patient],
	);
	await pool.query(
		`insert into respiratory.test_sample (id, test_order_id, integration_source_id, sample_code, status)
		 values ($1, $2, $3, $4, 'CONSUMED')`,
		[ids.sample, ids.order, ids.source, `SAMPLE-${ids.sample}`],
	);
	await pool.query(
		`insert into respiratory.device (id, device_code, device_type)
		 values ($1, $2, 'WOKWI_SIMULATOR')`,
		[
			ids.device,
			`SIM_${ids.device.replaceAll("-", "").slice(0, 16).toUpperCase()}`,
		],
	);
	await pool.query(
		`insert into respiratory.test_attempt
		 (id, test_order_id, sample_id, device_id, started_by_user_id, attempt_number,
		  status, started_at, deadline_at)
		 values ($1, $2, $3, $4, $5, 1, 'RUNNING', now(), now() + interval '1 hour')`,
		[ids.attempt, ids.order, ids.sample, ids.device, ids.user],
	);
	return ids;
}

async function ingest(
	ids: Awaited<ReturnType<typeof fixture>>,
	values: Array<number | null>,
) {
	const service = new ReaderIngestionService(
		new PostgresReaderIngestionRepository(pool),
	);
	return service.ingest(
		{ type: "device", deviceId: ids.device, credentialId: randomUUID() },
		{
			messageId: randomUUID(),
			attemptId: ids.attempt,
			channels: values.map((value, index) => ({
				targetCode: TARGET_CODES[index] as string,
				value,
			})),
		},
	);
}

suite("deterministic PostgreSQL processing", { concurrency: false }, () => {
	before(() => {
		pool = new Pool({ connectionString: databaseUrl, max: 8 });
	});
	after(async () => {
		await pool.end();
	});

	it("classifies exact decimal boundaries and invalid readings into exactly eight results", async () => {
		const ids = await fixture();
		await ingest(ids, [40, 40.001, 59.999, 60, null, 0, 100, null]);
		const result = await pool.query<{
			target_code: string;
			classification: string;
			negative_max_used: string;
			positive_min_used: string;
			configuration_version: number;
		}>(
			`select target.target_code, result.classification, result.negative_max_used,
			        result.positive_min_used, config.configuration_version
			 from respiratory.virus_result result
			 join respiratory.panel_target target on target.id = result.panel_target_id
			 join respiratory.result_processing_run run on run.id = result.processing_run_id
			 join respiratory.processing_config config on config.id = run.processing_config_id
			 where result.attempt_id = $1 order by target.channel_number`,
			[ids.attempt],
		);
		assert.deepEqual(
			result.rows.map((row) => row.classification),
			[
				"NEGATIVE",
				"INDETERMINATE",
				"INDETERMINATE",
				"POSITIVE",
				"INVALID",
				"NEGATIVE",
				"POSITIVE",
				"INVALID",
			],
		);
		assert.equal(result.rowCount, 8);
		assert.ok(result.rows.every((row) => row.negative_max_used === "40.000"));
		assert.ok(result.rows.every((row) => row.positive_min_used === "60.000"));
		assert.ok(result.rows.every((row) => row.configuration_version === 1));
	});

	it("represents all-negative and multi-positive panels", async () => {
		const negative = await fixture();
		await ingest(
			negative,
			TARGET_CODES.map(() => 10),
		);
		const multi = await fixture();
		await ingest(multi, [60, 80, 10, 10, 10, 10, 10, 10]);
		const counts = await pool.query<{
			attempt_id: string;
			positives: string;
			negatives: string;
		}>(
			`select attempt_id,
			 count(*) filter (where classification = 'POSITIVE') as positives,
			 count(*) filter (where classification = 'NEGATIVE') as negatives
			 from respiratory.virus_result where attempt_id = any($1::uuid[])
			 group by attempt_id`,
			[[negative.attempt, multi.attempt]],
		);
		const byAttempt = new Map(counts.rows.map((row) => [row.attempt_id, row]));
		assert.deepEqual(byAttempt.get(negative.attempt), {
			attempt_id: negative.attempt,
			positives: "0",
			negatives: "8",
		});
		assert.deepEqual(byAttempt.get(multi.attempt), {
			attempt_id: multi.attempt,
			positives: "2",
			negatives: "6",
		});
	});

	it("keeps published configuration immutable and rejects incomplete finalized runs", async () => {
		const config = await pool.query<{ id: string }>(
			"select id from respiratory.processing_config where status = 'ACTIVE'",
		);
		await assert.rejects(
			pool.query(
				"update respiratory.processing_config set configuration_version = 2 where id = $1",
				[config.rows[0]?.id],
			),
			(error: unknown) => (error as { code?: string }).code === "55000",
		);
		const ids = await fixture();
		const client = await pool.connect();
		try {
			await client.query("begin");
			await client.query(
				`insert into respiratory.result_processing_run
				 (attempt_id, processing_config_id, run_number, run_status, finalized_at)
				 values ($1, $2, 1, 'FINALIZED', now())`,
				[ids.attempt, config.rows[0]?.id],
			);
			await assert.rejects(
				client.query(
					"set constraints respiratory.result_processing_run_exact_eight immediate",
				),
				(error: unknown) => (error as { code?: string }).code === "23514",
			);
		} finally {
			await client.query("rollback");
			client.release();
		}
	});

	it("serializes approved reprocessing and never mutates old result rows", async () => {
		const ids = await fixture();
		await ingest(
			ids,
			TARGET_CODES.map(() => 10),
		);
		const initial = await pool.query<{ id: string }>(
			"select id from respiratory.result_processing_run where attempt_id = $1",
			[ids.attempt],
		);
		const initialRunId = initial.rows[0]?.id;
		assert.ok(initialRunId);
		const before = await pool.query(
			"select * from respiratory.virus_result where processing_run_id = $1 order by panel_target_id",
			[initialRunId],
		);
		const repository = new PostgresProcessingRepository(pool);
		const completed = await Promise.all([
			repository.reprocess({
				attemptId: ids.attempt,
				actorUserId: ids.user,
				reason: "First review",
			}),
			repository.reprocess({
				attemptId: ids.attempt,
				actorUserId: ids.user,
				reason: "Second review",
			}),
		]);
		assert.deepEqual(completed.map((run) => run.runNumber).sort(), [2, 3]);
		const after = await pool.query(
			"select * from respiratory.virus_result where processing_run_id = $1 order by panel_target_id",
			[initialRunId],
		);
		assert.deepEqual(after.rows, before.rows);
		const state = await pool.query<{
			approved: string;
			runs: string;
			displayed_run: number;
		}>(
			`select count(*) filter (where run.use_status = 'APPROVED') as approved,
			        count(*) as runs,
			        max(run.run_number) filter (where run.id = test_order.display_processing_run_id) as displayed_run
			 from respiratory.result_processing_run run
			 join respiratory.test_attempt attempt on attempt.id = run.attempt_id
			 join respiratory.test_order test_order on test_order.id = attempt.test_order_id
			 where run.attempt_id = $1`,
			[ids.attempt],
		);
		assert.deepEqual(state.rows[0], {
			approved: "1",
			runs: "3",
			displayed_run: 3,
		});
	});

	it("returns complete panel history and keeps notes separate from evidence", async () => {
		const ids = await fixture();
		await ingest(
			ids,
			TARGET_CODES.map(() => 10),
		);
		const repository = new PostgresResultRepository(pool);
		const before = await pool.query<{ readings: string; results: string }>(
			`select (select count(*) from respiratory.sensor_reading where attempt_id = $1) as readings,
			        (select count(*) from respiratory.virus_result where attempt_id = $1) as results`,
			[ids.attempt],
		);
		const note = await repository.addNote({
			orderId: ids.order,
			actorUserId: ids.user,
			text: "Synthetic panel reviewed.",
		});
		const response = await repository.getOrderResult(ids.order);
		assert.deepEqual(Object.keys(response).sort(), [
			"attempts",
			"currentRunId",
			"latestOutcome",
			"notes",
			"orderId",
			"panelSummary",
			"status",
			"warnings",
		]);
		assert.equal(response.attempts[0]?.runs[0]?.targets.length, 8);
		assert.equal(response.attempts[0]?.runs[0]?.configurationVersion, 1);
		assert.equal(
			response.panelSummary,
			"No targets detected in this eight-virus panel.",
		);
		assert.equal(response.notes[0]?.text, "Synthetic panel reviewed.");
		await assert.rejects(
			pool.query(
				"update respiratory.clinical_note set note_text = 'changed' where id = $1",
				[note.id],
			),
			(error: unknown) => (error as { code?: string }).code === "55000",
		);
		const after = await pool.query<{ readings: string; results: string }>(
			`select (select count(*) from respiratory.sensor_reading where attempt_id = $1) as readings,
			        (select count(*) from respiratory.virus_result where attempt_id = $1) as results`,
			[ids.attempt],
		);
		assert.deepEqual(after.rows[0], before.rows[0]);
	});

	it("voids a misattributed run without changing original associations", async () => {
		const ids = await fixture();
		await ingest(
			ids,
			TARGET_CODES.map(() => 10),
		);
		const repository = new PostgresResultRepository(pool);
		const current = await repository.getOrderResult(ids.order);
		assert.ok(current.currentRunId);
		const before = await pool.query(
			`select processing_run_id, attempt_id, panel_target_id, sensor_reading_id
			 from respiratory.virus_result where processing_run_id = $1 order by panel_target_id`,
			[current.currentRunId],
		);
		await repository.voidRun({
			runId: current.currentRunId,
			actorUserId: ids.user,
			reason: "Synthetic specimen misassociation",
		});
		const restricted = await repository.getOrderResult(ids.order);
		assert.equal(restricted.currentRunId, null);
		assert.match(restricted.warnings.join(" "), /restricted/i);
		assert.equal(restricted.attempts[0]?.runs[0]?.useStatus, "VOID");
		const after = await pool.query(
			`select processing_run_id, attempt_id, panel_target_id, sensor_reading_id
			 from respiratory.virus_result where processing_run_id = $1 order by panel_target_id`,
			[current.currentRunId],
		);
		assert.deepEqual(after.rows, before.rows);
		const audit = await repository.listAudit(ids.order);
		assert.ok(audit.some((event) => event.action === "PROCESSING_RUN_VOIDED"));
		assert.doesNotMatch(
			JSON.stringify(audit),
			/authorization|credential|secret/i,
		);
	});
});
