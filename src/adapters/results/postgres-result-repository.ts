import type { Pool } from "pg";
import { OrderWorkflowError } from "../../modules/orders/order-service.js";
import type {
	AuditRecord,
	NoteRecord,
	OrderResult,
	ResultRepository,
	RunResult,
} from "../../modules/results/result-service.js";

export class PostgresResultRepository implements ResultRepository {
	constructor(private readonly pool: Pool) {}

	async findOrderAccess(orderId: string) {
		const result = await this.pool.query<{
			integration_source_id: string;
			ordered_by_user_id: string | null;
		}>(
			"select integration_source_id, ordered_by_user_id from respiratory.test_order where id = $1",
			[orderId],
		);
		return result.rows[0]
			? {
					integrationSourceId: result.rows[0].integration_source_id,
					orderedByUserId: result.rows[0].ordered_by_user_id,
				}
			: null;
	}

	async findRunAccess(runId: string) {
		const result = await this.pool.query<{
			integration_source_id: string;
			ordered_by_user_id: string | null;
		}>(
			`select test_order.integration_source_id, test_order.ordered_by_user_id
			 from respiratory.result_processing_run run
			 join respiratory.test_attempt attempt on attempt.id = run.attempt_id
			 join respiratory.test_order test_order on test_order.id = attempt.test_order_id
			 where run.id = $1`,
			[runId],
		);
		return result.rows[0]
			? {
					integrationSourceId: result.rows[0].integration_source_id,
					orderedByUserId: result.rows[0].ordered_by_user_id,
				}
			: null;
	}

	async getOrderResult(orderId: string): Promise<OrderResult> {
		const order = await this.pool.query<{
			status: string;
			latest_outcome: string | null;
			display_processing_run_id: string | null;
		}>(
			`select status, latest_outcome, display_processing_run_id
			 from respiratory.test_order where id = $1`,
			[orderId],
		);
		const current = order.rows[0];
		if (!current)
			throw new OrderWorkflowError(404, "ORDER_NOT_FOUND", "Order not found");
		const attempts = await this.pool.query<{
			id: string;
			attempt_number: number;
			status: string;
			completed_at: Date | null;
		}>(
			`select id, attempt_number, status, completed_at
			 from respiratory.test_attempt where test_order_id = $1 order by attempt_number`,
			[orderId],
		);
		const runs = await this.pool.query<{
			id: string;
			attempt_id: string;
			run_number: number;
			use_status: string;
			configuration_version: number;
			created_at: Date;
			finalized_at: Date;
			void_reason: string | null;
		}>(
			`select run.id, run.attempt_id, run.run_number, run.use_status,
			        config.configuration_version, run.created_at, run.finalized_at, run.void_reason
			 from respiratory.result_processing_run run
			 join respiratory.processing_config config on config.id = run.processing_config_id
			 join respiratory.test_attempt attempt on attempt.id = run.attempt_id
			 where attempt.test_order_id = $1 and run.run_status = 'FINALIZED'
			 order by attempt.attempt_number, run.run_number`,
			[orderId],
		);
		const targets = await this.pool.query<{
			processing_run_id: string;
			target_code: string;
			display_name: string;
			validity_status: string;
			signal_value: string | null;
			classification: string;
			created_at: Date;
		}>(
			`select result.processing_run_id, target.target_code, target.display_name,
			        reading.validity_status, reading.signal_value, result.classification, result.created_at
			 from respiratory.virus_result result
			 join respiratory.panel_target target on target.id = result.panel_target_id
			 join respiratory.sensor_reading reading on reading.id = result.sensor_reading_id
			 join respiratory.test_attempt attempt on attempt.id = result.attempt_id
			 where attempt.test_order_id = $1 order by target.channel_number`,
			[orderId],
		);
		const notes = await this.pool.query<{
			id: string;
			author_id: string;
			note_text: string;
			created_at: Date;
		}>(
			`select id, author_id, note_text, created_at from respiratory.clinical_note
			 where test_order_id = $1 order by created_at, id`,
			[orderId],
		);
		const runRecords = runs.rows.map<RunResult>((run) => ({
			id: run.id,
			runNumber: run.run_number,
			useStatus: run.use_status,
			configurationVersion: run.configuration_version,
			createdAt: run.created_at,
			finalizedAt: run.finalized_at,
			voidReason: run.void_reason,
			targets: targets.rows
				.filter((target) => target.processing_run_id === run.id)
				.map((target) => ({
					targetCode: target.target_code,
					displayName: target.display_name,
					validity: target.validity_status,
					signalValue: target.signal_value,
					classification: target.classification,
					createdAt: target.created_at,
				})),
		}));
		const selectedRun = runRecords.find(
			(run) => run.id === current.display_processing_run_id,
		);
		const usableCurrentRunId =
			current.status !== "IN_PROGRESS" && selectedRun?.useStatus === "APPROVED"
				? selectedRun.id
				: null;
		const displayed = runRecords.find((run) => run.id === usableCurrentRunId);
		const warnings: string[] = [];
		if (current.status === "IN_PROGRESS" && current.display_processing_run_id)
			warnings.push("Testing in progress; prior results are history only.");
		if (current.latest_outcome === "PARTIAL")
			warnings.push("Partial panel: one or more targets are invalid.");
		if (
			!usableCurrentRunId &&
			runRecords.some((run) => run.useStatus === "VOID")
		)
			warnings.push("Result restricted; no current panel result is available.");
		return {
			orderId,
			status: current.status,
			latestOutcome: current.latest_outcome,
			currentRunId: usableCurrentRunId,
			panelSummary:
				displayed?.targets.length === 8 &&
				displayed.targets.every(
					(target) => target.classification === "NEGATIVE",
				)
					? "No targets detected in this eight-virus panel."
					: null,
			warnings,
			attempts: attempts.rows.map((attempt) => ({
				id: attempt.id,
				attemptNumber: attempt.attempt_number,
				status: attempt.status,
				completedAt: attempt.completed_at,
				runs: runRecords.filter(
					(run) =>
						runs.rows.find((row) => row.id === run.id)?.attempt_id ===
						attempt.id,
				),
			})),
			notes: notes.rows.map((note) => ({
				id: note.id,
				authorId: note.author_id,
				text: note.note_text,
				createdAt: note.created_at,
			})),
		};
	}

