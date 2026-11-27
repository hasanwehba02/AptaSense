import assert from "node:assert/strict";
import { describe, it, mock } from "node:test";
import type {
	PatientIdentityVerificationResult,
	PatientVerificationResult,
} from "../../src/modules/integrations/hospital-patient-directory.js";
import {
	OrderService,
	OrderWorkflowError,
} from "../../src/modules/orders/order-service.js";
import { human, MemoryOrderRepository, SOURCE_CODE } from "./test-support.js";

function service(
	repository: MemoryOrderRepository,
	verification: PatientVerificationResult = {
		status: "verified",
		patient: {
			externalPatientId: "SYNTH-0001",
			displayName: "Synthetic Patient One",
			dateOfBirth: "1990-01-01",
			synthetic: true,
		},
	},
	identityVerification?: PatientIdentityVerificationResult,
) {
	return new OrderService(
		repository,
		{
			forSource: (sourceCode) =>
				sourceCode === SOURCE_CODE
					? {
							verifyPatient: async () => verification,
							...(identityVerification
								? { verifyPatientIdentity: async () => identityVerification }
								: {}),
						}
					: null,
		},
		"test-cursor-secret-at-least-32-bytes-long",
	);
}

const orderInput = {
	principal: human("DOCTOR"),
	sourceCode: SOURCE_CODE,
	externalPatientId: "SYNTH-0001",
	priority: "ROUTINE" as const,
	idempotencyKey: "request-1",
};

