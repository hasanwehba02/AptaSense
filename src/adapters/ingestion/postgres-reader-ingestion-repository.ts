import type { Pool } from "pg";
import {
	type IngestionResult,
	ReaderIngestionError,
	type ReaderIngestionRepository,
} from "../../modules/ingestion/reader-ingestion.js";
import { createProcessingRun } from "../processing/postgres-processing.js";

export class PostgresReaderIngestionRepository
	implements ReaderIngestionRepository
{
	constructor(private readonly pool: Pool) {}

	async ingest(
		input: Parameters<ReaderIngestionRepository["ingest"]>[0],
	): Promise<IngestionResult> {
		const client = await this.pool.connect();
		try {
			await client.query("begin");
			await client.query(
				`update respiratory.reader_message
				 set raw_payload = null, raw_payload_expires_at = null
				 where raw_payload_expires_at <= statement_timestamp()`,
			);
			await client.query(
				"select pg_advisory_xact_lock(hashtextextended($1, 0))",
				[`${input.deviceId}:${input.messageId}`],
			);
			const previous = await client.query<{
				id: string;
				attempt_id: string;
				payload_hash: string;
			}>(
				`select id, attempt_id, payload_hash from respiratory.reader_message
				 where device_id = $1 and message_id = $2`,
				[input.deviceId, input.messageId],
			);
			const prior = previous.rows[0];
			if (prior) {
				if (
					prior.attempt_id !== input.attemptId ||
					prior.payload_hash !== input.payloadHash
				) {
					throw new ReaderIngestionError(
						409,
						"MESSAGE_ID_CONFLICT",
						"Message ID was reused with different content",
					);
				}
				await client.query("commit");
				return {
					messageId: input.messageId,
					status: "ACCEPTED",
					replayed: true,
					readingCount: 8,
				};
			}

			const attempt = await client.query<{
				status: string;
				device_id: string | null;
				order_status: string;
			}>(
				`select attempt.status, attempt.device_id, test_order.status as order_status
				 from respiratory.test_attempt as attempt
				 join respiratory.test_order as test_order on test_order.id = attempt.test_order_id
				 where attempt.id = $1
				 for update of attempt, test_order`,
				[input.attemptId],
			);
			const current = attempt.rows[0];
			if (!current)
				throw new ReaderIngestionError(
					404,
					"ATTEMPT_NOT_FOUND",
					"Attempt not found",
				);
			if (current.device_id !== input.deviceId) {
				throw new ReaderIngestionError(
					403,
					"DEVICE_NOT_ASSIGNED",
					"Device is not assigned to attempt",
				);
			}
			if (current.order_status === "CANCELLED") {
				throw new ReaderIngestionError(
					409,
					"ORDER_CANCELLED",
					"Order is cancelled",
				);
			}
			if (current.status !== "RUNNING") {
				throw new ReaderIngestionError(
					409,
					"ATTEMPT_TERMINAL_OR_SUPERSEDED",
					"Attempt is not running",
				);
			}
			const accepted = await client.query(
				"select 1 from respiratory.reader_message where attempt_id = $1 and processing_status = 'ACCEPTED' limit 1",
				[input.attemptId],
			);
			if (accepted.rowCount) {
				throw new ReaderIngestionError(
					409,
					"ATTEMPT_ALREADY_INGESTED",
					"Attempt already has an accepted message",
				);
			}

			await client.query(
				`insert into respiratory.reader_message
				 (attempt_id, device_id, message_id, payload_hash, payload_size_bytes,
				  raw_payload, raw_payload_expires_at, processing_status)
				 values ($1, $2, $3, $4, $5, $6, $7, 'ACCEPTED')`,
				[
					input.attemptId,
					input.deviceId,
					input.messageId,
					input.payloadHash,
					input.payloadSizeBytes,
					input.rawPayload,
					input.rawPayloadExpiresAt,
				],
			);
			for (const reading of input.readings) {
				const inserted = await client.query(
					`insert into respiratory.sensor_reading
					 (attempt_id, panel_target_id, signal_value, validity_status, invalid_reason)
					 select $1, id, $3, $4, $5 from respiratory.panel_target
					 where panel_type = 'RESPIRATORY_8' and target_code = $2`,
					[
						input.attemptId,
						reading.targetCode,
						reading.value,
						reading.validity,
						reading.invalidReason,
					],
				);
				if (inserted.rowCount !== 1)
					throw new Error("Panel target is unavailable");
			}
			const run = await createProcessingRun(client, {
				attemptId: input.attemptId,
				initiatedByUserId: null,
				autoApprove: true,
			});
			const attemptStatus =
				run.invalidCount === 0
					? "COMPLETED"
					: run.invalidCount === 8
						? "FAILED"
						: "PARTIAL";
			const orderOutcome =
				attemptStatus === "COMPLETED"
					? "COMPLETE"
					: attemptStatus === "PARTIAL"
						? "PARTIAL"
						: "FAILED";
			await client.query(
				`update respiratory.test_attempt
				 set status = $2, completed_at = statement_timestamp(),
				     failure_code = case when $2 = 'FAILED' then 'NO_VALID_READINGS' else null end,
				     failure_reason = case when $2 = 'FAILED' then 'All synthetic readings were invalid' else null end
				 where id = $1`,
				[input.attemptId, attemptStatus],
			);
			await client.query(
				`update respiratory.test_order
				 set status = $2, latest_outcome = $3,
				     display_attempt_id = $1, display_processing_run_id = $4
				 where id = (select test_order_id from respiratory.test_attempt where id = $1)`,
				[input.attemptId, attemptStatus, orderOutcome, run.id],
			);
			await client.query(
				`insert into respiratory.audit_event
				 (test_order_id, actor_type, actor_id, action, details)
				 select test_order_id, 'DEVICE', $2, 'READER_MESSAGE_ACCEPTED', $3
				 from respiratory.test_attempt where id = $1`,
				[
					input.attemptId,
					input.deviceId,
					{ messageId: input.messageId, processingRunId: run.id },
				],
			);
			await client.query("commit");
			return {
				messageId: input.messageId,
				status: "ACCEPTED",
				replayed: false,
				readingCount: 8,
			};
		} catch (error) {
			await client.query("rollback");
			throw error;
		} finally {
			client.release();
		}
	}
}
