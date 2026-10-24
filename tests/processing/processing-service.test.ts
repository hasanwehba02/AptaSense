import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { HumanPrincipal } from "../../src/modules/auth/principal.js";
import { OrderWorkflowError } from "../../src/modules/orders/order-service.js";
import {
	ProcessingService,
	type ProcessingRepository,
} from "../../src/modules/processing/processing-service.js";

function principal(
	role: "DOCTOR" | "TEST_OPERATOR" | "ADMIN",
	source = "source-1",
): HumanPrincipal {
	return {
		type: "human",
		userId: "user-1",
		externalSubject: "subject-1",
		roles: new Set([role]),
		integrationSourceIds: new Set([source]),
	};
}

function repository(): ProcessingRepository {
	return {
		findAttemptAccess: async () => ({ integrationSourceId: "source-1" }),
		reprocess: async (input) => ({
			id: "run-2",
			attemptId: input.attemptId,
			runNumber: 2,
			runStatus: "FINALIZED",
			useStatus: "APPROVED",
		}),
	};
}

describe("processing authorization", () => {
	it("allows source-scoped doctor approval", async () => {
		const result = await new ProcessingService(repository()).reprocess(
			principal("DOCTOR"),
			"attempt-1",
			"Reviewed simulation",
		);
		assert.equal(result.useStatus, "APPROVED");
	});

	it("rejects operators and cross-source doctors", async () => {
		const service = new ProcessingService(repository());
		for (const actor of [
			principal("TEST_OPERATOR"),
			principal("DOCTOR", "source-2"),
		]) {
			await assert.rejects(
				service.reprocess(actor, "attempt-1", "Not authorized"),
				(error: unknown) =>
					error instanceof OrderWorkflowError && error.statusCode === 403,
			);
		}
	});
});