describe("order workflow", () => {
	it("checks the supplied date of birth before creating or replaying an order", async () => {
		const repository = new MemoryOrderRepository();
		const orders = service(repository);
		const wrong = { ...orderInput, dateOfBirth: "1990-01-02" };
		const mismatch = (error: unknown) =>
			error instanceof OrderWorkflowError &&
			error.code === "PATIENT_IDENTITY_MISMATCH";
		await assert.rejects(orders.create(wrong), mismatch);
		assert.equal(repository.orders.size, 0);
		const first = await orders.create({
			...orderInput,
			dateOfBirth: "1990-01-01",
		});
		assert.ok(first.order.id);
		await assert.rejects(orders.create(wrong), mismatch);
		assert.equal(repository.orders.size, 1);
	});
	it("deduplicates concurrent identical requests and rejects changed reuse", async () => {
		const repository = new MemoryOrderRepository();
		const orders = service(repository);

		const [first, second] = await Promise.all([
			orders.create(orderInput),
			orders.create(orderInput),
		]);

		assert.equal(first.order.id, second.order.id);
		assert.equal(repository.orders.size, 1);
		assert.deepEqual(
			new Set([first.replayed, second.replayed]),
			new Set([false, true]),
		);
		await assert.rejects(
			orders.create({ ...orderInput, priority: "URGENT" }),
			(error: unknown) =>
				error instanceof OrderWorkflowError &&
				error.code === "IDEMPOTENCY_CONFLICT",
		);
	});

	it("allows a legitimate repeat order with another key", async () => {
		const repository = new MemoryOrderRepository();
		const orders = service(repository);

		const first = await orders.create(orderInput);
		const second = await orders.create({
			...orderInput,
			idempotencyKey: "request-2",
		});

		assert.notEqual(first.order.id, second.order.id);
		assert.equal(repository.orders.size, 2);
	});

	it("does not create orders when patient verification fails", async () => {
		for (const verification of [
			{ status: "not_found" } as const,
			{ status: "unavailable", reason: "timeout" } as const,
		]) {
			const repository = new MemoryOrderRepository();
			await assert.rejects(
				service(repository, verification).create(orderInput),
				OrderWorkflowError,
			);
			assert.equal(repository.orders.size, 0);
		}
	});

	it("enforces role and source access", async () => {
		const repository = new MemoryOrderRepository();
		await assert.rejects(
			service(repository).create({
				...orderInput,
				principal: human("DOCTOR", []),
			}),
			(error: unknown) =>
				error instanceof OrderWorkflowError && error.statusCode === 403,
		);
		assert.equal(repository.events[0]?.action, "AUTHORIZATION_DENIED");
	});

	it("registers, verifies, and protects source-scoped samples", async () => {
		const repository = new MemoryOrderRepository();
		const orders = service(repository);
		const created = await orders.create(orderInput);
		const operator = human("TEST_OPERATOR");

		const sample = await orders.registerSample({
			principal: operator,
			orderId: created.order.id,
			sampleCode: "SAMPLE-001",
		});
		assert.equal(sample.status, "REGISTERED");
		assert.equal(
			(await orders.verifySample(operator, created.order.id, sample.id)).status,
			"VERIFIED",
		);
		await assert.rejects(
			orders.registerSample({
				principal: operator,
				orderId: created.order.id,
				sampleCode: "SAMPLE-001",
			}),
			(error: unknown) =>
				error instanceof OrderWorkflowError &&
				error.code === "SAMPLE_CODE_EXISTS",
		);
	});

	it("cancels eligible orders and preserves outcomes when closing", async () => {
		const repository = new MemoryOrderRepository();
		const orders = service(repository);
		const cancelled = await orders.create(orderInput);
		assert.equal(
			(
				await orders.cancel(
					human("DOCTOR"),
					cancelled.order.id,
					"No longer needed",
				)
			).status,
			"CANCELLED",
		);
		assert.equal(
			(
				await orders.close(
					human("ADMIN"),
					cancelled.order.id,
					"Cancellation reviewed",
				)
			).status,
			"CLOSED",
		);

		const partial = await orders.create({
			...orderInput,
			idempotencyKey: "request-2",
		});
		partial.order.status = "PARTIAL";
		partial.order.latestOutcome = "PARTIAL";
		const closed = await orders.close(
			human("DOCTOR"),
			partial.order.id,
			"Partial result acknowledged",
		);
		assert.equal(closed.status, "CLOSED");
		assert.equal(closed.latestOutcome, "PARTIAL");
	});

	it("rejects a verification completed after cancellation", async () => {
		const repository = new MemoryOrderRepository();
		let resolveVerification: (() => void) | undefined;
		const orders = new OrderService(
			repository,
			{
				forSource: (sourceCode) =>
					sourceCode === SOURCE_CODE
						? {
								verifyPatient: async () => ({
									status: "verified" as const,
									patient: {
										externalPatientId: "SYNTH-0001",
										displayName: "Synthetic Patient One",
										dateOfBirth: "1990-01-01",
										synthetic: true as const,
									},
								}),
								verifyPatientIdentity: async () => {
									await new Promise<void>((resolve) => {
										resolveVerification = resolve;
									});
									return { status: "verified" as const };
								},
							}
						: null,
			},
			"test-cursor-secret-at-least-32-bytes-long",
		);
		const created = await orders.create(orderInput);
		const verification = orders.verifyPatientIdentity({
			principal: human("TEST_OPERATOR"),
			orderId: created.order.id,
			patientIdentifier: "SYNTH-0001",
			dateOfBirth: "1990-01-01",
			validityMinutes: 15,
		});
		await new Promise<void>((resolve) => setImmediate(resolve));
		await orders.cancel(human("DOCTOR"), created.order.id, "Cancelled");
		resolveVerification?.();
		await assert.rejects(
			verification,
			(error: unknown) =>
				error instanceof OrderWorkflowError &&
				error.code === "ORDER_STATE_CONFLICT",
		);
		assert.equal(repository.identityVerifications.length, 0);
	});

	it("persists identity-verification outcomes and expiry correctly", async () => {
		const fixedNow = new Date("2026-10-17T12:00:00.000Z");
		mock.timers.enable({ apis: ["Date"], now: fixedNow });

		try {
			const cases: Array<{
				result: PatientIdentityVerificationResult;
				expectedOutcome: "VERIFIED" | "MISMATCH" | "UNAVAILABLE";
				hasExpiry: boolean;
			}> = [
				{
					result: { status: "verified" },
					expectedOutcome: "VERIFIED",
					hasExpiry: true,
				},
				{
					result: { status: "mismatch" },
					expectedOutcome: "MISMATCH",
					hasExpiry: false,
				},
				{
					result: { status: "unavailable", reason: "timeout" },
					expectedOutcome: "UNAVAILABLE",
					hasExpiry: false,
				},
			];

			for (const testCase of cases) {
				const repository = new MemoryOrderRepository();
				const orders = service(repository, undefined, testCase.result);
				const created = await orders.create(orderInput);

				await orders.verifyPatientIdentity({
					principal: human("TEST_OPERATOR"),
					orderId: created.order.id,
					patientIdentifier: "SYNTH-0001",
					dateOfBirth: "1990-01-01",
					validityMinutes: 15,
				});

				assert.equal(repository.identityVerifications.length, 1);
				const [record] = repository.identityVerifications;
				assert.ok(record);
				assert.equal(record.outcome, testCase.expectedOutcome);
				assert.deepEqual(record.verifiedAt, fixedNow);

				if (testCase.hasExpiry) {
					assert.notEqual(record.expiresAt, null);
					assert.ok(
						record.expiresAt !== null &&
							record.expiresAt.getTime() > record.verifiedAt.getTime(),
					);
					assert.deepEqual(
						record.expiresAt,
						new Date(fixedNow.getTime() + 15 * 60_000),
					);
				} else {
					assert.equal(record.expiresAt, null);
				}
			}
		} finally {
			mock.timers.reset();
		}
	});
});
