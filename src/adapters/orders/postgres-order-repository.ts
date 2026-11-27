import type { Pool, PoolClient } from "pg";
import {
	OrderWorkflowError,
	type CreateOrderPersistenceInput,
	type IntegrationSourceRecord,
	type OrderRecord,
	type OrderRepository,
	type OrderStatus,
	type OrderWorklistQuery,
	type OrderWorklistSummary,
	type PatientIdentityVerificationRecord,
	type PatientHistoryEntry,
	formatTestId,
	type SampleRecord,
	type SampleStatus,
} from "../../modules/orders/order-service.js";

type Queryable = Pick<Pool, "query"> | Pick<PoolClient, "query">;

interface OrderRow {
	id: string;
	test_number: string;
	registered_patient: boolean;
	integration_source_id: string;
	integration_source_code: string;
	ordered_by_user_id: string | null;
	external_patient_id: string;
	external_order_id: string | null;
	panel_type: "RESPIRATORY_8";
	priority: "ROUTINE" | "URGENT";
	status: OrderStatus;
	latest_outcome: "COMPLETE" | "PARTIAL" | "FAILED" | null;
	version: string;
	ordered_at: Date;
}

interface OrderWorklistRow {
	id: string;
	test_number: string;
	integration_source_code: string;
	external_patient_id: string;
	external_order_id: string | null;
	priority: "ROUTINE" | "URGENT";
	status: OrderStatus;
	latest_outcome: "COMPLETE" | "PARTIAL" | "FAILED" | null;
	result_availability: "NONE" | "CURRENT" | "HISTORICAL_ONLY";
	version: string;
	ordered_at: Date;
	updated_at: Date;
}

interface SampleRow {
	id: string;
	test_order_id: string;
	sample_code: string;
	sample_type: "NASAL_SWAB";
	status: SampleStatus;
	collected_at: Date | null;
	created_at: Date;
}

interface PatientIdentityVerificationRow {
	id: string;
	test_order_id: string;
	verified_by_user_id: string;
	outcome: "VERIFIED" | "MISMATCH" | "UNAVAILABLE";
	verified_at: Date;
	expires_at: Date | null;
}

function mapPatientIdentityVerification(
	row: PatientIdentityVerificationRow,
): PatientIdentityVerificationRecord {
	return {
		id: row.id,
		orderId: row.test_order_id,
		operatorUserId: row.verified_by_user_id,
		outcome: row.outcome,
		verifiedAt: row.verified_at,
		expiresAt: row.expires_at,
	};
}

function mapSample(row: SampleRow): SampleRecord {
	return {
		id: row.id,
		orderId: row.test_order_id,
		sampleCode: row.sample_code,
		sampleType: row.sample_type,
		status: row.status,
		collectedAt: row.collected_at,
		createdAt: row.created_at,
	};
}

async function querySample(
	client: Queryable,
	orderId: string,
	sampleId: string,
): Promise<SampleRecord | null> {
	const result = await client.query<SampleRow>(
		`select id, test_order_id, sample_code, sample_type, status, collected_at, created_at
		 from respiratory.test_sample
		 where id = $1 and test_order_id = $2`,
		[sampleId, orderId],
	);
	return result.rows[0] ? mapSample(result.rows[0]) : null;
}

