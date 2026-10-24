import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { Pool } from "pg";

const databaseUrl = process.env.MOCK_HOSPITAL_TEST_DATABASE_URL;
const suite = databaseUrl ? describe : describe.skip;
let pool: Pool;

suite("mock hospital database", { concurrency: false }, () => {
	before(() => {
		pool = new Pool({ connectionString: databaseUrl, max: 2 });
	});

	after(async () => {
		await pool.end();
	});

	it("contains only the three synthetic seed patients", async () => {
		const result = await pool.query<{
			count: string;
			all_synthetic: boolean;
			all_ids_synthetic: boolean;
		}>(
			`select
			   count(*)::text as count,
			   bool_and(synthetic) as all_synthetic,
			   bool_and(external_patient_id ~ '^SYNTH-[0-9]{4}$') as all_ids_synthetic
			 from mock_hospital.patient`,
		);
		const row = result.rows[0];
		assert.ok(row);
		assert.deepEqual(row, {
			count: "3",
			all_synthetic: true,
			all_ids_synthetic: true,
		});
	});

	it("gives the mock runtime read-only access", async () => {
		const result = await pool.query<{
			can_select: boolean;
			can_insert: boolean;
			can_update: boolean;
			can_delete: boolean;
		}>(
			`select
			   has_table_privilege('mock_hospital_runtime', 'mock_hospital.patient', 'SELECT') as can_select,
			   has_table_privilege('mock_hospital_runtime', 'mock_hospital.patient', 'INSERT') as can_insert,
			   has_table_privilege('mock_hospital_runtime', 'mock_hospital.patient', 'UPDATE') as can_update,
			   has_table_privilege('mock_hospital_runtime', 'mock_hospital.patient', 'DELETE') as can_delete`,
		);
		const row = result.rows[0];
		assert.ok(row);
		assert.deepEqual(row, {
			can_select: true,
			can_insert: false,
			can_update: false,
			can_delete: false,
		});
	});

	it("denies platform role access when both roles share a test cluster", async () => {
		const result = await pool.query<{
			platform_can_use_schema: boolean | null;
		}>(
			`select case
			   when to_regrole('respiratory_runtime') is null then null
			   else has_schema_privilege('respiratory_runtime', 'mock_hospital', 'USAGE')
			 end as platform_can_use_schema`,
		);
		assert.notEqual(result.rows[0]?.platform_can_use_schema, true);
	});

	it("contains no platform testing tables", async () => {
		const result = await pool.query<{ count: string }>(
			`select count(*)::text as count
			 from information_schema.tables
			 where table_schema = 'respiratory'`,
		);
		assert.equal(result.rows[0]?.count, "0");
	});
});
