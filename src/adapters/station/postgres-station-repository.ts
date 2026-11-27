import type { Pool } from "pg";
import { formatTestId } from "../../modules/orders/order-service.js";
import type { AttemptStatus } from "../../modules/attempts/attempt-service.js";
import type {
	OrderStatus,
	SampleRecord,
	SampleStatus,
} from "../../modules/orders/order-service.js";
import type {
	StationActiveAttempt,
	StationAttemptDetail,
	StationAttempt,
	StationOrderDetail,
	StationOrderQuery,
	StationOrderSummary,
	StationRepository,
	StationSampleSummary,
} from "../../modules/station/station-service.js";

interface StationOrderRow {
	id: string;
	test_number: string;
	registered_patient: boolean;
	integration_source_code: string;
	external_order_id: string | null;
	panel_type: "RESPIRATORY_8";
	priority: "ROUTINE" | "URGENT";
	status: OrderStatus;
	version: string;
	ordered_at: Date;
	updated_at: Date;
	sample_total: string;
	sample_registered: string;
	sample_verified: string;
	sample_rejected: string;
	sample_consumed: string;
	sample_discarded: string;
	active_attempt_id: string | null;
	active_sample_id: string | null;
	active_device_id: string | null;
	active_attempt_number: number | null;
	active_attempt_status: "CREATED" | "RUNNING" | null;
	active_created_at: Date | null;
	active_started_at: Date | null;
	active_deadline_at: Date | null;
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

const orderProjection = `
  test_order.id,
  test_order.test_number::text,
  exists (select 1 from respiratory.patient_reference patient
          where patient.id = test_order.patient_reference_id and patient.registered_patient_id is not null) as registered_patient,
  integration_source.source_code as integration_source_code,
  test_order.external_order_id,
  test_order.panel_type,
  test_order.priority,
  test_order.status,
  test_order.version::text,
  test_order.ordered_at,
  test_order.updated_at,
  (select count(*) from respiratory.test_sample sample where sample.test_order_id = test_order.id)::text as sample_total,
  (select count(*) from respiratory.test_sample sample where sample.test_order_id = test_order.id and sample.status = 'REGISTERED')::text as sample_registered,
  (select count(*) from respiratory.test_sample sample where sample.test_order_id = test_order.id and sample.status = 'VERIFIED')::text as sample_verified,
  (select count(*) from respiratory.test_sample sample where sample.test_order_id = test_order.id and sample.status = 'REJECTED')::text as sample_rejected,
  (select count(*) from respiratory.test_sample sample where sample.test_order_id = test_order.id and sample.status = 'CONSUMED')::text as sample_consumed,
  (select count(*) from respiratory.test_sample sample where sample.test_order_id = test_order.id and sample.status = 'DISCARDED')::text as sample_discarded,
  active.id as active_attempt_id,
  active.sample_id as active_sample_id,
  active.device_id as active_device_id,
  active.attempt_number as active_attempt_number,
  active.status as active_attempt_status,
  active.created_at as active_created_at,
  active.started_at as active_started_at,
  active.deadline_at as active_deadline_at`;

const orderJoins = `
  join respiratory.integration_source
    on integration_source.id = test_order.integration_source_id
  left join lateral (
    select id, sample_id, device_id, attempt_number, status, created_at, started_at, deadline_at
    from respiratory.test_attempt
    where test_order_id = test_order.id and status in ('CREATED', 'RUNNING')
    order by attempt_number desc
    limit 1
  ) active on true`;

const attemptColumns = `id, test_order_id, sample_id, device_id,
  started_by_user_id, attempt_number, status, failure_code, failure_reason,
  created_at, started_at, deadline_at, completed_at`;

const qualifiedAttemptColumns = `test_attempt.id, test_attempt.test_order_id,
  test_attempt.sample_id, test_attempt.device_id, test_attempt.started_by_user_id,
  test_attempt.attempt_number, test_attempt.status, test_attempt.failure_code,
  test_attempt.failure_reason, test_attempt.created_at, test_attempt.started_at,
  test_attempt.deadline_at, test_attempt.completed_at`;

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

function mapAttempt(row: AttemptRow): StationAttempt {
	return {
		id: row.id,
		orderId: row.test_order_id,
		sampleId: row.sample_id,
		deviceId: row.device_id,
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

function mapOrder(row: StationOrderRow): StationOrderSummary {
	const sampleStatus: StationSampleSummary = {
		total: Number(row.sample_total),
		registered: Number(row.sample_registered),
		verified: Number(row.sample_verified),
		rejected: Number(row.sample_rejected),
		consumed: Number(row.sample_consumed),
		discarded: Number(row.sample_discarded),
	};
	let activeAttempt: StationActiveAttempt | null = null;
	if (
		row.active_attempt_id &&
		row.active_sample_id &&
		row.active_attempt_number !== null &&
		row.active_attempt_status &&
		row.active_created_at
	) {
		activeAttempt = {
			id: row.active_attempt_id,
			sampleId: row.active_sample_id,
			deviceId: row.active_device_id,
			attemptNumber: row.active_attempt_number,
			status: row.active_attempt_status,
			createdAt: row.active_created_at,
			startedAt: row.active_started_at,
			deadlineAt: row.active_deadline_at,
		};
	}
	return {
		id: row.id,
		integrationSourceCode: row.integration_source_code,
		testId: formatTestId(row.test_number),
		registeredPatient: row.registered_patient,
		externalOrderId: row.external_order_id,
		priority: row.priority,
		status: row.status,
		version: Number(row.version),
		orderedAt: row.ordered_at,
		updatedAt: row.updated_at,
		sampleStatus,
		activeAttempt,
	};
}

export class PostgresStationRepository implements StationRepository {
	constructor(private readonly pool: Pool) {}

	async listOrders(input: StationOrderQuery): Promise<StationOrderSummary[]> {
		const result = await this.pool.query<StationOrderRow>(
			`select ${orderProjection}
			 from respiratory.test_order
			 ${orderJoins}
			 where test_order.integration_source_id = any($1::uuid[])
			   and ($2::text is null or integration_source.source_code = $2)
			   and test_order.status = any($3::text[])
			   and ($4::timestamptz is null or test_order.ordered_at >= $4)
			   and ($5::timestamptz is null or test_order.ordered_at < $5)
			   and ($6::timestamptz is null or (test_order.ordered_at, test_order.id) < ($6, $7::uuid))
			 order by test_order.ordered_at desc, test_order.id desc
			 limit $8`,
			[
				input.integrationSourceIds,
				input.sourceCode,
				input.statuses,
				input.orderedFrom,
				input.orderedBefore,
				input.after?.orderedAt ?? null,
				input.after?.id ?? null,
				input.limit,
			],
		);
		return result.rows.map(mapOrder);
	}

	async findOrder(
		orderId: string,
		integrationSourceIds: readonly string[],
	): Promise<StationOrderDetail | null> {
		const result = await this.pool.query<StationOrderRow>(
			`select ${orderProjection}
			 from respiratory.test_order
			 ${orderJoins}
			 where test_order.id = $1
			   and test_order.integration_source_id = any($2::uuid[])`,
			[orderId, integrationSourceIds],
		);
		const row = result.rows[0];
		if (!row) return null;
		const [samples, attempts] = await Promise.all([
			this.pool.query<SampleRow>(
				`select id, test_order_id, sample_code, sample_type, status, collected_at, created_at
				 from respiratory.test_sample where test_order_id = $1 order by created_at, id`,
				[orderId],
			),
			this.pool.query<AttemptRow>(
				`select ${attemptColumns} from respiratory.test_attempt
				 where test_order_id = $1 order by attempt_number`,
				[orderId],
			),
		]);
		return {
			...mapOrder(row),
			panelType: row.panel_type,
			samples: samples.rows.map(mapSample),
			attempts: attempts.rows.map(mapAttempt),
		};
	}

	async findAttempt(
		attemptId: string,
		integrationSourceIds: readonly string[],
	): Promise<StationAttemptDetail | null> {
		const result = await this.pool.query<
			AttemptRow & {
				integration_source_code: string;
				order_status: OrderStatus;
				external_order_id: string | null;
				sample_code: string;
				sample_type: "NASAL_SWAB";
				sample_status: SampleStatus;
				sample_collected_at: Date | null;
				sample_created_at: Date;
			}
		>(
			`select ${qualifiedAttemptColumns},
			        integration_source.source_code as integration_source_code,
			        test_order.status as order_status,
			        test_order.external_order_id,
			        test_sample.sample_code,
			        test_sample.sample_type,
			        test_sample.status as sample_status,
			        test_sample.collected_at as sample_collected_at,
			        test_sample.created_at as sample_created_at
			 from respiratory.test_attempt
			 join respiratory.test_order on test_order.id = test_attempt.test_order_id
			 join respiratory.integration_source on integration_source.id = test_order.integration_source_id
			 join respiratory.test_sample
			   on test_sample.id = test_attempt.sample_id
			  and test_sample.test_order_id = test_attempt.test_order_id
			 where test_attempt.id = $1
			   and test_order.integration_source_id = any($2::uuid[])`,
			[attemptId, integrationSourceIds],
		);
		const row = result.rows[0];
		if (!row) return null;
		return {
			...mapAttempt(row),
			integrationSourceCode: row.integration_source_code,
			orderStatus: row.order_status,
			externalOrderId: row.external_order_id,
			sample: {
				id: row.sample_id,
				orderId: row.test_order_id,
				sampleCode: row.sample_code,
				sampleType: row.sample_type,
				status: row.sample_status,
				collectedAt: row.sample_collected_at,
				createdAt: row.sample_created_at,
			},
		};
	}
}
