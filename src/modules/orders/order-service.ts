import { createHash, createHmac } from "node:crypto";
import {
	canAccessOrder,
	canHuman,
	hasHumanPermission,
	hidesUnauthorizedOrder,
} from "../auth/authorization.js";
import type { HumanPrincipal } from "../auth/principal.js";
import type { HospitalPatientDirectories } from "../integrations/hospital-patient-directory.js";
import {
	InvalidWorklistCursorError,
	OrderWorklistCursor,
	type WorklistCursorPosition,
} from "./order-worklist-cursor.js";

export const ORDER_STATUSES = [
	"REQUESTED",
	"IN_PROGRESS",
	"COMPLETED",
	"PARTIAL",
	"FAILED",
	"CANCELLED",
	"CLOSED",
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export type SampleStatus =
	| "REGISTERED"
	| "VERIFIED"
	| "REJECTED"
	| "CONSUMED"
	| "DISCARDED";

export interface IntegrationSourceRecord {
	id: string;
	code: string;
	status: "ACTIVE" | "DISABLED";
}

export interface SampleRecord {
	id: string;
	orderId: string;
	sampleCode: string;
	sampleType: "NASAL_SWAB";
	status: SampleStatus;
	collectedAt: Date | null;
	createdAt: Date;
}

export interface PatientIdentityVerificationRecord {
	id: string;
	orderId: string;
	operatorUserId: string;
	outcome: "VERIFIED" | "MISMATCH" | "UNAVAILABLE";
	verifiedAt: Date;
	expiresAt: Date | null;
}

export interface OrderRecord {
	id: string;
	testId?: string;
	registeredPatient?: boolean;
	integrationSourceId: string;
	integrationSourceCode: string;
	orderedByUserId: string | null;
	externalPatientId: string;
	externalOrderId: string | null;
	panelType: "RESPIRATORY_8";
	priority: "ROUTINE" | "URGENT";
	status: OrderStatus;
	latestOutcome: "COMPLETE" | "PARTIAL" | "FAILED" | null;
	version: number;
	orderedAt: Date;
	samples: SampleRecord[];
}

export type ResultAvailability = "NONE" | "CURRENT" | "HISTORICAL_ONLY";

export interface OrderWorklistSummary {
	id: string;
	testId?: string;
	integrationSourceCode: string;
	externalPatientId: string;
	externalOrderId: string | null;
	priority: "ROUTINE" | "URGENT";
	status: OrderStatus;
	latestOutcome: "COMPLETE" | "PARTIAL" | "FAILED" | null;
	resultAvailability: ResultAvailability;
	version: number;
	orderedAt: Date;
	updatedAt: Date;
}

export interface OrderWorklistQuery {
	integrationSourceIds: readonly string[];
	orderedByUserId: string | null;
	sourceCode: string | null;
	status: OrderStatus | null;
	orderedFrom: Date | null;
	orderedBefore: Date | null;
	after: WorklistCursorPosition | null;
	limit: number;
}

export interface CreateOrderPersistenceInput {
	source: IntegrationSourceRecord;
	externalPatientId: string;
	externalOrderId: string | null;
	priority: "ROUTINE" | "URGENT";
	orderedByUserId: string;
	idempotencyKey: string;
	requestHash: string;
}

export interface OrderRepository {
	hasRegisteredPatient?(sourceId: string, patientId: string): Promise<boolean>;
	matchPatient?(
		sourceId: string,
		lookupKey: string,
	): Promise<{ patientId: string; checkKey: string } | null>;
	registerPatient?(
		sourceId: string,
		lookupKey: string,
		checkKey: string,
	): Promise<{ patientId: string; checkKey: string }>;
	patientHistory?(
		sourceId: string,
		patientId: string,
		ownerId: string | null,
	): Promise<PatientHistoryEntry[]>;
	findSourceByCode(sourceCode: string): Promise<IntegrationSourceRecord | null>;
	findSubmission(
		integrationSourceId: string,
		orderedByUserId: string,
		idempotencyKey: string,
	): Promise<{ requestHash: string; order: OrderRecord } | null>;
	createOrder(
		input: CreateOrderPersistenceInput,
	): Promise<{ order: OrderRecord; replayed: boolean }>;
	findOrder(orderId: string): Promise<OrderRecord | null>;
	listOrders(input: OrderWorklistQuery): Promise<OrderWorklistSummary[]>;
	registerSample(input: {
		orderId: string;
		expectedSourceId: string;
		sampleCode: string;
		collectedAt: Date | null;
		actorUserId: string;
	}): Promise<SampleRecord>;
	verifySample(input: {
		orderId: string;
		sampleId: string;
		expectedSourceId: string;
		actorUserId: string;
	}): Promise<SampleRecord>;
	verifyPatientIdentity(input: {
		orderId: string;
		expectedSourceId: string;
		expectedPatientExternalId: string;
		actorUserId: string;
		outcome: "VERIFIED" | "MISMATCH" | "UNAVAILABLE";
		validityMinutes: number;
	}): Promise<PatientIdentityVerificationRecord>;
	cancelOrder(input: {
		orderId: string;
		expectedSourceId: string;
		reason: string;
		actorUserId: string;
	}): Promise<OrderRecord>;
	closeOrder(input: {
		orderId: string;
		expectedSourceId: string;
		reason: string;
		actorUserId: string;
	}): Promise<OrderRecord>;
	recordEvent(input: {
		actorUserId: string;
		action: string;
		testOrderId?: string;
		details?: Record<string, unknown>;
	}): Promise<void>;
}

export class OrderWorkflowError extends Error {
	override readonly name = "OrderWorkflowError";

	constructor(
		readonly statusCode: 400 | 403 | 404 | 409 | 422 | 429 | 503,
		readonly code: string,
		message: string,
	) {
		super(message);
	}
}

export interface CreateOrderInput {
	principal: HumanPrincipal;
	sourceCode: string;
	externalPatientId: string;
	dateOfBirth?: string;
	tcNumber?: string;
	externalOrderId?: string;
	priority: "ROUTINE" | "URGENT";
	idempotencyKey: string;
}

export interface PatientHistoryEntry {
	id: string | null;
	testId: string;
	orderedAt: Date;
	status: OrderStatus;
	latestOutcome: OrderRecord["latestOutcome"];
}

export const formatTestId = (number: string) => `T-${number.padStart(4, "0")}`;

function requestHash(
	input: Omit<CreateOrderInput, "principal" | "idempotencyKey">,
) {
	return createHash("sha256")
		.update(
			JSON.stringify({
				externalOrderId: input.externalOrderId ?? null,
				externalPatientId: input.externalPatientId,
				panelType: "RESPIRATORY_8",
				priority: input.priority,
				sourceCode: input.sourceCode,
			}),
		)
		.digest("hex");
}

export class OrderService {
	private readonly worklistCursor: OrderWorklistCursor;

	constructor(
		private readonly orders: OrderRepository,
		private readonly hospitals: HospitalPatientDirectories,
		private readonly cursorSecret: string,
	) {
		this.worklistCursor = new OrderWorklistCursor(cursorSecret);
	}

	private registryKeys(tcNumber: string, dateOfBirth: string) {
		const digest = (value: string) =>
			createHmac("sha256", this.cursorSecret).update(value).digest("hex");
		const identity = `aptasense:registry:v1:${tcNumber}`;
		return {
			lookupKey: digest(`${identity}:lookup`),
			checkKey: digest(`${identity}:birth:${dateOfBirth}`),
		};
	}

	async resolvePatient(input: {
		principal: HumanPrincipal;
		sourceCode: string;
		tcNumber: string;
		dateOfBirth: string;
	}) {
		const source = await this.sourceFor(
			input.principal,
			input.sourceCode,
			"CREATE_ORDER",
		);
		const { lookupKey, checkKey } = this.registryKeys(
			input.tcNumber,
			input.dateOfBirth,
		);
		if (
			!this.orders.registerPatient ||
			!this.orders.matchPatient ||
			!this.orders.patientHistory
		)
			throw new OrderWorkflowError(
				503,
				"REGISTRY_UNAVAILABLE",
				"Patient registration is unavailable",
			);
		const existing = await this.orders.matchPatient(source.id, lookupKey);
		const patient =
			existing ??
			(await this.orders.registerPatient(source.id, lookupKey, checkKey));
		if (patient.checkKey !== checkKey) throw this.patientMismatch();
		const history = await this.orders.patientHistory(
			source.id,
			patient.patientId,
			input.principal.roles.has("ADMIN") ? null : input.principal.userId,
		);
		return { patientId: patient.patientId, history };
	}

	private patientMismatch() {
		return new OrderWorkflowError(
			422,
			"PATIENT_IDENTITY_MISMATCH",
			"The supplied identity details do not match the patient record",
		);
	}

	private async matchesRegisteredPatient(
		sourceId: string,
		tcNumber: string,
		birthDate: string,
		patientId: string,
	): Promise<boolean> {
		const { lookupKey, checkKey } = this.registryKeys(tcNumber, birthDate);
		const patient = await this.orders.matchPatient?.(sourceId, lookupKey);
		return patient?.patientId === patientId && patient.checkKey === checkKey;
	}

	private async sourceFor(
		principal: HumanPrincipal,
		sourceCode: string,
		permission:
			| "CREATE_ORDER"
			| "READ_ORDER_RESULT"
			| "MANAGE_SAMPLE"
			| "VERIFY_PATIENT_IDENTITY"
			| "CANCEL_ORDER"
			| "CLOSE_ORDER",
	): Promise<IntegrationSourceRecord> {
		const source = await this.orders.findSourceByCode(sourceCode);
		if (source?.status !== "ACTIVE") {
			await this.orders.recordEvent({
				actorUserId: principal.userId,
				action: "ORDER_SOURCE_UNAVAILABLE",
				details: { sourceCode },
			});
			throw new OrderWorkflowError(
				422,
				"SOURCE_UNAVAILABLE",
				"Integration source is unavailable",
			);
		}
		if (!canHuman(principal, permission, source.id)) {
			await this.orders.recordEvent({
				actorUserId: principal.userId,
				action: "AUTHORIZATION_DENIED",
				details: { permission, sourceCode },
			});
			throw new OrderWorkflowError(403, "FORBIDDEN", "Access denied");
		}
		return source;
	}

	async create(input: CreateOrderInput): Promise<{
		order: OrderRecord;
		replayed: boolean;
	}> {
		const source = await this.sourceFor(
			input.principal,
			input.sourceCode,
			"CREATE_ORDER",
		);
		const hash = requestHash(input);
		if (input.tcNumber !== undefined) {
			if (
				!input.dateOfBirth ||
				!(await this.matchesRegisteredPatient(
					source.id,
					input.tcNumber,
					input.dateOfBirth,
					input.externalPatientId,
				))
			)
				throw this.patientMismatch();
			return this.persistOrder(input, source, hash);
		}
		if (
			/^P-\d{4,}$/.test(input.externalPatientId) &&
			(await this.orders.hasRegisteredPatient?.(
				source.id,
				input.externalPatientId,
			))
		)
			throw this.patientMismatch();
		const previous = await this.orders.findSubmission(
			source.id,
			input.principal.userId,
			input.idempotencyKey,
		);
		if (previous) {
			if (previous.requestHash !== hash) {
				throw new OrderWorkflowError(
					409,
					"IDEMPOTENCY_CONFLICT",
					"Idempotency key was already used for another request",
				);
			}
			if (input.dateOfBirth === undefined)
				return { order: previous.order, replayed: true };
		}
		const hospital = this.hospitals.forSource(source.code);
		if (!hospital) {
			await this.orders.recordEvent({
				actorUserId: input.principal.userId,
				action: "ORDER_SOURCE_MISMATCH",
				details: { sourceCode: source.code },
			});
			throw new OrderWorkflowError(
				422,
				"SOURCE_MISMATCH",
				"No hospital adapter matches the integration source",
			);
		}

		const verification = await hospital.verifyPatient(input.externalPatientId);
		if (verification.status === "not_found") {
			await this.orders.recordEvent({
				actorUserId: input.principal.userId,
				action: "ORDER_PATIENT_NOT_FOUND",
				details: { sourceCode: source.code },
			});
			throw new OrderWorkflowError(
				422,
				"PATIENT_NOT_FOUND",
				"Patient reference was not found",
			);
		}
		if (verification.status === "unavailable") {
			await this.orders.recordEvent({
				actorUserId: input.principal.userId,
				action: "ORDER_HOSPITAL_UNAVAILABLE",
				details: { reason: verification.reason, sourceCode: source.code },
			});
			throw new OrderWorkflowError(
				503,
				"INTEGRATION_UNAVAILABLE",
				"Hospital patient verification is unavailable",
			);
		}
		if (verification.patient.externalPatientId !== input.externalPatientId) {
			await this.orders.recordEvent({
				actorUserId: input.principal.userId,
				action: "ORDER_SOURCE_MISMATCH",
				details: { sourceCode: source.code },
			});
			throw new OrderWorkflowError(
				422,
				"SOURCE_MISMATCH",
				"Hospital response does not match the patient reference",
			);
		}
		if (
			input.dateOfBirth !== undefined &&
			verification.patient.dateOfBirth !== input.dateOfBirth
		) {
			throw new OrderWorkflowError(
				422,
				"PATIENT_IDENTITY_MISMATCH",
				"The patient details do not match the hospital record",
			);
		}
		if (previous) return { order: previous.order, replayed: true };

		return this.persistOrder(input, source, hash);
	}

	private persistOrder(
		input: CreateOrderInput,
		source: IntegrationSourceRecord,
		hash: string,
	) {
		return this.orders.createOrder({
			source,
			externalPatientId: input.externalPatientId,
			externalOrderId: input.externalOrderId ?? null,
			priority: input.priority,
			orderedByUserId: input.principal.userId,
			idempotencyKey: input.idempotencyKey,
			requestHash: hash,
		});
	}

	async get(principal: HumanPrincipal, orderId: string): Promise<OrderRecord> {
		const order = await this.orders.findOrder(orderId);
		if (!order) {
			await this.orders.recordEvent({
				actorUserId: principal.userId,
				action: "ORDER_LOOKUP_NOT_FOUND",
				details: { orderId },
			});
			throw new OrderWorkflowError(404, "ORDER_NOT_FOUND", "Order not found");
		}
		if (!canAccessOrder(principal, "READ_ORDER_RESULT", order)) {
			await this.orders.recordEvent({
				actorUserId: principal.userId,
				action: "AUTHORIZATION_DENIED",
				testOrderId: order.id,
				details: { permission: "READ_ORDER_RESULT" },
			});
			throw new OrderWorkflowError(404, "ORDER_NOT_FOUND", "Order not found");
		}
		return order;
	}

	async list(
		principal: HumanPrincipal,
		input: {
			sourceCode?: string;
			status?: OrderStatus;
			orderedFrom?: Date;
			orderedBefore?: Date;
			limit: number;
			cursor?: string;
		},
	): Promise<{ items: OrderWorklistSummary[]; nextCursor: string | null }> {
		if (!hasHumanPermission(principal, "READ_ORDER_WORKLIST")) {
			throw new OrderWorkflowError(403, "FORBIDDEN", "Access denied");
		}
		if (
			input.orderedFrom &&
			input.orderedBefore &&
			input.orderedFrom >= input.orderedBefore
		) {
			throw new OrderWorkflowError(
				400,
				"INVALID_DATE_RANGE",
				"orderedFrom must be earlier than orderedBefore",
			);
		}
		const filters = {
			sourceCode: input.sourceCode ?? null,
			status: input.status ?? null,
			orderedFrom: input.orderedFrom?.toISOString() ?? null,
			orderedBefore: input.orderedBefore?.toISOString() ?? null,
		};
		let after: WorklistCursorPosition | null = null;
		if (input.cursor) {
			try {
				after = this.worklistCursor.decode(input.cursor, principal, filters);
			} catch (error) {
				if (error instanceof InvalidWorklistCursorError) {
					throw new OrderWorkflowError(400, "INVALID_CURSOR", error.message);
				}
				throw error;
			}
		}
		const rows = await this.orders.listOrders({
			integrationSourceIds: [...principal.integrationSourceIds],
			orderedByUserId: principal.roles.has("ADMIN") ? null : principal.userId,
			sourceCode: filters.sourceCode,
			status: filters.status,
			orderedFrom: input.orderedFrom ?? null,
			orderedBefore: input.orderedBefore ?? null,
			after,
			limit: input.limit + 1,
		});
		const items = rows.slice(0, input.limit);
		const last = items.at(-1);
		return {
			items,
			nextCursor:
				rows.length > input.limit && last
					? this.worklistCursor.encode(principal, filters, {
							orderedAt: last.orderedAt,
							id: last.id,
						})
					: null,
		};
	}

	async registerSample(input: {
		principal: HumanPrincipal;
		orderId: string;
		sampleCode: string;
		collectedAt?: Date;
	}): Promise<SampleRecord> {
		const order = await this.orderForPermission(
			input.principal,
			input.orderId,
			"MANAGE_SAMPLE",
		);
		return this.orders.registerSample({
			orderId: order.id,
			expectedSourceId: order.integrationSourceId,
			sampleCode: input.sampleCode,
			collectedAt: input.collectedAt ?? null,
			actorUserId: input.principal.userId,
		});
	}

	async verifySample(
		principal: HumanPrincipal,
		orderId: string,
		sampleId: string,
	): Promise<SampleRecord> {
		const order = await this.orderForPermission(
			principal,
			orderId,
			"MANAGE_SAMPLE",
		);
		return this.orders.verifySample({
			orderId,
			sampleId,
			expectedSourceId: order.integrationSourceId,
			actorUserId: principal.userId,
		});
	}

	async verifyPatientIdentity(input: {
		principal: HumanPrincipal;
		orderId: string;
		patientIdentifier: string;
		tcNumber?: string;
		dateOfBirth: string;
		validityMinutes: number;
	}): Promise<PatientIdentityVerificationRecord> {
		const order = await this.orderForIdentityVerification(
			input.principal,
			input.orderId,
		);
		if (order.registeredPatient) {
			const matched =
				input.tcNumber &&
				input.patientIdentifier === order.externalPatientId &&
				(await this.matchesRegisteredPatient(
					order.integrationSourceId,
					input.tcNumber,
					input.dateOfBirth,
					order.externalPatientId,
				));
			return this.orders.verifyPatientIdentity({
				orderId: order.id,
				expectedSourceId: order.integrationSourceId,
				expectedPatientExternalId: order.externalPatientId,
				actorUserId: input.principal.userId,
				outcome: matched ? "VERIFIED" : "MISMATCH",
				validityMinutes: input.validityMinutes,
			});
		}
		const hospital = this.hospitals.forSource(order.integrationSourceCode);
		if (!hospital) {
			throw new OrderWorkflowError(
				422,
				"SOURCE_MISMATCH",
				"Hospital identity verification is unavailable",
			);
		}
		if (!hospital.verifyPatientIdentity) {
			throw new OrderWorkflowError(
				503,
				"INTEGRATION_UNAVAILABLE",
				"Hospital identity verification is unavailable",
			);
		}
		const result = await hospital.verifyPatientIdentity(
			order.externalPatientId,
			input.patientIdentifier,
			input.dateOfBirth,
		);
		return this.orders.verifyPatientIdentity({
			orderId: order.id,
			expectedSourceId: order.integrationSourceId,
			expectedPatientExternalId: order.externalPatientId,
			actorUserId: input.principal.userId,
			outcome:
				result.status === "verified"
					? "VERIFIED"
					: result.status === "mismatch"
						? "MISMATCH"
						: "UNAVAILABLE",
			validityMinutes: input.validityMinutes,
		});
	}

	async cancel(
		principal: HumanPrincipal,
		orderId: string,
		reason: string,
	): Promise<OrderRecord> {
		const order = await this.orderForPermission(
			principal,
			orderId,
			"CANCEL_ORDER",
		);
		return this.orders.cancelOrder({
			orderId,
			expectedSourceId: order.integrationSourceId,
			reason,
			actorUserId: principal.userId,
		});
	}

	async close(
		principal: HumanPrincipal,
		orderId: string,
		reason: string,
	): Promise<OrderRecord> {
		const order = await this.orderForPermission(
			principal,
			orderId,
			"CLOSE_ORDER",
		);
		return this.orders.closeOrder({
			orderId,
			expectedSourceId: order.integrationSourceId,
			reason,
			actorUserId: principal.userId,
		});
	}

	private async orderForPermission(
		principal: HumanPrincipal,
		orderId: string,
		permission: "MANAGE_SAMPLE" | "CANCEL_ORDER" | "CLOSE_ORDER",
	): Promise<OrderRecord> {
		const order = await this.orders.findOrder(orderId);
		if (!order) {
			throw new OrderWorkflowError(404, "ORDER_NOT_FOUND", "Order not found");
		}
		if (!canAccessOrder(principal, permission, order)) {
			await this.orders.recordEvent({
				actorUserId: principal.userId,
				action: "AUTHORIZATION_DENIED",
				testOrderId: order.id,
				details: { permission },
			});
			throw new OrderWorkflowError(
				hidesUnauthorizedOrder(principal, order) ? 404 : 403,
				hidesUnauthorizedOrder(principal, order)
					? "ORDER_NOT_FOUND"
					: "FORBIDDEN",
				hidesUnauthorizedOrder(principal, order)
					? "Order not found"
					: "Access denied",
			);
		}
		return order;
	}

	private async orderForIdentityVerification(
		principal: HumanPrincipal,
		orderId: string,
	): Promise<OrderRecord> {
		const order = await this.orders.findOrder(orderId);
		if (
			!order ||
			!canHuman(principal, "VERIFY_PATIENT_IDENTITY", order.integrationSourceId)
		) {
			if (order) {
				await this.orders.recordEvent({
					actorUserId: principal.userId,
					action: "AUTHORIZATION_DENIED",
					testOrderId: order.id,
					details: { permission: "VERIFY_PATIENT_IDENTITY" },
				});
			}
			throw new OrderWorkflowError(404, "ORDER_NOT_FOUND", "Order not found");
		}
		return order;
	}
}