	async addNote(input: {
		orderId: string;
		actorUserId: string;
		text: string;
	}): Promise<NoteRecord> {
		const client = await this.pool.connect();
		try {
			await client.query("begin");
			const inserted = await client.query<{
				id: string;
				author_id: string;
				note_text: string;
				created_at: Date;
			}>(
				`insert into respiratory.clinical_note (test_order_id, author_id, note_text)
				 values ($1, $2, $3) returning id, author_id, note_text, created_at`,
				[input.orderId, input.actorUserId, input.text],
			);
			const note = inserted.rows[0];
			if (!note) throw new Error("Clinical note was not created");
			await client.query(
				`insert into respiratory.audit_event
				 (test_order_id, actor_type, actor_id, action, details)
				 values ($1, 'USER', $2, 'CLINICAL_NOTE_ADDED', $3)`,
				[input.orderId, input.actorUserId, { noteId: note.id }],
			);
			await client.query("commit");
			return {
				id: note.id,
				authorId: note.author_id,
				text: note.note_text,
				createdAt: note.created_at,
			};
		} catch (error) {
			await client.query("rollback");
			throw error;
		} finally {
			client.release();
		}
	}

	async listAudit(orderId: string): Promise<AuditRecord[]> {
		const result = await this.pool.query<{
			id: string;
			action: string;
			actor_type: string;
			actor_id: string | null;
			previous_state: string | null;
			new_state: string | null;
			details: Record<string, unknown>;
			created_at: Date;
		}>(
			`select id, action, actor_type, actor_id, previous_state, new_state, details, created_at
			 from respiratory.audit_event where test_order_id = $1 order by created_at, id`,
			[orderId],
		);
		return result.rows.map((row) => ({
			id: row.id,
			action: row.action,
			actorType: row.actor_type,
			actorId: row.actor_id,
			previousState: row.previous_state,
			newState: row.new_state,
			details: row.details,
			createdAt: row.created_at,
		}));
	}

	async voidRun(input: {
		runId: string;
		actorUserId: string;
		reason: string;
	}): Promise<void> {
		const client = await this.pool.connect();
		try {
			await client.query("begin");
			const found = await client.query<{
				test_order_id: string;
				use_status: string;
			}>(
				`select attempt.test_order_id, run.use_status
				 from respiratory.result_processing_run run
				 join respiratory.test_attempt attempt on attempt.id = run.attempt_id
				 where run.id = $1 for update of run`,
				[input.runId],
			);
			const run = found.rows[0];
			if (!run)
				throw new OrderWorkflowError(
					404,
					"RUN_NOT_FOUND",
					"Processing run not found",
				);
			if (run.use_status !== "VOID") {
				await client.query(
					`update respiratory.result_processing_run
					 set use_status = 'VOID', voided_by_user_id = $2, void_reason = $3,
					     voided_at = statement_timestamp() where id = $1`,
					[input.runId, input.actorUserId, input.reason],
				);
				await client.query(
					`update respiratory.test_order
					 set display_attempt_id = null, display_processing_run_id = null
					 where id = $1 and display_processing_run_id = $2`,
					[run.test_order_id, input.runId],
				);
				await client.query(
					`insert into respiratory.audit_event
					 (test_order_id, actor_type, actor_id, action, previous_state, new_state, details)
					 values ($1, 'USER', $2, 'PROCESSING_RUN_VOIDED', $3, 'VOID', $4)`,
					[
						run.test_order_id,
						input.actorUserId,
						run.use_status,
						{ runId: input.runId, reason: input.reason },
					],
				);
			}
			await client.query("commit");
		} catch (error) {
			await client.query("rollback");
			throw error;
		} finally {
			client.release();
		}
	}
}
