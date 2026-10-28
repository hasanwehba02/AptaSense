import type { Pool, PoolClient } from "pg";
import type {
	AttemptRecord,
	AttemptRepository,
	AttemptStatus,
	DeviceRecord,
	DeviceStatus,
	DeviceType,
} from "../../modules/attempts/attempt-service.js";
import { OrderWorkflowError } from "../../modules/orders/order-service.js";

type Queryable = Pick<Pool, "query"> | Pick<PoolClient, "query">;

interface AttemptRow {
	id: string;
	test_order_id: string;
	sample_id: string;
	device_id: string | null;
	started_by_user_id: string | null;
	attempt_number: number;
	status: AttemptStatus;
	failure_code: string | null;
	failure_reason: string | null;
	created_at: Date;
	started_at: Date | null;
	deadline_at: Date | null;
	completed_at: Date | null;
}

interface DeviceRow {
	id: string;
	device_code: string;
	device_type: DeviceType;
	status: DeviceStatus;
	created_at: Date;
	updated_at: Date;
}

const attemptColumns = `id, test_order_id, sample_id, device_id,
  started_by_user_id, attempt_number, status, failure_code, failure_reason,
  created_at, started_at, deadline_at, completed_at`;

function mapAttempt(row: AttemptRow): AttemptRecord {
	return {
		id: row.id,
		orderId: row.test_order_id,
		sampleId: row.sample_id,
		deviceId: row.device_id,
		startedByUserId: row.started_by_user_id,
		attemptNumber: row.attempt_number,
		status: row.status,
		failureCode: row.failure_code,
		failureReason: row.failure_reason,
		createdAt: row.created_at,
		startedAt: row.started_at,
		deadlineAt: row.deadline_at,
		completedAt: row.completed_at,
	};
}

function mapDevice(row: DeviceRow): DeviceRecord {
	return {
		id: row.id,
		deviceCode: row.device_code,
		deviceType: row.device_type,
		status: row.status,
		createdAt: row.created_at,
		updatedAt: row.updated_at,
	};
}

function isPostgresError(error: unknown, code: string): boolean {
	return (
		typeof error === "object" &&
		error !== null &&
		"code" in error &&
		error.code === code
	);
}

async function audit(
	client: Queryable,
	input: {
		actorUserId: string;
		action: string;
		orderId?: string;
		previousState?: string;
		newState?: string;
		details?: Record<string, unknown>;
	},
): Promise<void> {
	await client.query(
		`insert into respiratory.audit_event
		   (test_order_id, actor_type, actor_id, action, previous_state, new_state, details)
		 values ($1, 'USER', $2, $3, $4, $5, $6)`,
		[
			input.orderId ?? null,
			input.actorUserId,
			input.action,
			input.previousState ?? null,
			input.newState ?? null,
			input.details ?? {},
		],
	);
}

async function loadAttempt(
	client: Queryable,
	attemptId: string,
): Promise<AttemptRecord | null> {
	const result = await client.query<AttemptRow>(
		`select ${attemptColumns}
		 from respiratory.test_attempt where id = $1`,
		[attemptId],
	);
	return result.rows[0] ? mapAttempt(result.rows[0]) : null;
}

export class PostgresAttemptRepository implements AttemptRepository {
	constructor(private readonly pool: Pool) {}

	async findOrderAccess(orderId: string) {
		const result = await this.pool.query<{
			id: string;
			integration_source_id: string;
			ordered_by_user_id: string | null;
		}>(
			`select id, integration_source_id, ordered_by_user_id
			 from respiratory.test_order where id = $1`,
			[orderId],
		);
		const row = result.rows[0];
		return row
			? {
					orderId: row.id,
					integrationSourceId: row.integration_source_id,
					orderedByUserId: row.ordered_by_user_id,
				}
			: null;
	}

	async findAttempt(attemptId: string) {
		const result = await this.pool.query<
			AttemptRow & {
				integration_source_id: string;
				ordered_by_user_id: string | null;
			}
		>(
			`select
			   test_attempt.id,
			   test_attempt.test_order_id,
			   test_attempt.sample_id,
			   test_attempt.device_id,
			   test_attempt.started_by_user_id,
			   test_attempt.attempt_number,
			   test_attempt.status,
			   test_attempt.failure_code,
			   test_attempt.failure_reason,
			   test_attempt.created_at,
			   test_attempt.started_at,
			   test_attempt.deadline_at,
			   test_attempt.completed_at,
			   test_order.integration_source_id
			   , test_order.ordered_by_user_id
			 from respiratory.test_attempt
			 join respiratory.test_order on test_order.id = test_attempt.test_order_id
			 where test_attempt.id = $1`,
			[attemptId],
		);
		const row = result.rows[0];
		return row
			? {
					...mapAttempt(row),
					integrationSourceId: row.integration_source_id,
					orderedByUserId: row.ordered_by_user_id,
				}
			: null;
	}

