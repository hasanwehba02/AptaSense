import type { Pool } from "pg";
import { OrderWorkflowError } from "../../modules/orders/order-service.js";
import type {
	ProcessingRepository,
	ProcessingRunRecord,
} from "../../modules/processing/processing-service.js";
import { createProcessingRun } from "./postgres-processing.js";

export class PostgresProcessingRepository implements ProcessingRepository {
	constructor(private readonly pool: Pool) {}

	async findAttemptAccess(attemptId: string) {
		const result = await this.pool.query<{
			integration_source_id: string;
			ordered_by_user_id: string | null;
		}>(
			`select test_order.integration_source_id, test_order.ordered_by_user_id
			 from respiratory.test_attempt attempt
			 join respiratory.test_order test_order on test_order.id = attempt.test_order_id
			 where attempt.id = $1`,
			[attemptId],
		);
		return result.rows[0]
			? {
					integrationSourceId: result.rows[0].integration_source_id,
					orderedByUserId: result.rows[0].ordered_by_user_id,
				}
			: null;
	}

	async reprocess(input: {
		attemptId: string;
		actorUserId: string;
		reason: string;
	}): Promise<ProcessingRunRecord> {
		const client = await this.pool.connect();
		try {
			await client.query("begin");
			const attempt = await client.query<{
				test_order_id: string;
				status: string;
			}>(
				`select test_order_id, status from respiratory.test_attempt
				 where id = $1 for update`,
				[input.attemptId],
			);
			const current = attempt.rows[0];
			if (!current)
				throw new OrderWorkflowError(
					404,
					"ATTEMPT_NOT_FOUND",
					"Attempt not found",
				);
			if (!["COMPLETED", "PARTIAL", "FAILED"].includes(current.status))
				throw new OrderWorkflowError(
					409,
					"ATTEMPT_NOT_PROCESSABLE",
					"Attempt is not processable",
				);

			const run = await createProcessingRun(client, {
				attemptId: input.attemptId,
				initiatedByUserId: input.actorUserId,
				autoApprove: false,
			});
			await client.query(
				`update respiratory.result_processing_run
				 set use_status = 'SUPERSEDED'
				 where attempt_id = $1 and use_status = 'APPROVED'`,
				[input.attemptId],
			);
			await client.query(
				`update respiratory.result_processing_run
				 set use_status = 'APPROVED', approved_by_user_id = $2,
				     approval_reason = $3, approved_at = statement_timestamp()
				 where id = $1`,
				[run.id, input.actorUserId, input.reason],
			);
			await client.query(
				`update respiratory.test_order
				 set display_attempt_id = $2, display_processing_run_id = $3
				 where id = $1`,
				[current.test_order_id, input.attemptId, run.id],
			);
			await client.query(
				`insert into respiratory.audit_event
				 (test_order_id, actor_type, actor_id, action, details)
				 values ($1, 'USER', $2, 'PROCESSING_RUN_APPROVED', $3)`,
				[
					current.test_order_id,
					input.actorUserId,
					{ runId: run.id, reason: input.reason },
				],
			);
			await client.query("commit");
			return {
				id: run.id,
				attemptId: input.attemptId,
				runNumber: run.runNumber,
				runStatus: "FINALIZED",
				useStatus: "APPROVED",
			};
		} catch (error) {
			await client.query("rollback");
			throw error;
		} finally {
			client.release();
		}
	}
}
