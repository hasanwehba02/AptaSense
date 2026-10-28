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
	userId = "user-1",
): HumanPrincipal {
	return {
		type: "human",
		userId,
		externalSubject: "subject-1",
		roles: new Set([role]),
		integrationSourceIds: new Set([source]),
	};
}

function repository(): ProcessingRepository {
	return {
		findAttemptAccess: async () => ({
			integrationSourceId: "source-1",
			orderedByUserId: "user-1",
		}),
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

	it("rejects operators and hides other doctors", async () => {
		const service = new ProcessingService(repository());
		for (const [actor, expectedStatus] of [
			[principal("TEST_OPERATOR"), 403],
			[principal("DOCTOR", "source-2"), 404],
			[principal("DOCTOR", "source-1", "user-2"), 404],
		] as const) {
			await assert.rejects(
				service.reprocess(actor, "attempt-1", "Not authorized"),
				(error: unknown) =>
					error instanceof OrderWorkflowError &&
					error.statusCode === expectedStatus,
			);
		}
	});
});
