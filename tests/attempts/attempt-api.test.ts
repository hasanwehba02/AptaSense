import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../../src/app.js";
import type { AttemptService } from "../../src/modules/attempts/attempt-service.js";
import type { HumanPrincipal } from "../../src/modules/auth/principal.js";

const orderId = randomUUID();
const sampleId = randomUUID();
const attemptId = randomUUID();
const now = new Date("2026-10-17T12:00:00Z");
const attempt = {
	id: attemptId,
	orderId,
	sampleId,
	deviceId: null,
	startedByUserId: null,
	attemptNumber: 1,
	status: "CREATED" as const,
	failureCode: null,
	failureReason: null,
	createdAt: now,
	startedAt: null,
	deadlineAt: null,
	completedAt: null,
};

describe("attempt API", () => {
	let app: FastifyInstance;
	const calls: string[] = [];

	before(async () => {
		const principal: HumanPrincipal = {
			type: "human",
			userId: randomUUID(),
			externalSubject: "synthetic-operator",
			roles: new Set(["TEST_OPERATOR"]),
			integrationSourceIds: new Set([randomUUID()]),
		};
		const never = async (): Promise<never> => {
			throw new Error("unexpected order call");
		};
		const attempts = {
			async createInitial() {
				calls.push("createInitial");
				return attempt;
			},
			async createRetry() {
				calls.push("createRetry");
				return { ...attempt, attemptNumber: 2 };
			},
			async list() {
				return [attempt];
			},
			async start() {
				calls.push("start");
				return {
					...attempt,
					status: "RUNNING",
					deviceId: randomUUID(),
					startedByUserId: principal.userId,
					startedAt: now,
					deadlineAt: new Date("2026-10-17T12:15:00Z"),
				};
			},
			async fail() {
				return { ...attempt, status: "FAILED" };
			},
			async cancel() {
				return { ...attempt, status: "CANCELLED" };
			},
			async registerDevice() {
				throw new Error("not used");
			},
			async setDeviceStatus() {
				throw new Error("not used");
			},
		} as unknown as AttemptService;
		app = await buildApp({
			dependencies: {
				checkDatabase: async () => undefined,
				authenticateHuman: { authenticate: async () => principal },
				orders: {
					create: never,
					list: never,
					get: never,
					registerSample: never,
					verifySample: never,
					cancel: never,
					close: never,
				},
				attempts,
			},
		});
	});

	after(async () => {
		await app.close();
	});

	it("publishes and accepts the attempt lifecycle contracts", async () => {
		const created = await app.inject({
			method: "POST",
			url: `/v1/orders/${orderId}/attempts`,
			headers: { authorization: "Bearer operator" },
			payload: { sampleId },
		});
		assert.equal(created.statusCode, 201);
		assert.equal(created.json().status, "CREATED");

		const started = await app.inject({
			method: "POST",
			url: `/v1/attempts/${attemptId}/start`,
			headers: { authorization: "Bearer operator" },
			payload: { deviceId: randomUUID() },
		});
		assert.equal(started.statusCode, 200);
		assert.equal(started.json().status, "RUNNING");
		assert.deepEqual(calls, ["createInitial", "start"]);

		const invalidRetry = await app.inject({
			method: "POST",
			url: `/v1/orders/${orderId}/retries`,
			headers: { authorization: "Bearer doctor" },
			payload: { sampleId },
		});
		assert.equal(invalidRetry.statusCode, 400);
	});
});