async function queryOrder(
	client: Queryable,
	orderId: string,
): Promise<OrderRecord | null> {
	const result = await client.query<OrderRow>(
		`select
		   test_order.id,
		   test_order.test_number::text,
		   patient_reference.registered_patient_id is not null as registered_patient,
		   test_order.integration_source_id,
		   integration_source.source_code as integration_source_code,
		   test_order.ordered_by_user_id,
		   patient_reference.external_patient_id,
		   test_order.external_order_id,
		   test_order.panel_type,
		   test_order.priority,
		   test_order.status,
		   test_order.latest_outcome,
		   test_order.version::text,
		   test_order.ordered_at
		 from respiratory.test_order
		 join respiratory.integration_source
		   on integration_source.id = test_order.integration_source_id
		 join respiratory.patient_reference
		   on patient_reference.id = test_order.patient_reference_id
		 where test_order.id = $1`,
		[orderId],
	);
	const row = result.rows[0];
	if (!row) return null;
	const samples = await client.query<SampleRow>(
		`select id, test_order_id, sample_code, sample_type, status, collected_at, created_at
		 from respiratory.test_sample
		 where test_order_id = $1
		 order by created_at, id`,
		[orderId],
	);
	return {
		id: row.id,
		testId: formatTestId(row.test_number),
		registeredPatient: row.registered_patient,
		integrationSourceId: row.integration_source_id,
		integrationSourceCode: row.integration_source_code,
		orderedByUserId: row.ordered_by_user_id,
		externalPatientId: row.external_patient_id,
		externalOrderId: row.external_order_id,
		panelType: row.panel_type,
		priority: row.priority,
		status: row.status,
		latestOutcome: row.latest_outcome,
		version: Number(row.version),
		orderedAt: row.ordered_at,
		samples: samples.rows.map(mapSample),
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

async function insertAudit(
	client: Queryable,
	input: {
		actorUserId: string;
		action: string;
		testOrderId?: string;
		details?: Record<string, unknown>;
		previousState?: string;
		newState?: string;
	},
): Promise<void> {
	await client.query(
		`insert into respiratory.audit_event
		   (test_order_id, actor_type, actor_id, action, previous_state, new_state, details)
		 values ($1, 'USER', $2, $3, $4, $5, $6)`,
		[
			input.testOrderId ?? null,
			input.actorUserId,
			input.action,
			input.previousState ?? null,
			input.newState ?? null,
			input.details ?? {},
		],
	);
}

async function requireCurrentIdentityVerification(
	client: Queryable,
	orderId: string,
	sourceId: string,
	patientReferenceId: string,
): Promise<void> {
	const verification = await client.query(
		`select 1 from respiratory.patient_identity_verification
		 where test_order_id = $1 and integration_source_id = $2
		   and patient_reference_id = $3 and outcome = 'VERIFIED'
		   and expires_at > now()
		 limit 1`,
		[orderId, sourceId, patientReferenceId],
	);
	if (!verification.rowCount) {
		throw new OrderWorkflowError(
			409,
			"IDENTITY_VERIFICATION_REQUIRED",
			"Current patient identity verification is required",
		);
	}
}

export class PostgresOrderRepository implements OrderRepository {
	constructor(private readonly pool: Pool) {}

	async hasRegisteredPatient(
		sourceId: string,
		patientId: string,
	): Promise<boolean> {
		const { rows } = await this.pool.query<{ found: boolean }>(
			`select exists (select 1 from respiratory.patient_reference
			 where integration_source_id = $1 and external_patient_id = $2 and registered_patient_id is not null) as found`,
			[sourceId, patientId],
		);
		return rows[0]?.found ?? false;
	}

	async matchPatient(sourceId: string, lookupKey: string) {
		const { rows } = await this.pool.query<{
			patientId: string;
			checkKey: string;
		}>(
			`select ref.external_patient_id as "patientId", patient.identity_check_key as "checkKey"
			 from respiratory.patient_reference ref join respiratory.registered_patient patient on patient.id = ref.registered_patient_id
			 where ref.integration_source_id = $1 and patient.tc_lookup_key = $2`,
			[sourceId, lookupKey],
		);
		return rows[0] ?? null;
	}

	async registerPatient(sourceId: string, lookupKey: string, checkKey: string) {
		const client = await this.pool.connect();
		try {
			await client.query("begin");
			await client.query(
				`insert into respiratory.registered_patient (tc_lookup_key, identity_check_key)
				 values ($1, $2) on conflict (tc_lookup_key) do nothing`,
				[lookupKey, checkKey],
			);
			const { rows } = await client.query<{
				id: string;
				patient_number: string;
				checkKey: string;
			}>(
				`select id, patient_number::text, identity_check_key as "checkKey"
				 from respiratory.registered_patient where tc_lookup_key = $1`,
				[lookupKey],
			);
			const patient = rows[0];
			if (!patient) throw new Error("Missing registered patient");
			const patientId = `P-${patient.patient_number.padStart(4, "0")}`;
			if (patient.checkKey === checkKey) {
				await client.query(
					`insert into respiratory.patient_reference (integration_source_id, external_patient_id, registered_patient_id)
					 values ($1, $2, $3) on conflict (integration_source_id, registered_patient_id) do nothing`,
					[sourceId, patientId, patient.id],
				);
			}
			await client.query("commit");
			return { patientId, checkKey: patient.checkKey };
		} catch (error) {
			await client.query("rollback");
			throw error;
		} finally {
			client.release();
		}
	}

	async patientHistory(
		sourceId: string,
		patientId: string,
		ownerId: string | null,
	): Promise<PatientHistoryEntry[]> {
		const { rows } = await this.pool.query<
			Omit<PatientHistoryEntry, "testId"> & { test_number: string }
		>(
			`select case when $3::uuid is null or o.ordered_by_user_id = $3 then o.id end as id,
			 o.test_number::text, o.status, o.ordered_at as "orderedAt",
			 case when $3::uuid is null or o.ordered_by_user_id = $3 then o.latest_outcome end as "latestOutcome"
			 from respiratory.test_order o join respiratory.patient_reference p on p.id = o.patient_reference_id
			 where o.integration_source_id = $1 and p.external_patient_id = $2
			 order by o.ordered_at desc, o.id desc limit 25`,
			[sourceId, patientId, ownerId],
		);
		return rows.map(({ test_number, ...order }) => ({
			...order,
			testId: formatTestId(test_number),
		}));
	}

	async findSourceByCode(
		sourceCode: string,
	): Promise<IntegrationSourceRecord | null> {
		const result = await this.pool.query<{
			id: string;
			source_code: string;
			status: "ACTIVE" | "DISABLED";
		}>(
			`select id, source_code, status
			 from respiratory.integration_source
			 where source_code = $1`,
			[sourceCode],
		);
		const row = result.rows[0];
		return row
			? { id: row.id, code: row.source_code, status: row.status }
			: null;
	}

	async findSubmission(
		integrationSourceId: string,
		orderedByUserId: string,
		idempotencyKey: string,
	): Promise<{ requestHash: string; order: OrderRecord } | null> {
		const result = await this.pool.query<{
			request_hash: string;
			test_order_id: string;
		}>(
			`select request_hash, test_order_id
			 from respiratory.order_submission
			 where integration_source_id = $1 and ordered_by_user_id = $2 and idempotency_key = $3`,
			[integrationSourceId, orderedByUserId, idempotencyKey],
		);
		const row = result.rows[0];
		if (!row) return null;
		const order = await queryOrder(this.pool, row.test_order_id);
		if (!order) throw new Error("Idempotent order no longer exists");
		return { requestHash: row.request_hash, order };
	}

	async createOrder(
		input: CreateOrderPersistenceInput,
	): Promise<{ order: OrderRecord; replayed: boolean }> {
		const client = await this.pool.connect();
		try {
			await client.query("begin");
			await client.query(
				"select pg_advisory_xact_lock(hashtextextended($1, 0))",
				[`${input.source.id}:${input.orderedByUserId}:${input.idempotencyKey}`],
			);
			const previous = await client.query<{
				request_hash: string;
				test_order_id: string;
			}>(
				`select request_hash, test_order_id
				 from respiratory.order_submission
				 where integration_source_id = $1 and ordered_by_user_id = $2 and idempotency_key = $3`,
				[input.source.id, input.orderedByUserId, input.idempotencyKey],
			);
			const existing = previous.rows[0];
			if (existing) {
				if (existing.request_hash !== input.requestHash) {
					throw new OrderWorkflowError(
						409,
						"IDEMPOTENCY_CONFLICT",
						"Idempotency key was already used for another request",
					);
				}
				const order = await queryOrder(client, existing.test_order_id);
				if (!order) throw new Error("Idempotent order no longer exists");
				await client.query("commit");
				return { order, replayed: true };
			}

			const source = await client.query(
				`select id from respiratory.integration_source
				 where id = $1 and source_code = $2 and status = 'ACTIVE'
				 for share`,
				[input.source.id, input.source.code],
			);
			if (source.rowCount !== 1) {
				throw new OrderWorkflowError(
					422,
					"SOURCE_UNAVAILABLE",
					"Integration source is unavailable",
				);
			}

			await client.query(
				`insert into respiratory.patient_reference
				   (integration_source_id, external_patient_id)
				 values ($1, $2)
				 on conflict (integration_source_id, external_patient_id) do nothing`,
				[input.source.id, input.externalPatientId],
			);
			const patient = await client.query<{ id: string }>(
				`select id from respiratory.patient_reference
				 where integration_source_id = $1 and external_patient_id = $2`,
				[input.source.id, input.externalPatientId],
			);
			const patientId = patient.rows[0]?.id;
			if (!patientId)
				throw new Error("Patient reference upsert returned no row");

			const created = await client.query<{ id: string }>(
				`insert into respiratory.test_order
				   (integration_source_id, patient_reference_id, ordered_by_user_id,
				    external_order_id, priority)
				 values ($1, $2, $3, $4, $5)
				 returning id`,
				[
					input.source.id,
					patientId,
					input.orderedByUserId,
					input.externalOrderId,
					input.priority,
				],
			);
			const orderId = created.rows[0]?.id;
			if (!orderId) throw new Error("Order insert returned no row");
			await client.query(
				`insert into respiratory.order_submission
				   (integration_source_id, ordered_by_user_id, idempotency_key, request_hash, test_order_id)
				 values ($1, $2, $3, $4, $5)`,
				[
					input.source.id,
					input.orderedByUserId,
					input.idempotencyKey,
					input.requestHash,
					orderId,
				],
			);
			await insertAudit(client, {
				actorUserId: input.orderedByUserId,
				action: "ORDER_CREATED",
				testOrderId: orderId,
				newState: "REQUESTED",
				details: { integrationSourceId: input.source.id },
			});
			const order = await queryOrder(client, orderId);
			if (!order) throw new Error("Created order could not be loaded");
			await client.query("commit");
			return { order, replayed: false };
		} catch (error) {
			await client.query("rollback");
			if (isPostgresError(error, "23505")) {
				throw new OrderWorkflowError(
					409,
					"ORDER_ALREADY_EXISTS",
					"Order conflicts with an existing identifier",
				);
			}
			throw error;
		} finally {
			client.release();
		}
	}

	findOrder(orderId: string): Promise<OrderRecord | null> {
		return queryOrder(this.pool, orderId);
	}

	async listOrders(input: OrderWorklistQuery): Promise<OrderWorklistSummary[]> {
		const result = await this.pool.query<OrderWorklistRow>(
			`select test_order.id,
			        test_order.test_number::text,
			        integration_source.source_code as integration_source_code,
			        patient_reference.external_patient_id,
			        test_order.external_order_id,
			        test_order.priority,
			        test_order.status,
			        test_order.latest_outcome,
			        case
			          when test_order.display_processing_run_id is not null then 'CURRENT'
			          when exists (
			            select 1
			            from respiratory.test_attempt attempt
			            join respiratory.result_processing_run run on run.attempt_id = attempt.id
			            where attempt.test_order_id = test_order.id
			              and run.run_status = 'FINALIZED'
			          ) then 'HISTORICAL_ONLY'
			          else 'NONE'
			        end as result_availability,
			        test_order.version::text,
			        test_order.ordered_at,
			        test_order.updated_at
			 from respiratory.test_order
			 join respiratory.integration_source
			   on integration_source.id = test_order.integration_source_id
			 join respiratory.patient_reference
			   on patient_reference.id = test_order.patient_reference_id
			 where test_order.integration_source_id = any($1::uuid[])
				   and ($2::uuid is null or test_order.ordered_by_user_id = $2)
				   and ($3::text is null or integration_source.source_code = $3)
				   and ($4::text is null or test_order.status = $4)
				   and ($5::timestamptz is null or test_order.ordered_at >= $5)
				   and ($6::timestamptz is null or test_order.ordered_at < $6)
				   and ($7::timestamptz is null or (test_order.ordered_at, test_order.id) < ($7, $8::uuid))
			 order by test_order.ordered_at desc, test_order.id desc
				 limit $9`,
			[
				input.integrationSourceIds,
				input.orderedByUserId,
				input.sourceCode,
				input.status,
				input.orderedFrom,
				input.orderedBefore,
				input.after?.orderedAt ?? null,
				input.after?.id ?? null,
				input.limit,
			],
		);
		return result.rows.map((row) => ({
			id: row.id,
			testId: formatTestId(row.test_number),
			integrationSourceCode: row.integration_source_code,
			externalPatientId: row.external_patient_id,
			externalOrderId: row.external_order_id,
			priority: row.priority,
			status: row.status,
			latestOutcome: row.latest_outcome,
			resultAvailability: row.result_availability,
			version: Number(row.version),
			orderedAt: row.ordered_at,
			updatedAt: row.updated_at,
		}));
	}

	async registerSample(input: {
		orderId: string;
		expectedSourceId: string;
		sampleCode: string;
		collectedAt: Date | null;
		actorUserId: string;
	}): Promise<SampleRecord> {
		const client = await this.pool.connect();
		try {
			await client.query("begin");
			const order = await this.lockOrder(
				client,
				input.orderId,
				input.expectedSourceId,
			);
			if (["CANCELLED", "CLOSED"].includes(order.status)) {
				throw new OrderWorkflowError(
					409,
					"ORDER_STATE_CONFLICT",
					"Order does not accept samples",
				);
			}
			await requireCurrentIdentityVerification(
				client,
				input.orderId,
				input.expectedSourceId,
				order.patientReferenceId,
			);
			const inserted = await client.query<SampleRow>(
				`insert into respiratory.test_sample
				   (test_order_id, integration_source_id, sample_code, collected_at)
				 values ($1, $2, $3, $4)
				 returning id, test_order_id, sample_code, sample_type, status, collected_at, created_at`,
				[
					input.orderId,
					input.expectedSourceId,
					input.sampleCode,
					input.collectedAt,
				],
			);
			const row = inserted.rows[0];
			if (!row) throw new Error("Sample insert returned no row");
			await insertAudit(client, {
				actorUserId: input.actorUserId,
				action: "SAMPLE_REGISTERED",
				testOrderId: input.orderId,
				details: { sampleId: row.id },
			});
			await client.query("commit");
			return mapSample(row);
		} catch (error) {
			await client.query("rollback");
			if (isPostgresError(error, "23505")) {
				throw new OrderWorkflowError(
					409,
					"SAMPLE_CODE_EXISTS",
					"Sample code already exists for this source",
				);
			}
			throw error;
		} finally {
			client.release();
		}
	}

	async verifySample(input: {
		orderId: string;
		sampleId: string;
		expectedSourceId: string;
		actorUserId: string;
	}): Promise<SampleRecord> {
		const client = await this.pool.connect();
		try {
			await client.query("begin");
			const order = await this.lockOrder(
				client,
				input.orderId,
				input.expectedSourceId,
			);
			if (["CANCELLED", "CLOSED"].includes(order.status)) {
				throw new OrderWorkflowError(
					409,
					"ORDER_STATE_CONFLICT",
					"Order does not accept samples",
				);
			}
			await requireCurrentIdentityVerification(
				client,
				input.orderId,
				input.expectedSourceId,
				order.patientReferenceId,
			);
			const sample = await client.query<SampleRow>(
				`select id, test_order_id, sample_code, sample_type, status, collected_at, created_at
				 from respiratory.test_sample
				 where id = $1 and test_order_id = $2
				 for update`,
				[input.sampleId, input.orderId],
			);
			const row = sample.rows[0];
			if (!row) {
				throw new OrderWorkflowError(
					404,
					"SAMPLE_NOT_FOUND",
					"Sample not found",
				);
			}
			if (row.status === "VERIFIED") {
				await client.query("commit");
				return mapSample(row);
			}
			if (row.status !== "REGISTERED") {
				throw new OrderWorkflowError(
					409,
					"SAMPLE_STATE_CONFLICT",
					"Sample cannot be verified from its current state",
				);
			}
			await client.query(
				"update respiratory.test_sample set status = 'VERIFIED' where id = $1",
				[input.sampleId],
			);
			await insertAudit(client, {
				actorUserId: input.actorUserId,
				action: "SAMPLE_VERIFIED",
				testOrderId: input.orderId,
				details: { sampleId: input.sampleId },
			});
			const verified = await querySample(client, input.orderId, input.sampleId);
			if (!verified) throw new Error("Verified sample could not be loaded");
			await client.query("commit");
			return verified;
		} catch (error) {
			await client.query("rollback");
			throw error;
		} finally {
			client.release();
		}
	}

	async verifyPatientIdentity(input: {
		orderId: string;
		expectedSourceId: string;
		expectedPatientExternalId: string;
		actorUserId: string;
		outcome: "VERIFIED" | "MISMATCH" | "UNAVAILABLE";
		validityMinutes: number;
	}): Promise<PatientIdentityVerificationRecord> {
		const client = await this.pool.connect();
		try {
			await client.query("begin");
			const order = await client.query<{
				status: OrderStatus;
				patient_reference_id: string;
				external_patient_id: string;
			}>(
				`select test_order.status, test_order.patient_reference_id,
				        patient_reference.external_patient_id
				 from respiratory.test_order
				 join respiratory.patient_reference
				   on patient_reference.id = test_order.patient_reference_id
				 where test_order.id = $1 and test_order.integration_source_id = $2
				 for update`,
				[input.orderId, input.expectedSourceId],
			);
			const orderRow = order.rows[0];
			if (!orderRow) {
				throw new OrderWorkflowError(404, "ORDER_NOT_FOUND", "Order not found");
			}
			if (
				["CANCELLED", "CLOSED"].includes(orderRow.status) ||
				orderRow.external_patient_id !== input.expectedPatientExternalId
			) {
				throw new OrderWorkflowError(
					409,
					"ORDER_STATE_CONFLICT",
					"Order does not accept identity verification",
				);
			}
			if (input.outcome === "MISMATCH") {
				const recent = await client.query<{ count: string }>(
					`select count(*)::text as count
					 from respiratory.patient_identity_verification
					 where test_order_id = $1 and outcome = 'MISMATCH'
					   and verified_at > now() - interval '15 minutes'`,
					[input.orderId],
				);
				if (Number(recent.rows[0]?.count ?? 0) >= 5) {
					throw new OrderWorkflowError(
						429,
						"IDENTITY_VERIFICATION_RATE_LIMITED",
						"Identity verification is temporarily unavailable",
					);
				}
			}
			const inserted = await client.query<PatientIdentityVerificationRow>(
				`insert into respiratory.patient_identity_verification
				   (test_order_id, patient_reference_id, integration_source_id,
				    verified_by_user_id, outcome, expires_at)
				 values ($1, $2, $3, $4, $5,
				         case when $5 = 'VERIFIED' then now() + ($6::integer * interval '1 minute') end)
				 returning id, test_order_id, verified_by_user_id, outcome, verified_at, expires_at`,
				[
					input.orderId,
					orderRow.patient_reference_id,
					input.expectedSourceId,
					input.actorUserId,
					input.outcome,
					input.validityMinutes,
				],
			);
			const row = inserted.rows[0];
			if (!row) throw new Error("Identity verification insert returned no row");
			await insertAudit(client, {
				actorUserId: input.actorUserId,
				action: `PATIENT_IDENTITY_${input.outcome}`,
				testOrderId: input.orderId,
				details: { verificationId: row.id },
			});
			await client.query("commit");
			return mapPatientIdentityVerification(row);
		} catch (error) {
			await client.query("rollback");
			throw error;
		} finally {
			client.release();
		}
	}

	async cancelOrder(input: {
		orderId: string;
		expectedSourceId: string;
		reason: string;
		actorUserId: string;
	}): Promise<OrderRecord> {
		return this.transitionOrder(input, "CANCELLED");
	}

	async closeOrder(input: {
		orderId: string;
		expectedSourceId: string;
		reason: string;
		actorUserId: string;
	}): Promise<OrderRecord> {
		return this.transitionOrder(input, "CLOSED");
	}

	async recordEvent(input: {
		actorUserId: string;
		action: string;
		testOrderId?: string;
		details?: Record<string, unknown>;
	}): Promise<void> {
		await insertAudit(this.pool, input);
	}

	private async lockOrder(
		client: PoolClient,
		orderId: string,
		expectedSourceId: string,
	): Promise<{ status: OrderStatus; patientReferenceId: string }> {
		const result = await client.query<{
			status: OrderStatus;
			patient_reference_id: string;
		}>(
			`select status, patient_reference_id from respiratory.test_order
			 where id = $1 and integration_source_id = $2
			 for update`,
			[orderId, expectedSourceId],
		);
		const row = result.rows[0];
		if (!row) {
			throw new OrderWorkflowError(404, "ORDER_NOT_FOUND", "Order not found");
		}
		return { status: row.status, patientReferenceId: row.patient_reference_id };
	}

	private async transitionOrder(
		input: {
			orderId: string;
			expectedSourceId: string;
			reason: string;
			actorUserId: string;
		},
		target: "CANCELLED" | "CLOSED",
	): Promise<OrderRecord> {
		const client = await this.pool.connect();
		try {
			await client.query("begin");
			const current = await this.lockOrder(
				client,
				input.orderId,
				input.expectedSourceId,
			);
			if (current.status === target) {
				const unchanged = await queryOrder(client, input.orderId);
				if (!unchanged) throw new Error("Order could not be loaded");
				await client.query("commit");
				return unchanged;
			}

			if (target === "CANCELLED") {
				if (!["REQUESTED", "IN_PROGRESS"].includes(current.status)) {
					throw new OrderWorkflowError(
						409,
						"ORDER_STATE_CONFLICT",
						"Order cannot be cancelled from its current state",
					);
				}
				await client.query(
					`update respiratory.test_attempt
					 set status = 'CANCELLED', completed_at = now()
					 where test_order_id = $1 and status in ('CREATED', 'RUNNING')`,
					[input.orderId],
				);
				await client.query(
					`update respiratory.test_order
					 set status = 'CANCELLED', cancelled_at = now(), cancelled_by_user_id = $2,
					     cancellation_reason = $3, version = version + 1
					 where id = $1`,
					[input.orderId, input.actorUserId, input.reason],
				);
			} else {
				if (
					!["COMPLETED", "PARTIAL", "FAILED", "CANCELLED"].includes(
						current.status,
					)
				) {
					throw new OrderWorkflowError(
						409,
						"ORDER_STATE_CONFLICT",
						"Order cannot be closed from its current state",
					);
				}
				await client.query(
					`update respiratory.test_order
					 set status = 'CLOSED', closed_at = now(), closed_by_user_id = $2,
					     close_reason = $3, version = version + 1
					 where id = $1`,
					[input.orderId, input.actorUserId, input.reason],
				);
			}

			await insertAudit(client, {
				actorUserId: input.actorUserId,
				action: target === "CANCELLED" ? "ORDER_CANCELLED" : "ORDER_CLOSED",
				testOrderId: input.orderId,
				previousState: current.status,
				newState: target,
				details: { reason: input.reason },
			});
			const updated = await queryOrder(client, input.orderId);
			if (!updated) throw new Error("Updated order could not be loaded");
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
