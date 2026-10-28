import {
	canAccessOrder,
	canHuman,
	hidesUnauthorizedOrder,
} from "../auth/authorization.js";
import type { DeviceCredentialService } from "../auth/device-credentials.js";
import type { HumanPrincipal } from "../auth/principal.js";
import { OrderWorkflowError } from "../orders/order-service.js";

export type AttemptStatus =
	| "CREATED"
	| "RUNNING"
	| "COMPLETED"
	| "PARTIAL"
	| "FAILED"
	| "TIMED_OUT"
	| "CANCELLED";

export type DeviceStatus = "ACTIVE" | "DISABLED" | "RETIRED";
export type DeviceType = "WOKWI_SIMULATOR" | "PHYSICAL_READER";

export interface DeviceRecord {
	id: string;
	deviceCode: string;
	deviceType: DeviceType;
	status: DeviceStatus;
	createdAt: Date;
	updatedAt: Date;
}

export interface AttemptRecord {
	id: string;
	orderId: string;
	sampleId: string;
	deviceId: string | null;
	startedByUserId: string | null;
	attemptNumber: number;
	status: AttemptStatus;
	failureCode: string | null;
	failureReason: string | null;
	createdAt: Date;
	startedAt: Date | null;
	deadlineAt: Date | null;
	completedAt: Date | null;
}

export interface AttemptRepository {
	findOrderAccess(orderId: string): Promise<{
		orderId: string;
		integrationSourceId: string;
		orderedByUserId: string | null;
	} | null>;
	createAttempt(input: {
		orderId: string;
		sampleId: string;
		actorUserId: string;
		retryReason: string | null;
	}): Promise<AttemptRecord>;
	findAttempt(attemptId: string): Promise<
		| (AttemptRecord & {
				integrationSourceId: string;
				orderedByUserId: string | null;
		  })
		| null
	>;
	listAttempts(orderId: string): Promise<AttemptRecord[]>;
	startAttempt(input: {
		attemptId: string;
		deviceId: string;
		actorUserId: string;
		startedAt: Date;
		deadlineAt: Date;
	}): Promise<AttemptRecord>;
	failAttempt(input: {
		attemptId: string;
		actorUserId: string;
		failureCode: string;
		failureReason: string;
		completedAt: Date;
	}): Promise<AttemptRecord>;
	cancelAttempt(input: {
		attemptId: string;
		actorUserId: string;
		reason: string;
		completedAt: Date;
	}): Promise<AttemptRecord>;
	createDevice(input: {
		deviceCode: string;
		deviceType: DeviceType;
		actorUserId: string;
	}): Promise<DeviceRecord>;
	setDeviceStatus(input: {
		deviceId: string;
		status: DeviceStatus;
		actorUserId: string;
	}): Promise<DeviceRecord>;
}

export const ATTEMPT_TRANSITIONS: Readonly<
	Record<AttemptStatus, ReadonlySet<AttemptStatus>>
> = {
	CREATED: new Set(["RUNNING", "CANCELLED"]),
	RUNNING: new Set([
		"COMPLETED",
		"PARTIAL",
		"FAILED",
		"TIMED_OUT",
		"CANCELLED",
	]),
	COMPLETED: new Set(),
	PARTIAL: new Set(),
	FAILED: new Set(),
	TIMED_OUT: new Set(),
	CANCELLED: new Set(),
};

export function canTransitionAttempt(
	from: AttemptStatus,
	to: AttemptStatus,
): boolean {
	return ATTEMPT_TRANSITIONS[from].has(to);
}

export class AttemptService {
	constructor(
		private readonly repository: AttemptRepository,
		private readonly credentials: DeviceCredentialService,
		private readonly timeoutMinutes: number,
		private readonly now: () => Date = () => new Date(),
	) {}

	async createInitial(
		principal: HumanPrincipal,
		orderId: string,
		sampleId: string,
	): Promise<AttemptRecord> {
		await this.authorizeOrder(principal, orderId, "MANAGE_ATTEMPT");
		return this.repository.createAttempt({
			orderId,
			sampleId,
			actorUserId: principal.userId,
			retryReason: null,
		});
	}

