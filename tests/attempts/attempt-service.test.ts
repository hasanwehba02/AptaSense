import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { describe, it } from "node:test";
import type { DeviceCredentialService } from "../../src/modules/auth/device-credentials.js";
import type { HumanPrincipal } from "../../src/modules/auth/principal.js";
import {
	AttemptService,
	ATTEMPT_TRANSITIONS,
	canTransitionAttempt,
	type AttemptRecord,
	type AttemptRepository,
	type AttemptStatus,
	type DeviceRecord,
} from "../../src/modules/attempts/attempt-service.js";
import { OrderWorkflowError } from "../../src/modules/orders/order-service.js";

const sourceId = randomUUID();
const orderId = randomUUID();
const firstSampleId = randomUUID();
const replacementSampleId = randomUUID();
const deviceId = randomUUID();

function actor(
	role: "DOCTOR" | "TEST_OPERATOR" | "ADMIN",
	userId = `${role.toLowerCase()}-user`,
): HumanPrincipal {
	return {
		type: "human",
		userId,
		externalSubject: `${role.toLowerCase()}-subject`,
		roles: new Set([role]),
		integrationSourceIds: new Set([sourceId]),
	};
}

function workflowError(code: string, message: string): OrderWorkflowError {
	return new OrderWorkflowError(409, code, message);
}

class MemoryAttempts implements AttemptRepository {
	readonly attempts: AttemptRecord[] = [];
	readonly samples = new Set<string>([firstSampleId, replacementSampleId]);
	readonly devices = new Map<string, "ACTIVE" | "DISABLED" | "RETIRED">([
		[deviceId, "ACTIVE"],
	]);
	retryReason: string | null = null;

	async findOrderAccess(candidate: string) {
		return candidate === orderId
			? {
					orderId,
					integrationSourceId: sourceId,
					orderedByUserId: "doctor-user",
				}
			: null;
	}

	async findAttempt(attemptId: string) {
		const attempt = this.attempts.find((row) => row.id === attemptId);
		return attempt
			? {
					...attempt,
					integrationSourceId: sourceId,
					orderedByUserId: "doctor-user",
				}
			: null;
	}

	async listAttempts(candidate: string): Promise<AttemptRecord[]> {
		return this.attempts.filter((row) => row.orderId === candidate);
	}

	async createAttempt(input: {
		orderId: string;
		sampleId: string;
		actorUserId: string;
		retryReason: string | null;
	}): Promise<AttemptRecord> {
		if (!this.samples.has(input.sampleId)) {
			throw workflowError("SAMPLE_NOT_FOUND", "Sample not found");
		}
		if (this.attempts.some((row) => row.sampleId === input.sampleId)) {
			throw workflowError("SAMPLE_ALREADY_ASSIGNED", "Sample cannot be reused");
		}
		const previous = this.attempts.at(-1);
		if (!input.retryReason && previous) {
			throw workflowError("ATTEMPT_ALREADY_EXISTS", "Initial attempt exists");
		}
		if (
			input.retryReason &&
			(!previous ||
				!["FAILED", "TIMED_OUT", "PARTIAL", "CANCELLED"].includes(
					previous.status,
				))
		) {
			throw workflowError("RETRY_NOT_ALLOWED", "Retry not allowed");
		}
		this.retryReason = input.retryReason;
		const attempt: AttemptRecord = {
			id: randomUUID(),
			orderId: input.orderId,
			sampleId: input.sampleId,
			deviceId: null,
			startedByUserId: null,
			attemptNumber: (previous?.attemptNumber ?? 0) + 1,
			status: "CREATED",
			failureCode: null,
			failureReason: null,
			createdAt: new Date("2026-10-17T10:00:00Z"),
			startedAt: null,
			deadlineAt: null,
			completedAt: null,
		};
		this.attempts.push(attempt);
		return attempt;
	}

	async startAttempt(input: {
		attemptId: string;
		deviceId: string;
		actorUserId: string;
		startedAt: Date;
		deadlineAt: Date;
	}): Promise<AttemptRecord> {
		const attempt = this.required(input.attemptId);
		if (attempt.status !== "CREATED") {
			throw workflowError("ATTEMPT_STATE_CONFLICT", "Cannot start");
		}
		if (this.devices.get(input.deviceId) !== "ACTIVE") {
			throw workflowError("DEVICE_UNAVAILABLE", "Device unavailable");
		}
		attempt.status = "RUNNING";
		attempt.deviceId = input.deviceId;
		attempt.startedByUserId = input.actorUserId;
		attempt.startedAt = input.startedAt;
		attempt.deadlineAt = input.deadlineAt;
		return attempt;
	}

	async failAttempt(input: {
		attemptId: string;
		actorUserId: string;
		failureCode: string;
		failureReason: string;
		completedAt: Date;
	}): Promise<AttemptRecord> {
		const attempt = this.required(input.attemptId);
		if (attempt.status !== "RUNNING") {
			throw workflowError("ATTEMPT_STATE_CONFLICT", "Cannot fail");
		}
		attempt.status = "FAILED";
		attempt.failureCode = input.failureCode;
		attempt.failureReason = input.failureReason;
		attempt.completedAt = input.completedAt;
		return attempt;
	}

