import type { PoolClient } from "pg";

export interface CreatedProcessingRun {
	id: string;
	runNumber: number;
	invalidCount: number;
}

export async function createProcessingRun(
	client: PoolClient,
	input: {
		attemptId: string;
		initiatedByUserId: string | null;
		autoApprove: boolean;
	},
): Promise<CreatedProcessingRun> {
	const config = await client.query<{ id: string }>(
		`select id from respiratory.processing_config
		 where panel_type = 'RESPIRATORY_8' and status = 'ACTIVE'`,
	);
	const activeConfig = config.rows[0];
	if (!activeConfig)
		throw new Error("Active processing configuration unavailable");

	const run = await client.query<{ id: string; run_number: number }>(
		`insert into respiratory.result_processing_run
		 (attempt_id, processing_config_id, run_number, initiated_by_user_id)
		 select $1::uuid, $2::uuid, coalesce(max(run_number), 0) + 1, $3::uuid
		 from respiratory.result_processing_run where attempt_id = $1::uuid
		 returning id, run_number`,
		[input.attemptId, activeConfig.id, input.initiatedByUserId],
	);
	const created = run.rows[0];
	if (!created) throw new Error("Processing run was not created");
	const results = await client.query<{ classification: string }>(
		`insert into respiratory.virus_result
		 (processing_run_id, attempt_id, panel_target_id, sensor_reading_id,
		  classification, negative_max_used, positive_min_used, invalid_reason,
		  interpretation_metadata)
		 select $1, reading.attempt_id, reading.panel_target_id, reading.id,
		        case
		          when reading.validity_status <> 'VALID' then 'INVALID'
		          when reading.signal_value <= rule.negative_max then 'NEGATIVE'
		          when reading.signal_value >= rule.positive_min then 'POSITIVE'
		          else 'INDETERMINATE'
		        end,
		        rule.negative_max, rule.positive_min,
		        case when reading.validity_status <> 'VALID' then reading.invalid_reason else null end,
		        jsonb_build_object('purpose', 'SIMULATION_ONLY')
		 from respiratory.sensor_reading reading
		 join respiratory.processing_config_target rule
		   on rule.panel_target_id = reading.panel_target_id
		  and rule.processing_config_id = $2
		 where reading.attempt_id = $3
		 returning classification`,
		[created.id, activeConfig.id, input.attemptId],
	);
	if (results.rowCount !== 8)
		throw new Error("Processing requires exactly eight readings and rules");

	await client.query(
		`update respiratory.result_processing_run
		 set run_status = 'FINALIZED', finalized_at = statement_timestamp(),
		     use_status = case when $2::boolean then 'APPROVED' else 'CANDIDATE' end,
		     approved_by_user_id = case when $2::boolean then $3::uuid else null end,
		     approval_reason = case when $2::boolean then 'Initial automated simulation run' else null end,
		     approved_at = case when $2::boolean then statement_timestamp() else null end
		 where id = $1`,
		[created.id, input.autoApprove, input.initiatedByUserId],
	);
	return {
		id: created.id,
		runNumber: created.run_number,
		invalidCount: results.rows.filter((row) => row.classification === "INVALID")
			.length,
	};
}