	async listAttempts(orderId: string): Promise<AttemptRecord[]> {
		const result = await this.pool.query<AttemptRow>(
			`select ${attemptColumns} from respiratory.test_attempt
			 where test_order_id = $1 order by attempt_number`,
			[orderId],
		);
		return result.rows.map(mapAttempt);
	}

	async createAttempt(input: {
		orderId: string;
		sampleId: string;
		actorUserId: string;
		retryReason: string | null;
	}): Promise<AttemptRecord> {
		const client = await this.pool.connect();
		try {
			await client.query("begin");
			const order = await client.query<{
				status: string;
				integration_source_id: string;
				patient_reference_id: string;
			}>(
				`select status, integration_source_id, patient_reference_id
				 from respiratory.test_order where id = $1 for update`,
				[input.orderId],
			);
			const orderRow = order.rows[0];
			if (!orderRow) {
				throw new OrderWorkflowError(404, "ORDER_NOT_FOUND", "Order not found");
			}
			if (["CANCELLED", "CLOSED", "COMPLETED"].includes(orderRow.status)) {
				throw new OrderWorkflowError(
					409,
					"ORDER_STATE_CONFLICT",
					"Order does not accept another attempt",
				);
			}
			const verification = await client.query(
				`select 1 from respiratory.patient_identity_verification
				 where test_order_id = $1 and integration_source_id = $2
				   and patient_reference_id = $3 and outcome = 'VERIFIED'
				   and expires_at > now()
				 limit 1`,
				[
					input.orderId,
					orderRow.integration_source_id,
					orderRow.patient_reference_id,
				],
			);
			if (!verification.rowCount) {
				throw new OrderWorkflowError(
					409,
					"IDENTITY_VERIFICATION_REQUIRED",
					"Current patient identity verification is required",
				);
			}

			const prior = await client.query<{
				attempt_number: number;
				status: AttemptStatus;
			}>(
				`select attempt_number, status from respiratory.test_attempt
				 where test_order_id = $1 order by attempt_number desc limit 1`,
				[input.orderId],
			);
			const previous = prior.rows[0];
			if (!input.retryReason && previous) {
				throw new OrderWorkflowError(
					409,
					"ATTEMPT_ALREADY_EXISTS",
					"Initial attempt already exists",
				);
			}
			if (input.retryReason) {
				if (
					!previous ||
					!["FAILED", "TIMED_OUT", "PARTIAL", "CANCELLED"].includes(
						previous.status,
					)
				) {
					throw new OrderWorkflowError(
						409,
						"RETRY_NOT_ALLOWED",
						"Retry requires a non-success terminal attempt",
					);
				}
			}

			const sample = await client.query<{ status: string }>(
				`select status from respiratory.test_sample
				 where id = $1 and test_order_id = $2 for update`,
				[input.sampleId, input.orderId],
			);
			if (!sample.rows[0]) {
				throw new OrderWorkflowError(
					404,
					"SAMPLE_NOT_FOUND",
					"Sample not found",
				);
			}
			if (sample.rows[0].status !== "VERIFIED") {
				throw new OrderWorkflowError(
					409,
					"SAMPLE_STATE_CONFLICT",
					"Attempt requires a verified sample",
				);
			}
			const used = await client.query(
				"select 1 from respiratory.test_attempt where sample_id = $1 limit 1",
				[input.sampleId],
			);
			if (used.rowCount) {
				throw new OrderWorkflowError(
					409,
					"SAMPLE_ALREADY_ASSIGNED",
					"Sample cannot be reused",
				);
			}

			const attemptNumber = (previous?.attempt_number ?? 0) + 1;
			const inserted = await client.query<AttemptRow>(
				`insert into respiratory.test_attempt
				   (test_order_id, sample_id, attempt_number)
				 values ($1, $2, $3) returning ${attemptColumns}`,
				[input.orderId, input.sampleId, attemptNumber],
			);
			const row = inserted.rows[0];
			if (!row) throw new Error("Attempt insert returned no row");
			await client.query(
				`update respiratory.test_order
				 set status = 'IN_PROGRESS', version = version + 1 where id = $1`,
				[input.orderId],
			);
			await audit(client, {
				actorUserId: input.actorUserId,
				action: input.retryReason
					? "ATTEMPT_RETRY_APPROVED"
					: "ATTEMPT_CREATED",
				orderId: input.orderId,
				newState: "CREATED",
				details: {
					attemptId: row.id,
					attemptNumber,
					sampleId: input.sampleId,
					...(input.retryReason ? { reason: input.retryReason } : {}),
				},
			});
			await client.query("commit");
			return mapAttempt(row);
		} catch (error) {
			await client.query("rollback");
			if (isPostgresError(error, "23505")) {
				throw new OrderWorkflowError(
					409,
					"ACTIVE_ATTEMPT_EXISTS",
					"Order already has an active attempt",
				);
			}
			throw error;
		} finally {
			client.release();
		}
	}

