import { randomUUID } from "node:crypto";
import type { HumanPrincipal } from "../../src/modules/auth/principal.js";
import type {
	CreateOrderPersistenceInput,
	IntegrationSourceRecord,
	OrderRecord,
	OrderRepository,
	OrderWorklistQuery,
	OrderWorklistSummary,
	PatientIdentityVerificationRecord,
	ResultAvailability,
	SampleRecord,
} from "../../src/modules/orders/order-service.js";
import { OrderWorkflowError } from "../../src/modules/orders/order-service.js";

export const SOURCE_ID = "11111111-1111-4111-8111-111111111111";
export const SOURCE_CODE = "MOCK_HOSPITAL_DEMO";

export function human(
	role: "DOCTOR" | "TEST_OPERATOR" | "ADMIN",
	sourceIds: string[] = [SOURCE_ID],
): HumanPrincipal {
	return {
		type: "human",
		userId: `${role.toLowerCase()}-user`,
		externalSubject: `${role.toLowerCase()}-subject`,
		roles: new Set([role]),
		integrationSourceIds: new Set(sourceIds),
	};
}

export class MemoryOrderRepository implements OrderRepository {
	readonly source: IntegrationSourceRecord = {
		id: SOURCE_ID,
		code: SOURCE_CODE,
		status: "ACTIVE",
	};
	readonly orders = new Map<string, OrderRecord>();
	readonly submissions = new Map<
		string,
		{ requestHash: string; orderId: string }
	>();
	readonly events: Array<{
		action: string;
		orderId?: string;
		details?: Record<string, unknown>;
	}> = [];
	readonly resultAvailability = new Map<string, ResultAvailability>();
	readonly identityVerifications: PatientIdentityVerificationRecord[] = [];

	async findSourceByCode(
		sourceCode: string,
	): Promise<IntegrationSourceRecord | null> {
		return sourceCode === this.source.code ? this.source : null;
	}

	async findSubmission(
		integrationSourceId: string,
		orderedByUserId: string,
		idempotencyKey: string,
	): Promise<{ requestHash: string; order: OrderRecord } | null> {
		const previous = this.submissions.get(
			`${integrationSourceId}:${orderedByUserId}:${idempotencyKey}`,
		);
		if (!previous) return null;
		const order = this.orders.get(previous.orderId);
		if (!order) throw new Error("Missing in-memory order");
		return { requestHash: previous.requestHash, order };
	}

	async createOrder(
		input: CreateOrderPersistenceInput,
	): Promise<{ order: OrderRecord; replayed: boolean }> {
		await Promise.resolve();
		const key = `${input.source.id}:${input.orderedByUserId}:${input.idempotencyKey}`;
		const existing = this.submissions.get(key);
		if (existing) {
			if (existing.requestHash !== input.requestHash) {
				throw new OrderWorkflowError(
					409,
					"IDEMPOTENCY_CONFLICT",
					"Idempotency key was already used for another request",
				);
			}
			const order = this.orders.get(existing.orderId);
			if (!order) throw new Error("Missing in-memory order");
			return { order, replayed: true };
		}

		const order: OrderRecord = {
			id: randomUUID(),
			integrationSourceId: input.source.id,
			integrationSourceCode: input.source.code,
			orderedByUserId: input.orderedByUserId,
			externalPatientId: input.externalPatientId,
			externalOrderId: input.externalOrderId,
			panelType: "RESPIRATORY_8",
			priority: input.priority,
			status: "REQUESTED",
			latestOutcome: null,
			version: 1,
			orderedAt: new Date("2026-10-17T12:00:00Z"),
			samples: [],
		};
		this.orders.set(order.id, order);
		this.submissions.set(key, {
			requestHash: input.requestHash,
			orderId: order.id,
		});
		this.events.push({ action: "ORDER_CREATED", orderId: order.id });
		return { order, replayed: false };
	}

	async findOrder(orderId: string): Promise<OrderRecord | null> {
		return this.orders.get(orderId) ?? null;
	}

	async listOrders(input: OrderWorklistQuery): Promise<OrderWorklistSummary[]> {
		return [...this.orders.values()]
			.filter(
				(order) =>
					input.integrationSourceIds.includes(order.integrationSourceId) &&
					(input.orderedByUserId === null ||
						order.orderedByUserId === input.orderedByUserId) &&
					(input.sourceCode === null ||
						order.integrationSourceCode === input.sourceCode) &&
					(input.status === null || order.status === input.status) &&
					(input.orderedFrom === null ||
						order.orderedAt >= input.orderedFrom) &&
					(input.orderedBefore === null ||
						order.orderedAt < input.orderedBefore) &&
					(input.after === null ||
						order.orderedAt < input.after.orderedAt ||
						(order.orderedAt.getTime() === input.after.orderedAt.getTime() &&
							order.id < input.after.id)),
			)
			.sort(
				(left, right) =>
					right.orderedAt.getTime() - left.orderedAt.getTime() ||
					(right.id > left.id ? 1 : right.id < left.id ? -1 : 0),
			)
			.slice(0, input.limit)
			.map((order) => ({
				id: order.id,
				integrationSourceCode: order.integrationSourceCode,
				externalPatientId: order.externalPatientId,
				externalOrderId: order.externalOrderId,
				priority: order.priority,
				status: order.status,
				latestOutcome: order.latestOutcome,
				resultAvailability: this.resultAvailability.get(order.id) ?? "NONE",
				version: order.version,
				orderedAt: order.orderedAt,
				updatedAt: order.orderedAt,
			}));
	}

