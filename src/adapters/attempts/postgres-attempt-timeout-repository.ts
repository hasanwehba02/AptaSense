import type { Pool } from "pg";
import type { AttemptTimeoutRepository } from "../../modules/attempts/attempt-timeout-worker.js";

export class PostgresAttemptTimeoutRepository
	implements AttemptTimeoutRepository
{
	constructor(private readonly pool: Pool) {}

	async timeoutOverdue(now: Date, batchSize: number): Promise<number> {
		const client = await this.pool.connect();
		try {
			await client.query("begin");
			const timedOut = await client.query<{
				id: string;
				test_order_id: string;
			}>(
				`with claimed as (
				   select attempt.id
				   from respiratory.test_attempt as attempt
				   join respiratory.test_order as test_order
				     on test_order.id = attempt.test_order_id
				   where attempt.status = 'RUNNING' and attempt.deadline_at <= $1
				   order by attempt.deadline_at, attempt.id
				   for update of test_order, attempt skip locked
				   limit $2
				 )
				 update respiratory.test_attempt as attempt
				 set status = 'TIMED_OUT', failure_code = 'DEADLINE_EXCEEDED',
				     failure_reason = 'Attempt exceeded its processing deadline',
				     completed_at = $1
				 from claimed
				 where attempt.id = claimed.id and attempt.status = 'RUNNING'
				 returning attempt.id, attempt.test_order_id`,
				[now, batchSize],
			);
			for (const row of timedOut.rows) {
				await client.query(
					`update respiratory.test_order
					 set status = 'FAILED', latest_outcome = 'FAILED', version = version + 1
					 where id = $1`,
					[row.test_order_id],
				);
				await client.query(
					`insert into respiratory.audit_event
					   (test_order_id, actor_type, action, previous_state, new_state, details)
					 values ($1, 'SYSTEM', 'ATTEMPT_TIMED_OUT', 'RUNNING', 'TIMED_OUT', $2)`,
					[row.test_order_id, { attemptId: row.id }],
				);
			}
			await client.query("commit");
			return timedOut.rowCount ?? 0;
		} catch (error) {
			await client.query("rollback");
			throw error;
		} finally {
			client.release();
		}
	}
}