	async cancelAttempt(input: {
		attemptId: string;
		actorUserId: string;
		reason: string;
		completedAt: Date;
	}): Promise<AttemptRecord> {
		const attempt = this.required(input.attemptId);
		if (!["CREATED", "RUNNING"].includes(attempt.status)) {
			throw workflowError("ATTEMPT_STATE_CONFLICT", "Cannot cancel");
		}
		attempt.status = "CANCELLED";
		attempt.failureCode = "CANCELLED_BY_OPERATOR";
		attempt.failureReason = input.reason;
		attempt.completedAt = input.completedAt;
		return attempt;
	}

	async createDevice(): Promise<DeviceRecord> {
		throw new Error("not used");
	}

	async setDeviceStatus(): Promise<DeviceRecord> {
		throw new Error("not used");
	}

	private required(id: string): AttemptRecord {
		const attempt = this.attempts.find((row) => row.id === id);
		if (!attempt) throw new Error("missing test attempt");
		return attempt;
	}
}

function service(
	repository: MemoryAttempts,
	now = new Date("2026-10-17T12:00:00Z"),
) {
	return new AttemptService(
		repository,
		null as unknown as DeviceCredentialService,
		15,
		() => now,
	);
}

describe("attempt workflow", () => {
	it("defines the complete transition table and makes terminal states final", () => {
		assert.equal(canTransitionAttempt("CREATED", "RUNNING"), true);
		assert.equal(canTransitionAttempt("RUNNING", "TIMED_OUT"), true);
		for (const terminal of [
			"COMPLETED",
			"PARTIAL",
			"FAILED",
			"TIMED_OUT",
			"CANCELLED",
		] as const) {
			assert.equal(ATTEMPT_TRANSITIONS[terminal].size, 0);
		}
		assert.deepEqual(
			Object.keys(ATTEMPT_TRANSITIONS).sort(),
			(
				[
					"CREATED",
					"RUNNING",
					"COMPLETED",
					"PARTIAL",
					"FAILED",
					"TIMED_OUT",
					"CANCELLED",
				] satisfies AttemptStatus[]
			).sort(),
		);
	});

	it("starts on an active device with the configured deadline and cannot restart", async () => {
		const repository = new MemoryAttempts();
		const attempts = service(repository);
		const operator = actor("TEST_OPERATOR");
		const created = await attempts.createInitial(
			operator,
			orderId,
			firstSampleId,
		);
		const started = await attempts.start(operator, created.id, deviceId);

		assert.equal(started.status, "RUNNING");
		assert.equal(started.deadlineAt?.toISOString(), "2026-10-17T12:15:00.000Z");
		await assert.rejects(
			attempts.start(operator, created.id, deviceId),
			(error: unknown) =>
				error instanceof OrderWorkflowError &&
				error.code === "ATTEMPT_STATE_CONFLICT",
		);
	});

	it("requires doctor/admin approval, a reason, and a replacement sample for retry", async () => {
		const repository = new MemoryAttempts();
		const attempts = service(repository);
		const operator = actor("TEST_OPERATOR");
		const doctor = actor("DOCTOR");
		const first = await attempts.createInitial(
			operator,
			orderId,
			firstSampleId,
		);
		await attempts.start(operator, first.id, deviceId);
		await attempts.fail(
			operator,
			first.id,
			"DEVICE_READ_ERROR",
			"Synthetic failure",
		);

		await assert.rejects(
			attempts.createRetry(operator, orderId, replacementSampleId, "Try again"),
			(error: unknown) =>
				error instanceof OrderWorkflowError && error.code === "FORBIDDEN",
		);
		await assert.rejects(
			attempts.createRetry(doctor, orderId, firstSampleId, "Try again"),
			(error: unknown) =>
				error instanceof OrderWorkflowError &&
				error.code === "SAMPLE_ALREADY_ASSIGNED",
		);

		const retry = await attempts.createRetry(
			doctor,
			orderId,
			replacementSampleId,
			"New cartridge and sample",
		);
		assert.equal(retry.attemptNumber, 2);
		assert.equal(repository.retryReason, "New cartridge and sample");
		assert.equal(repository.attempts[0]?.status, "FAILED");
	});

	it("hides same-source attempts from another doctor", async () => {
		const repository = new MemoryAttempts();
		const attempts = service(repository);
		const operator = actor("TEST_OPERATOR");
		const owner = actor("DOCTOR");
		const peer = actor("DOCTOR", "doctor-peer-user");
		const first = await attempts.createInitial(
			operator,
			orderId,
			firstSampleId,
		);
		await attempts.start(operator, first.id, deviceId);
		await attempts.fail(
			operator,
			first.id,
			"DEVICE_READ_ERROR",
			"Synthetic failure",
		);
		await assert.rejects(
			attempts.list(peer, orderId),
			(error: unknown) =>
				error instanceof OrderWorkflowError && error.statusCode === 404,
		);
		await assert.rejects(
			attempts.createRetry(peer, orderId, replacementSampleId, "Not mine"),
			(error: unknown) =>
				error instanceof OrderWorkflowError && error.statusCode === 404,
		);
		assert.equal((await attempts.list(owner, orderId)).length, 1);
	});
});
