import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { describe, it } from "node:test";
import { buildApp } from "../../src/app.js";
import type { HumanPrincipal } from "../../src/modules/auth/principal.js";

describe("result API", () => {
	it("publishes stable panel, note, audit, and void contracts", async () => {
		const orderId = randomUUID();
		const attemptId = randomUUID();
		const runId = randomUUID();
		const now = new Date("2026-10-17T20:00:00.000Z");
		const human: HumanPrincipal = {
			type: "human",
			userId: randomUUID(),
			externalSubject: "doctor",
			roles: new Set(["DOCTOR"]),
			integrationSourceIds: new Set([randomUUID()]),
		};
		const notCalled = async (): Promise<never> => {
			throw new Error("unexpected call");
		};
		const panel = {
			orderId,
			status: "COMPLETED",
			latestOutcome: "COMPLETE",
			currentRunId: runId,
			panelSummary: "No targets detected in this eight-virus panel.",
			warnings: [],
			attempts: [
				{
					id: attemptId,
					attemptNumber: 1,
					status: "COMPLETED",
					completedAt: now,
					runs: [
						{
							id: runId,
							runNumber: 1,
							useStatus: "APPROVED",
							configurationVersion: 1,
							createdAt: now,
							finalizedAt: now,
							voidReason: null,
							targets: Array.from({ length: 8 }, (_, index) => ({
								targetCode: `TARGET_${index}`,
								displayName: `Target ${index}`,
								validity: "VALID",
								signalValue: "10.000",
								classification: "NEGATIVE",
								createdAt: now,
							})),
						},
					],
				},
			],
			notes: [],
		};
		const app = await buildApp({
			dependencies: {
				checkDatabase: async () => undefined,
				authenticateHuman: { authenticate: async () => human },
				orders: {
					create: notCalled,
					list: notCalled,
					get: notCalled,
					registerSample: notCalled,
					verifySample: notCalled,
					cancel: notCalled,
					close: notCalled,
				},
				results: {
					get: async () => panel,
					addNote: notCalled,
					listStationNotes: async () => [],
					addStationNote: notCalled,
					audit: async () => [],
					voidRun: async () => undefined,
				},
			},
		});
		const result = await app.inject({
			method: "GET",
			url: `/v1/orders/${orderId}/results`,
			headers: { authorization: "Bearer doctor" },
		});
		assert.equal(result.statusCode, 200);
		assert.deepEqual(result.json(), JSON.parse(JSON.stringify(panel)));
		const audit = await app.inject({
			method: "GET",
			url: `/v1/orders/${orderId}/audit`,
			headers: { authorization: "Bearer admin" },
		});
		assert.equal(audit.statusCode, 200);
		const voided = await app.inject({
			method: "POST",
			url: `/v1/processing-runs/${runId}/void`,
			headers: { authorization: "Bearer doctor" },
			payload: { reason: "Synthetic misassociation" },
		});
		assert.equal(voided.statusCode, 204);
		await app.close();
	});
});
