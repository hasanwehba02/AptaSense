import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";
import { Pool, type PoolClient } from "pg";

const databaseUrl = process.env.TEST_DATABASE_URL;
const suite = databaseUrl ? describe : describe.skip;
let pool: Pool;
let savepointCounter = 0;

async function expectPgError(
	client: PoolClient,
	operation: () => Promise<unknown>,
	expectedCode: string,
): Promise<void> {
	const savepoint = `expected_error_${savepointCounter++}`;
	await client.query(`savepoint ${savepoint}`);
	try {
		await assert.rejects(operation, (error: unknown) => {
			return (
				typeof error === "object" &&
				error !== null &&
				"code" in error &&
				error.code === expectedCode
			);
		});
	} finally {
		await client.query(`rollback to savepoint ${savepoint}`);
		await client.query(`release savepoint ${savepoint}`);
	}
}

async function withRollback(
	operation: (client: PoolClient) => Promise<void>,
): Promise<void> {
	const client = await pool.connect();
	try {
		await client.query("begin");
		await operation(client);
	} finally {
		await client.query("rollback");
		client.release();
	}
}

async function createOrderFixture(client: PoolClient) {
	const sourceId = randomUUID();
	const patientId = randomUUID();
	const orderId = randomUUID();
	const sampleId = randomUUID();

	await client.query(
		`insert into respiratory.integration_source (id, source_code, name, source_type)
     values ($1, $2, 'Synthetic Hospital', 'MOCK_HOSPITAL')`,
		[
			sourceId,
			`MOCK_${sourceId.replaceAll("-", "").slice(0, 12).toUpperCase()}`,
		],
	);
	await client.query(
		`insert into respiratory.patient_reference (id, integration_source_id, external_patient_id)
     values ($1, $2, $3)`,
		[patientId, sourceId, `SYNTHETIC-${patientId}`],
	);
	await client.query(
		`insert into respiratory.test_order (id, integration_source_id, patient_reference_id)
     values ($1, $2, $3)`,
		[orderId, sourceId, patientId],
	);
	await client.query(
		`insert into respiratory.test_sample
       (id, test_order_id, integration_source_id, sample_code)
     values ($1, $2, $3, $4)`,
		[sampleId, orderId, sourceId, `SAMPLE-${sampleId}`],
	);

	return { orderId, patientId, sampleId, sourceId };
}

