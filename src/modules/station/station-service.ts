import { hasHumanPermission } from "../auth/authorization.js";
import type { HumanPrincipal } from "../auth/principal.js";
import type { AttemptStatus } from "../attempts/attempt-service.js";
import {
	InvalidWorklistCursorError,
	OrderWorklistCursor,
	type WorklistCursorPosition,
} from "../orders/order-worklist-cursor.js";
import {
	ORDER_STATUSES,
	OrderWorkflowError,
	type OrderStatus,
	type SampleRecord,
} from "../orders/order-service.js";

export interface StationSampleSummary {
	total: number;
	registered: number;
	verified: number;
	rejected: number;
	consumed: number;
	discarded: number;
}

export interface StationActiveAttempt {
	id: string;
	sampleId: string;
	deviceId: string | null;
	attemptNumber: number;
	status: "CREATED" | "RUNNING";
	createdAt: Date;
	startedAt: Date | null;
	deadlineAt: Date | null;
}

export interface StationAttempt {
	id: string;
	orderId: string;
	sampleId: string;
	deviceId: string | null;
	attemptNumber: number;
	status: AttemptStatus;
	failureCode: string | null;
	failureReason: string | null;
	createdAt: Date;
	startedAt: Date | null;
	deadlineAt: Date | null;
	completedAt: Date | null;
}

export interface StationOrderSummary {
	id: string;
	testId?: string;
	registeredPatient?: boolean;
	integrationSourceCode: string;
	externalOrderId: string | null;
	priority: "ROUTINE" | "URGENT";
	status: OrderStatus;
	version: number;
	orderedAt: Date;
	updatedAt: Date;
	sampleStatus: StationSampleSummary;
	activeAttempt: StationActiveAttempt | null;
}

export interface StationOrderDetail extends StationOrderSummary {
	panelType: "RESPIRATORY_8";
	samples: SampleRecord[];
	attempts: StationAttempt[];
}

export interface StationAttemptDetail extends StationAttempt {
	integrationSourceCode: string;
	orderStatus: OrderStatus;
	externalOrderId: string | null;
	sample: SampleRecord;
}

export interface StationOrderQuery {
	integrationSourceIds: readonly string[];
	sourceCode: string | null;
	statuses: readonly OrderStatus[];
	orderedFrom: Date | null;
	orderedBefore: Date | null;
	after: WorklistCursorPosition | null;
	limit: number;
}

export interface StationRepository {
	listOrders(input: StationOrderQuery): Promise<StationOrderSummary[]>;
	findOrder(
		orderId: string,
		integrationSourceIds: readonly string[],
	): Promise<StationOrderDetail | null>;
	findAttempt(
		attemptId: string,
		integrationSourceIds: readonly string[],
	): Promise<StationAttemptDetail | null>;
}

const DEFAULT_STATUSES: readonly OrderStatus[] = ["REQUESTED", "IN_PROGRESS"];

export class StationService {
	private readonly cursor: OrderWorklistCursor;

	constructor(
		private readonly repository: StationRepository,
		cursorSecret: string,
	) {
		this.cursor = new OrderWorklistCursor(cursorSecret, "station-orders");
	}

	async list(
		principal: HumanPrincipal,
		input: {
			sourceCode?: string;
			status?: OrderStatus | "ALL";
			orderedFrom?: Date;
			orderedBefore?: Date;
			limit: number;
			cursor?: string;
		},
	): Promise<{ items: StationOrderSummary[]; nextCursor: string | null }> {
		this.authorizeRole(principal);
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
				after = this.cursor.decode(input.cursor, principal, filters);
			} catch (error) {
				if (error instanceof InvalidWorklistCursorError) {
					throw new OrderWorkflowError(400, "INVALID_CURSOR", error.message);
				}
				throw error;
			}
		}
		const rows = await this.repository.listOrders({
			integrationSourceIds: [...principal.integrationSourceIds],
			sourceCode: filters.sourceCode,
			statuses:
				input.status === "ALL"
					? ORDER_STATUSES
					: input.status
						? [input.status]
						: DEFAULT_STATUSES,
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
					? this.cursor.encode(principal, filters, {
							orderedAt: last.orderedAt,
							id: last.id,
						})
					: null,
		};
	}

	async getOrder(
		principal: HumanPrincipal,
		orderId: string,
	): Promise<StationOrderDetail> {
		this.authorizeRole(principal);
		const order = await this.repository.findOrder(orderId, [
			...principal.integrationSourceIds,
		]);
		if (!order) {
			throw new OrderWorkflowError(404, "ORDER_NOT_FOUND", "Order not found");
		}
		return order;
	}

	async getAttempt(
		principal: HumanPrincipal,
		attemptId: string,
	): Promise<StationAttemptDetail> {
		this.authorizeRole(principal);
		const attempt = await this.repository.findAttempt(attemptId, [
			...principal.integrationSourceIds,
		]);
		if (!attempt) {
			throw new OrderWorkflowError(
				404,
				"ATTEMPT_NOT_FOUND",
				"Attempt not found",
			);
		}
		return attempt;
	}

	private authorizeRole(principal: HumanPrincipal): void {
		if (!hasHumanPermission(principal, "READ_STATION_WORKLIST")) {
			throw new OrderWorkflowError(403, "FORBIDDEN", "Access denied");
		}
	}
}
