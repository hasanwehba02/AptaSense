import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { HumanPrincipal } from "../../src/modules/auth/principal.js";
import { OrderWorkflowError } from "../../src/modules/orders/order-service.js";
import {
	ResultService,
	type ResultRepository,
} from "../../src/modules/results/result-service.js";

function principal(
	role: "DOCTOR" | "TEST_OPERATOR" | "ADMIN",
	sources = ["source-1"],
	userId = "user-1",
): HumanPrincipal {
	return {
		type: "human",
		userId,
		externalSubject: "subject-1",
		roles: new Set([role]),
		integrationSourceIds: new Set(sources),
	};
}

function repository(): ResultRepository {
	return {
		findOrderAccess: async () => ({
			integrationSourceId: "source-1",
			orderedByUserId: "user-1",
		}),
		findRunAccess: async () => ({
			integrationSourceId: "source-1",
			orderedByUserId: "user-1",
		}),
		getOrderResult: async (orderId) => ({
			orderId,
			status: "COMPLETED",
			latestOutcome: "COMPLETE",
			currentRunId: null,
			panelSummary: null,
			warnings: [],
			attempts: [],
			notes: [],
		}),
		listStationNotes: async () => [],
		addNote: async (input) => ({
			id: "note-1",
			authorId: input.actorUserId,
			text: input.text,
			kind: input.kind ?? "DOCTOR",
			createdAt: new Date(0),
		}),
		listAudit: async () => [],
		voidRun: async () => undefined,
	};
}

describe("result authorization", () => {
	it("allows assigned testing staff to share station notes, without granting results access", async () => {
		const service = new ResultService(repository());
		const operator = principal("TEST_OPERATOR");
		assert.deepEqual(await service.listStationNotes(operator, "order-1"), []);
		assert.equal(
			(await service.addStationNote(operator, "order-1", "Simulator restarted"))
				.kind,
			"STATION",
		);
		await assert.rejects(
			service.listStationNotes(
				principal("TEST_OPERATOR", ["source-2"]),
				"order-1",
			),
			OrderWorkflowError,
		);
		await assert.rejects(
			service.addStationNote(principal("DOCTOR"), "order-1", "Denied"),
			OrderWorkflowError,
		);
		await assert.rejects(service.get(operator, "order-1"), OrderWorkflowError);
	});
	it("allows doctors to read/note/void and administrators to audit", async () => {
		const service = new ResultService(repository());
		await service.get(principal("DOCTOR"), "order-1");
		await service.addNote(principal("DOCTOR"), "order-1", "Reviewed");
		await service.voidRun(principal("DOCTOR"), "run-1", "Misassociation");
		await service.audit(principal("ADMIN"), "order-1");
	});

	it("blocks operators, wrong roles, and cross-source access", async () => {
		const service = new ResultService(repository());
		for (const action of [
			() => service.get(principal("TEST_OPERATOR"), "order-1"),
			() => service.addNote(principal("TEST_OPERATOR"), "order-1", "Denied"),
			() => service.voidRun(principal("TEST_OPERATOR"), "run-1", "Denied"),
			() => service.audit(principal("DOCTOR"), "order-1"),
			() => service.get(principal("DOCTOR", ["source-2"]), "order-1"),
			() => service.audit(principal("ADMIN", ["source-2"]), "order-1"),
		]) {
			await assert.rejects(
				action,
				(error: unknown) => error instanceof OrderWorkflowError,
			);
		}
	});

	it("hides same-source results and writes from another doctor", async () => {
		const service = new ResultService(repository());
		const peer = principal("DOCTOR", ["source-1"], "user-2");
		for (const action of [
			() => service.get(peer, "order-1"),
			() => service.addNote(peer, "order-1", "Not mine"),
			() => service.voidRun(peer, "run-1", "Not mine"),
		]) {
			await assert.rejects(
				action,
				(error: unknown) =>
					error instanceof OrderWorkflowError && error.statusCode === 404,
			);
		}
	});
});