suite("platform PostgreSQL schema", { concurrency: false }, () => {
	before(() => {
		pool = new Pool({ connectionString: databaseUrl, max: 2 });
	});

	after(async () => {
		await pool.end();
	});

	test("defines the active synthetic mock-hospital integration source", async () => {
		const result = await pool.query<{
			source_code: string;
			source_type: string;
			status: string;
		}>(
			`select source_code, source_type, status
			 from respiratory.integration_source
			 where source_code = 'MOCK_HOSPITAL_DEMO'`,
		);
		assert.deepEqual(result.rows, [
			{
				source_code: "MOCK_HOSPITAL_DEMO",
				source_type: "MOCK_HOSPITAL",
				status: "ACTIVE",
			},
		]);
	});

	test("defines exactly the eight ordered respiratory targets", async () => {
		const result = await pool.query<{
			target_code: string;
			channel_number: number;
		}>(
			`select target_code, channel_number
       from respiratory.panel_target
       where panel_type = 'RESPIRATORY_8'
       order by channel_number`,
		);

		assert.deepEqual(result.rows, [
			{ target_code: "INFLUENZA_A", channel_number: 1 },
			{ target_code: "INFLUENZA_B", channel_number: 2 },
			{ target_code: "RSV", channel_number: 3 },
			{ target_code: "SARS_COV_2", channel_number: 4 },
			{ target_code: "RHINOVIRUS_ENTEROVIRUS", channel_number: 5 },
			{ target_code: "HMPV", channel_number: 6 },
			{ target_code: "ADENOVIRUS", channel_number: 7 },
			{ target_code: "PARAINFLUENZA", channel_number: 8 },
		]);
	});

	test("rejects a patient reference from another integration source", async () => {
		await withRollback(async (client) => {
			const fixture = await createOrderFixture(client);
			const otherSourceId = randomUUID();
			await client.query(
				`insert into respiratory.integration_source (id, source_code, name, source_type)
         values ($1, $2, 'Other Synthetic Hospital', 'MOCK_HOSPITAL')`,
				[
					otherSourceId,
					`MOCK_${otherSourceId.replaceAll("-", "").slice(0, 12).toUpperCase()}`,
				],
			);

			await expectPgError(
				client,
				() =>
					client.query(
						`insert into respiratory.test_order
               (integration_source_id, patient_reference_id)
             values ($1, $2)`,
						[otherSourceId, fixture.patientId],
					),
				"23503",
			);
		});
	});

	test("allows only one active attempt per order", async () => {
		await withRollback(async (client) => {
			const fixture = await createOrderFixture(client);
			await client.query(
				`insert into respiratory.test_attempt
           (test_order_id, sample_id, attempt_number)
         values ($1, $2, 1)`,
				[fixture.orderId, fixture.sampleId],
			);

			await expectPgError(
				client,
				() =>
					client.query(
						`insert into respiratory.test_attempt
               (test_order_id, sample_id, attempt_number)
             values ($1, $2, 2)`,
						[fixture.orderId, fixture.sampleId],
					),
				"23505",
			);
		});
	});

	test("rejects a sample belonging to another order", async () => {
		await withRollback(async (client) => {
			const first = await createOrderFixture(client);
			const second = await createOrderFixture(client);

			await expectPgError(
				client,
				() =>
					client.query(
						`insert into respiratory.test_attempt
               (test_order_id, sample_id, attempt_number)
             values ($1, $2, 1)`,
						[first.orderId, second.sampleId],
					),
				"23503",
			);
		});
	});

	test("enforces target and channel uniqueness", async () => {
		await withRollback(async (client) => {
			await expectPgError(
				client,
				() =>
					client.query(
						`insert into respiratory.panel_target
               (panel_type, target_code, display_name, channel_number)
             values ('RESPIRATORY_8', 'EXTRA_TARGET', 'Extra target', 1)`,
					),
				"23505",
			);
		});
	});

	test("enforces reading value and validity consistency", async () => {
		await withRollback(async (client) => {
			const fixture = await createOrderFixture(client);
			const attemptId = randomUUID();
			const target = await client.query<{ id: string }>(
				`select id from respiratory.panel_target
         where panel_type = 'RESPIRATORY_8' and channel_number = 1`,
			);
			const targetId = target.rows[0]?.id;
			assert.ok(targetId);
			await client.query(
				`insert into respiratory.test_attempt
           (id, test_order_id, sample_id, attempt_number)
         values ($1, $2, $3, 1)`,
				[attemptId, fixture.orderId, fixture.sampleId],
			);

			await expectPgError(
				client,
				() =>
					client.query(
						`insert into respiratory.sensor_reading
               (attempt_id, panel_target_id, signal_value, validity_status)
             values ($1, $2, 101, 'VALID')`,
						[attemptId, targetId],
					),
				"23514",
			);
			await expectPgError(
				client,
				() =>
					client.query(
						`insert into respiratory.sensor_reading
               (attempt_id, panel_target_id, signal_value, validity_status)
             values ($1, $2, null, 'MISSING_FROM_PAYLOAD')`,
						[attemptId, targetId],
					),
				"23514",
			);
		});
	});

	test("allows only one approved processing run per attempt", async () => {
		await withRollback(async (client) => {
			const fixture = await createOrderFixture(client);
			const attemptId = randomUUID();
			const configId = randomUUID();
			await client.query(
				`insert into respiratory.test_attempt
           (id, test_order_id, sample_id, attempt_number)
         values ($1, $2, $3, 1)`,
				[attemptId, fixture.orderId, fixture.sampleId],
			);
			await client.query(
				`insert into respiratory.processing_config
           (id, panel_type, configuration_version)
         values ($1, 'RESPIRATORY_8', 999)`,
				[configId],
			);
			await client.query(
				`insert into respiratory.result_processing_run
           (attempt_id, processing_config_id, run_number, run_status, use_status,
            finalized_at, approved_at, approval_reason)
         values ($1, $2, 1, 'FINALIZED', 'APPROVED', now(), now(), 'Synthetic test')`,
				[attemptId, configId],
			);

			await expectPgError(
				client,
				() =>
					client.query(
						`insert into respiratory.result_processing_run
               (attempt_id, processing_config_id, run_number, run_status, use_status,
                finalized_at, approved_at, approval_reason)
             values ($1, $2, 2, 'FINALIZED', 'APPROVED', now(), now(), 'Synthetic test')`,
						[attemptId, configId],
					),
				"23505",
			);
		});
	});

	test("keeps normalized readings append-only", async () => {
		await withRollback(async (client) => {
			const fixture = await createOrderFixture(client);
			const attemptId = randomUUID();
			const target = await client.query<{ id: string }>(
				`select id from respiratory.panel_target where channel_number = 1`,
			);
			const targetId = target.rows[0]?.id;
			assert.ok(targetId);
			await client.query(
				`insert into respiratory.test_attempt
           (id, test_order_id, sample_id, attempt_number)
         values ($1, $2, $3, 1)`,
				[attemptId, fixture.orderId, fixture.sampleId],
			);
			const reading = await client.query<{ id: string }>(
				`insert into respiratory.sensor_reading
           (attempt_id, panel_target_id, signal_value, validity_status)
         values ($1, $2, 50, 'VALID')
         returning id`,
				[attemptId, targetId],
			);
			const readingId = reading.rows[0]?.id;
			assert.ok(readingId);

			await expectPgError(
				client,
				() =>
					client.query(
						"update respiratory.sensor_reading set signal_value = 51 where id = $1",
						[readingId],
					),
				"55000",
			);
		});
	});

	test("grants only the intended runtime capabilities", async () => {
		const result = await pool.query<{
			runtime_can_delete_order: boolean;
			runtime_can_insert_order: boolean;
			runtime_can_update_reading: boolean;
			runtime_schema_usage: boolean;
			anon_schema_usage: boolean;
		}>(
			`select
         has_table_privilege('respiratory_runtime', 'respiratory.test_order', 'DELETE') as runtime_can_delete_order,
         has_table_privilege('respiratory_runtime', 'respiratory.test_order', 'INSERT') as runtime_can_insert_order,
         has_table_privilege('respiratory_runtime', 'respiratory.sensor_reading', 'UPDATE') as runtime_can_update_reading,
         has_schema_privilege('respiratory_runtime', 'respiratory', 'USAGE') as runtime_schema_usage,
         has_schema_privilege('anon', 'respiratory', 'USAGE') as anon_schema_usage`,
		);

		const privileges = result.rows[0];
		assert.ok(privileges);
		assert.deepEqual(privileges, {
			runtime_can_delete_order: false,
			runtime_can_insert_order: true,
			runtime_can_update_reading: false,
			runtime_schema_usage: true,
			anon_schema_usage: false,
		});
	});

	test("contains no mock-hospital patient table", async () => {
		const result = await pool.query<{ count: string }>(
			`select count(*)::text as count
       from information_schema.tables
       where table_schema = 'respiratory'
         and table_name in ('patient', 'patients', 'mock_patient', 'mock_patients')`,
		);
		const row = result.rows[0];
		assert.ok(row);
		assert.equal(row.count, "0");
	});

	test("has the two doctor worklist indexes", async () => {
		const result = await pool.query<{ indexname: string }>(
			`select indexname
			 from pg_indexes
			 where schemaname = 'respiratory'
			   and indexname in (
			     'test_order_source_ordered_idx',
			     'test_order_source_status_ordered_idx'
			   )
			 order by indexname`,
		);
		assert.deepEqual(
			result.rows.map((row) => row.indexname),
			["test_order_source_ordered_idx", "test_order_source_status_ordered_idx"],
		);
	});

	test("denies mock-hospital role access when both roles share a test cluster", async () => {
		const result = await pool.query<{
			mock_role_can_use_schema: boolean | null;
		}>(
			`select case
			   when to_regrole('mock_hospital_runtime') is null then null
			   else has_schema_privilege('mock_hospital_runtime', 'respiratory', 'USAGE')
			 end as mock_role_can_use_schema`,
		);
		assert.notEqual(result.rows[0]?.mock_role_can_use_schema, true);
	});
});