	async createRetry(
		principal: HumanPrincipal,
		orderId: string,
		sampleId: string,
		reason: string,
	): Promise<AttemptRecord> {
		await this.authorizeOrder(principal, orderId, "APPROVE_RETRY");
		return this.repository.createAttempt({
			orderId,
			sampleId,
			actorUserId: principal.userId,
			retryReason: reason,
		});
	}

	async list(
		principal: HumanPrincipal,
		orderId: string,
	): Promise<AttemptRecord[]> {
		await this.authorizeOrder(principal, orderId, "READ_ORDER_RESULT");
		return this.repository.listAttempts(orderId);
	}

	async start(
		principal: HumanPrincipal,
		attemptId: string,
		deviceId: string,
	): Promise<AttemptRecord> {
		await this.authorizeAttempt(principal, attemptId, "MANAGE_ATTEMPT");
		const startedAt = this.now();
		return this.repository.startAttempt({
			attemptId,
			deviceId,
			actorUserId: principal.userId,
			startedAt,
			deadlineAt: new Date(startedAt.getTime() + this.timeoutMinutes * 60_000),
		});
	}

	async fail(
		principal: HumanPrincipal,
		attemptId: string,
		failureCode: string,
		failureReason: string,
	): Promise<AttemptRecord> {
		await this.authorizeAttempt(principal, attemptId, "MANAGE_ATTEMPT");
		return this.repository.failAttempt({
			attemptId,
			actorUserId: principal.userId,
			failureCode,
			failureReason,
			completedAt: this.now(),
		});
	}

	async cancel(
		principal: HumanPrincipal,
		attemptId: string,
		reason: string,
	): Promise<AttemptRecord> {
		await this.authorizeAttempt(principal, attemptId, "MANAGE_ATTEMPT");
		return this.repository.cancelAttempt({
			attemptId,
			actorUserId: principal.userId,
			reason,
			completedAt: this.now(),
		});
	}

	async registerDevice(
		principal: HumanPrincipal,
		deviceCode: string,
		deviceType: DeviceType,
		expiresAt: Date | null,
	) {
		this.authorizeGlobal(principal, "MANAGE_DEVICES");
		const device = await this.repository.createDevice({
			deviceCode,
			deviceType,
			actorUserId: principal.userId,
		});
		const credential = await this.credentials.issue(device.id, expiresAt);
		return { device, credential };
	}

	async setDeviceStatus(
		principal: HumanPrincipal,
		deviceId: string,
		status: DeviceStatus,
	): Promise<DeviceRecord> {
		this.authorizeGlobal(principal, "MANAGE_DEVICES");
		return this.repository.setDeviceStatus({
			deviceId,
			status,
			actorUserId: principal.userId,
		});
	}

	private authorizeGlobal(
		principal: HumanPrincipal,
		permission: "MANAGE_DEVICES",
	): void {
		if (!canHuman(principal, permission)) {
			throw new OrderWorkflowError(403, "FORBIDDEN", "Access denied");
		}
	}

	private async authorizeOrder(
		principal: HumanPrincipal,
		orderId: string,
		permission: "MANAGE_ATTEMPT" | "APPROVE_RETRY" | "READ_ORDER_RESULT",
	): Promise<void> {
		const order = await this.repository.findOrderAccess(orderId);
		if (!order) {
			throw new OrderWorkflowError(404, "ORDER_NOT_FOUND", "Order not found");
		}
		if (!canAccessOrder(principal, permission, order)) {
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
	}

	private async authorizeAttempt(
		principal: HumanPrincipal,
		attemptId: string,
		permission: "MANAGE_ATTEMPT",
	): Promise<void> {
		const attempt = await this.repository.findAttempt(attemptId);
		if (!attempt) {
			throw new OrderWorkflowError(
				404,
				"ATTEMPT_NOT_FOUND",
				"Attempt not found",
			);
		}
		if (!canAccessOrder(principal, permission, attempt)) {
			throw new OrderWorkflowError(403, "FORBIDDEN", "Access denied");
		}
	}
}
