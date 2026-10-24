import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	AttemptTimeoutWorker,
	type AttemptTimeoutRepository,
} from "../../src/modules/attempts/attempt-timeout-worker.js";

class MemoryTimeouts implements AttemptTimeoutRepository {
	status: "RUNNING" | "TIMED_OUT" = "RUNNING";
	claims = 0;

	async timeoutOverdue(): Promise<number> {
		if (this.status !== "RUNNING") return 0;
		this.status = "TIMED_OUT";
		this.claims += 1;
		return 1;
	}
}

const logger = { info() {}, error() {} };

describe("attempt timeout worker", () => {
	it("claims an overdue attempt once across a worker restart", async () => {
		const repository = new MemoryTimeouts();
		const firstProcess = new AttemptTimeoutWorker(
			repository,
			30_000,
			100,
			logger,
		);
		assert.equal(await firstProcess.runOnce(), 1);
		await firstProcess.stop();

		const restartedProcess = new AttemptTimeoutWorker(
			repository,
			30_000,
			100,
			logger,
		);
		assert.equal(await restartedProcess.runOnce(), 0);
		assert.equal(repository.claims, 1);
	});
});