	async startAttempt(input: {
		attemptId: string;
		deviceId: string;
		actorUserId: string;
		startedAt: Date;
		deadlineAt: Date;
	}): Promise<AttemptRecord> {
		const client = await this.pool.connect();
		try {
			await client.query("begin");
			const current = await this.lockAttempt(client, input.attemptId);
			if (current.status !== "CREATED") this.stateConflict();
			const device = await client.query(
				"select 1 from respiratory.device where id = $1 and status = 'ACTIVE' for share",
				[input.deviceId],
			);
			if (device.rowCount !== 1) {
				throw new OrderWorkflowError(
					422,
					"DEVICE_UNAVAILABLE",
					"Device is not active",
				);
			}
			await client.query(
				`update respiratory.test_attempt
				 set status = 'RUNNING', device_id = $2, started_by_user_id = $3,
				     started_at = $4, deadline_at = $5
				 where id = $1`,
				[
					input.attemptId,
					input.deviceId,
					input.actorUserId,
					input.startedAt,
					input.deadlineAt,
				],
			);
			await client.query(
				"update respiratory.test_sample set status = 'CONSUMED' where id = $1",
				[current.sampleId],
			);
			await audit(client, {
				actorUserId: input.actorUserId,
				action: "ATTEMPT_STARTED",
				orderId: current.orderId,
				previousState: "CREATED",
				newState: "RUNNING",
				details: { attemptId: input.attemptId, deviceId: input.deviceId },
			});
			const updated = await loadAttempt(client, input.attemptId);
			if (!updated) throw new Error("Started attempt could not be loaded");
			await client.query("commit");
			return updated;
		} catch (error) {
			await client.query("rollback");
			throw error;
		} finally {
			client.release();
		}
	}

	failAttempt(input: {
		attemptId: string;
		actorUserId: string;
		failureCode: string;
		failureReason: string;
		completedAt: Date;
	}): Promise<AttemptRecord> {
		return this.finish(input, "FAILED");
	}

	cancelAttempt(input: {
		attemptId: string;
		actorUserId: string;
		reason: string;
		completedAt: Date;
	}): Promise<AttemptRecord> {
		return this.finish(
			{
				...input,
				failureCode: "CANCELLED_BY_OPERATOR",
				failureReason: input.reason,
			},
			"CANCELLED",
		);
	}

	async createDevice(input: {
		deviceCode: string;
		deviceType: DeviceType;
		actorUserId: string;
	}): Promise<DeviceRecord> {
		try {
			const result = await this.pool.query<DeviceRow>(
				`insert into respiratory.device (device_code, device_type)
				 values ($1, $2)
				 returning id, device_code, device_type, status, created_at, updated_at`,
				[input.deviceCode, input.deviceType],
			);
			const row = result.rows[0];
			if (!row) throw new Error("Device insert returned no row");
			await audit(this.pool, {
				actorUserId: input.actorUserId,
				action: "DEVICE_REGISTERED",
				details: { deviceId: row.id, deviceCode: row.device_code },
			});
			return mapDevice(row);
		} catch (error) {
			if (isPostgresError(error, "23505")) {
				throw new OrderWorkflowError(
					409,
					"DEVICE_CODE_EXISTS",
					"Device code already exists",
				);
			}
			throw error;
		}
	}