	async registerSample(input: {
		orderId: string;
		expectedSourceId: string;
		sampleCode: string;
		collectedAt: Date | null;
		actorUserId: string;
	}): Promise<SampleRecord> {
		await Promise.resolve();
		const order = this.order(input.orderId, input.expectedSourceId);
		if (["CANCELLED", "CLOSED"].includes(order.status)) {
			throw new OrderWorkflowError(
				409,
				"ORDER_STATE_CONFLICT",
				"Order does not accept samples",
			);
		}
		for (const candidate of this.orders.values()) {
			if (
				candidate.integrationSourceId === input.expectedSourceId &&
				candidate.samples.some(
					(sample) => sample.sampleCode === input.sampleCode,
				)
			) {
				throw new OrderWorkflowError(
					409,
					"SAMPLE_CODE_EXISTS",
					"Sample code already exists for this source",
				);
			}
		}
		const sample: SampleRecord = {
			id: randomUUID(),
			orderId: order.id,
			sampleCode: input.sampleCode,
			sampleType: "NASAL_SWAB",
			status: "REGISTERED",
			collectedAt: input.collectedAt,
			createdAt: new Date("2026-10-17T12:01:00Z"),
		};
		order.samples.push(sample);
		this.events.push({ action: "SAMPLE_REGISTERED", orderId: order.id });
		return sample;
	}

	async verifySample(input: {
		orderId: string;
		sampleId: string;
		expectedSourceId: string;
		actorUserId: string;
	}): Promise<SampleRecord> {
		const order = this.order(input.orderId, input.expectedSourceId);
		const sample = order.samples.find(
			(candidate) => candidate.id === input.sampleId,
		);
		if (!sample)
			throw new OrderWorkflowError(404, "SAMPLE_NOT_FOUND", "Sample not found");
		if (sample.status === "VERIFIED") return sample;
		if (sample.status !== "REGISTERED") {
			throw new OrderWorkflowError(
				409,
				"SAMPLE_STATE_CONFLICT",
				"Sample cannot be verified",
			);
		}
		sample.status = "VERIFIED";
		this.events.push({ action: "SAMPLE_VERIFIED", orderId: order.id });
		return sample;
	}

	async verifyPatientIdentity(input: {
		orderId: string;
		expectedSourceId: string;
		expectedPatientExternalId: string;
		actorUserId: string;
		outcome: "VERIFIED" | "MISMATCH" | "UNAVAILABLE";
		validityMinutes: number;
	}): Promise<PatientIdentityVerificationRecord> {
		const order = this.order(input.orderId, input.expectedSourceId);
		if (
			["CANCELLED", "CLOSED"].includes(order.status) ||
			order.externalPatientId !== input.expectedPatientExternalId
		) {
			throw new OrderWorkflowError(
				409,
				"ORDER_STATE_CONFLICT",
				"Order does not accept identity verification",
			);
		}
		if (input.outcome === "MISMATCH") {
			const cutoff = Date.now() - 15 * 60_000;
			if (
				this.identityVerifications.filter(
					(item) =>
						item.orderId === order.id &&
						item.outcome === "MISMATCH" &&
						item.verifiedAt.getTime() > cutoff,
				).length >= 5
			) {
				throw new OrderWorkflowError(
					429,
					"IDENTITY_VERIFICATION_RATE_LIMITED",
					"Identity verification is temporarily unavailable",
				);
			}
		}
		const verifiedAt = new Date();
		const record: PatientIdentityVerificationRecord = {
			id: randomUUID(),
			orderId: order.id,
			operatorUserId: input.actorUserId,
			outcome: input.outcome,
			verifiedAt,
			expiresAt:
				input.outcome === "VERIFIED"
					? new Date(verifiedAt.getTime() + input.validityMinutes * 60_000)
					: null,
		};
		this.identityVerifications.push(record);
		this.events.push({
			action: `PATIENT_IDENTITY_${input.outcome}`,
			orderId: order.id,
			details: { verificationId: record.id },
		});
		return record;
	}

	async cancelOrder(input: {
		orderId: string;
		expectedSourceId: string;
		reason: string;
		actorUserId: string;
	}): Promise<OrderRecord> {
		const order = this.order(input.orderId, input.expectedSourceId);
		if (order.status === "CANCELLED") return order;
		if (!["REQUESTED", "IN_PROGRESS"].includes(order.status)) {
			throw new OrderWorkflowError(
				409,
				"ORDER_STATE_CONFLICT",
				"Order cannot be cancelled",
			);
		}
		order.status = "CANCELLED";
		order.version += 1;
		this.events.push({ action: "ORDER_CANCELLED", orderId: order.id });
		return order;
	}

	async closeOrder(input: {
		orderId: string;
		expectedSourceId: string;
		reason: string;
		actorUserId: string;
	}): Promise<OrderRecord> {
		const order = this.order(input.orderId, input.expectedSourceId);
		if (order.status === "CLOSED") return order;
		if (
			!["COMPLETED", "PARTIAL", "FAILED", "CANCELLED"].includes(order.status)
		) {
			throw new OrderWorkflowError(
				409,
				"ORDER_STATE_CONFLICT",
				"Order cannot be closed",
			);
		}
		order.status = "CLOSED";
		order.version += 1;
		this.events.push({ action: "ORDER_CLOSED", orderId: order.id });
		return order;
	}

	async recordEvent(input: {
		actorUserId: string;
		action: string;
		testOrderId?: string;
		details?: Record<string, unknown>;
	}): Promise<void> {
		this.events.push({
			action: input.action,
			...(input.testOrderId ? { orderId: input.testOrderId } : {}),
			...(input.details ? { details: input.details } : {}),
		});
	}

	private order(orderId: string, sourceId: string): OrderRecord {
		const order = this.orders.get(orderId);
		if (!order || order.integrationSourceId !== sourceId) {
			throw new OrderWorkflowError(404, "ORDER_NOT_FOUND", "Order not found");
		}
		return order;
	}
}