	async setDeviceStatus(input: {
		deviceId: string;
		status: DeviceStatus;
		actorUserId: string;
	}): Promise<DeviceRecord> {
		const client = await this.pool.connect();
		try {
			await client.query("begin");
			const current = await client.query<DeviceRow>(
				`select id, device_code, device_type, status, created_at, updated_at
				 from respiratory.device where id = $1 for update`,
				[input.deviceId],
			);
			const row = current.rows[0];
			if (!row) {
				throw new OrderWorkflowError(
					404,
					"DEVICE_NOT_FOUND",
					"Device not found",
				);
			}
			if (input.status !== "ACTIVE") {
				const running = await client.query(
					"select 1 from respiratory.test_attempt where device_id = $1 and status = 'RUNNING' limit 1",
					[input.deviceId],
				);
				if (running.rowCount) {
					throw new OrderWorkflowError(
						409,
						"DEVICE_IN_USE",
						"Running attempt uses this device",
					);
				}
			}
			const updated = await client.query<DeviceRow>(
				`update respiratory.device set status = $2 where id = $1
				 returning id, device_code, device_type, status, created_at, updated_at`,
				[input.deviceId, input.status],
			);
			await audit(client, {
				actorUserId: input.actorUserId,
				action: "DEVICE_STATUS_CHANGED",
				previousState: row.status,
				newState: input.status,
				details: { deviceId: input.deviceId },
			});
			await client.query("commit");
			return mapDevice(updated.rows[0] as DeviceRow);
		} catch (error) {
			await client.query("rollback");
			throw error;
		} finally {
			client.release();
		}
	}

	private async lockAttempt(
		client: PoolClient,
		attemptId: string,
	): Promise<AttemptRecord> {
		const lookup = await client.query<{ test_order_id: string }>(
			"select test_order_id from respiratory.test_attempt where id = $1",
			[attemptId],
		);
		const orderId = lookup.rows[0]?.test_order_id;
		if (!orderId) {
			throw new OrderWorkflowError(
				404,
				"ATTEMPT_NOT_FOUND",
				"Attempt not found",
			);
		}
		await client.query(
			"select id from respiratory.test_order where id = $1 for update",
			[orderId],
		);
		const result = await client.query<AttemptRow>(
			`select ${attemptColumns} from respiratory.test_attempt where id = $1 for update`,
			[attemptId],
		);
		const row = result.rows[0];
		if (!row) {
			throw new OrderWorkflowError(
				404,
				"ATTEMPT_NOT_FOUND",
				"Attempt not found",
			);
		}
		return mapAttempt(row);
	}

	private stateConflict(): never {
		throw new OrderWorkflowError(
			409,
			"ATTEMPT_STATE_CONFLICT",
			"Attempt cannot transition from its current state",
		);
	}

	private async finish(
		input: {
			attemptId: string;
			actorUserId: string;
			failureCode: string;
			failureReason: string;
			completedAt: Date;
		},
		target: "FAILED" | "CANCELLED",
	): Promise<AttemptRecord> {
		const client = await this.pool.connect();
		try {
			await client.query("begin");
			const current = await this.lockAttempt(client, input.attemptId);
			if (
				(target === "FAILED" && current.status !== "RUNNING") ||
				(target === "CANCELLED" &&
					!["CREATED", "RUNNING"].includes(current.status))
			) {
				this.stateConflict();
			}
			await client.query(
				`update respiratory.test_attempt
				 set status = $2, failure_code = $3, failure_reason = $4, completed_at = $5
				 where id = $1`,
				[
					input.attemptId,
					target,
					input.failureCode,
					input.failureReason,
					input.completedAt,
				],
			);
			await client.query(
				`update respiratory.test_order
				 set status = 'FAILED', latest_outcome = 'FAILED', version = version + 1
				 where id = $1`,
				[current.orderId],
			);
			await audit(client, {
				actorUserId: input.actorUserId,
				action: target === "FAILED" ? "ATTEMPT_FAILED" : "ATTEMPT_CANCELLED",
				orderId: current.orderId,
				previousState: current.status,
				newState: target,
				details: {
					attemptId: input.attemptId,
					failureCode: input.failureCode,
					reason: input.failureReason,
				},
			});
			const updated = await loadAttempt(client, input.attemptId);
			if (!updated) throw new Error("Finished attempt could not be loaded");
			await client.query("commit");
			return updated;
		} catch (error) {
			await client.query("rollback");
			throw error;
		} finally {
			client.release();
		}
	}
}
