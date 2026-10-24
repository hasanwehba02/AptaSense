import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { Pool } from "pg";
import { PostgresAttemptRepository } from "../../src/adapters/attempts/postgres-attempt-repository.js";
import { PostgresAttemptTimeoutRepository } from "../../src/adapters/attempts/postgres-attempt-timeout-repository.js";
import { OrderWorkflowError } from "../../src/modules/orders/order-service.js";

const databaseUrl = process.env.TEST_DATABASE_URL;
const writesAllowed = process.env.TEST_DATABASE_ALLOW_WRITES === "true";
const suite = databaseUrl && writesAllowed ? describe : describe.skip;
let pool: Pool;

async function fixture(sampleCount = 2, identityVerified = true) {
	const sourceId = randomUUID();
	const patientId = randomUUID();
	const orderId = randomUUID();
	const userId = randomUUID();
	const deviceId = randomUUID();
	const sampleIds = Array.from({ length: sampleCount }, () => randomUUID());
	await pool.query(
		`insert into respiratory.integration_source
		   (id, source_code, name, source_type)
		 values ($1, $2, 'Synthetic attempt test', 'MOCK_HOSPITAL')`,
		[
			sourceId,
			`TEST_${sourceId.replaceAll("-", "").slice(0, 16).toUpperCase()}`,
		],
	);
	await pool.query(
		`insert into respiratory.app_user
		   (id, identity_provider, external_subject, display_name)
		 values ($1, 'test', $2, 'Synthetic Attempt Tester')`,
		[userId, `subject-${userId}`],
	);
	await pool.query(
		`insert into respiratory.patient_reference
		   (id, integration_source_id, external_patient_id)
		 values ($1, $2, $3)`,
		[patientId, sourceId, `SYNTH-${patientId}`],
	);
	await pool.query(
		`insert into respiratory.test_order
		   (id, integration_source_id, patient_reference_id, ordered_by_user_id)
		 values ($1, $2, $3, $4)`,
		[orderId, sourceId, patientId, userId],
	);
	if (identityVerified) {
		await pool.query(
			`insert into respiratory.patient_identity_verification
			   (test_order_id, patient_reference_id, integration_source_id, verified_by_user_id, outcome, expires_at)
			 values ($1, $2, $3, $4, 'VERIFIED', now() + interval '15 minutes')`,
			[orderId, patientId, sourceId, userId],
		);
	}
	for (const sampleId of sampleIds) {
		await pool.query(
			`insert into respiratory.test_sample
			   (id, test_order_id, integration_source_id, sample_code, status)
			 values ($1, $2, $3, $4, 'VERIFIED')`,
			[sampleId, orderId, sourceId, `SAMPLE-${sampleId}`],
		);
	}
	await pool.query(
		`insert into respiratory.device
		   (id, device_code, device_type)
		 values ($1, $2, 'WOKWI_SIMULATOR')`,
		[
			deviceId,
			`SIM_${deviceId.replaceAll("-", "").slice(0, 16).toUpperCase()}`,
		],
	);
	return { deviceId, orderId, sampleIds, userId };
}

async function runningAttempt() {
	const data = await fixture();
	const repository = new PostgresAttemptRepository(pool);
	const attempt = await repository.createAttempt({
		orderId: data.orderId,
		sampleId: data.sampleIds[0] as string,
		actorUserId: data.userId,
		retryReason: null,
	});
	await repository.startAttempt({
		attemptId: attempt.id,
		deviceId: data.deviceId,
		actorUserId: data.userId,
		startedAt: new Date("2026-10-17T10:00:00Z"),
		deadlineAt: new Date("2026-10-17T10:15:00Z"),
	});
	return { ...data, attempt, repository };
}

suite("PostgreSQL attempt races", { concurrency: false }, () => {
	before(() => {
		pool = new Pool({ connectionString: databaseUrl, max: 6 });
	});

	after(async () => {
		await pool.end();
	});

	it("allows only one concurrent initial attempt", async () => {
		const data = await fixture();
		const repository = new PostgresAttemptRepository(pool);
		const results = await Promise.allSettled(
			data.sampleIds.map((sampleId) =>
				repository.createAttempt({
					orderId: data.orderId,
					sampleId,
					actorUserId: data.userId,
					retryReason: null,
				}),
			),
		);
		assert.equal(
			results.filter((result) => result.status === "fulfilled").length,
			1,
		);
		const rejected = results.find((result) => result.status === "rejected");
		assert.ok(rejected && rejected.status === "rejected");
		assert.ok(rejected.reason instanceof OrderWorkflowError);
		assert.equal(rejected.reason.code, "ATTEMPT_ALREADY_EXISTS");
	});

	it("requires current patient identity verification", async () => {
		const data = await fixture(1, false);
		await assert.rejects(
			new PostgresAttemptRepository(pool).createAttempt({
				orderId: data.orderId,
				sampleId: data.sampleIds[0] as string,
				actorUserId: data.userId,
				retryReason: null,
			}),
			(error: unknown) =>
				error instanceof OrderWorkflowError &&
				error.code === "IDENTITY_VERIFICATION_REQUIRED",
		);
	});

	it("claims one overdue attempt once and protects its terminal row", async () => {
		const data = await fixture();
		const attempts = new PostgresAttemptRepository(pool);
		const created = await attempts.createAttempt({
			orderId: data.orderId,
			sampleId: data.sampleIds[0] as string,
			actorUserId: data.userId,
			retryReason: null,
		});
		const startedAt = new Date("2026-10-17T10:00:00Z");
		await attempts.startAttempt({
			attemptId: created.id,
			deviceId: data.deviceId,
			actorUserId: data.userId,
			startedAt,
			deadlineAt: new Date("2026-10-17T10:15:00Z"),
		});

		const firstWorker = new PostgresAttemptTimeoutRepository(pool);
		const secondWorker = new PostgresAttemptTimeoutRepository(pool);
		const counts = await Promise.all([
			firstWorker.timeoutOverdue(new Date("2026-10-17T10:16:00Z"), 100),
			secondWorker.timeoutOverdue(new Date("2026-10-17T10:16:00Z"), 100),
		]);
		assert.equal(counts[0] + counts[1], 1);
		await assert.rejects(
			pool.query(
				"update respiratory.test_attempt set failure_reason = 'changed' where id = $1",
				[created.id],
			),
			(error: unknown) =>
				typeof error === "object" &&
				error !== null &&
				"code" in error &&
				error.code === "55000",
		);
	});

	it("keeps retry attempt numbers unique under concurrent requests", async () => {
		const data = await fixture(3);
		const repository = new PostgresAttemptRepository(pool);
		const initial = await repository.createAttempt({
			orderId: data.orderId,
			sampleId: data.sampleIds[0] as string,
			actorUserId: data.userId,
			retryReason: null,
		});
		await repository.startAttempt({
			attemptId: initial.id,
			deviceId: data.deviceId,
			actorUserId: data.userId,
			startedAt: new Date("2026-10-17T10:00:00Z"),
			deadlineAt: new Date("2026-10-17T10:15:00Z"),
		});
		await repository.failAttempt({
			attemptId: initial.id,
			actorUserId: data.userId,
			failureCode: "VERIFY_FAILURE",
			failureReason: "Synthetic verification failure",
			completedAt: new Date("2026-10-17T10:05:00Z"),
		});

		const results = await Promise.allSettled([
			repository.createAttempt({
				orderId: data.orderId,
				sampleId: data.sampleIds[1] as string,
				actorUserId: data.userId,
				retryReason: "retry one",
			}),
			repository.createAttempt({
				orderId: data.orderId,
				sampleId: data.sampleIds[2] as string,
				actorUserId: data.userId,
				retryReason: "retry two",
			}),
		]);

		assert.equal(
			results.filter((result) => result.status === "fulfilled").length,
			1,
		);
		const numbers = await pool.query<{ attempt_number: number }>(
			`select attempt_number from respiratory.test_attempt
			 where test_order_id = $1 order by attempt_number`,
			[data.orderId],
		);
		assert.deepEqual(
			numbers.rows.map((row) => row.attempt_number),
			[1, 2],
		);
	});

	it("rejects forbidden database state transitions", async () => {
		const data = await runningAttempt();
		await assert.rejects(
			pool.query(
				`update respiratory.test_attempt
				 set status = 'CREATED', device_id = null, started_by_user_id = null,
				     started_at = null, deadline_at = null, completed_at = null
				 where id = $1`,
				[data.attempt.id],
			),
			(error: unknown) =>
				typeof error === "object" &&
				error !== null &&
				"code" in error &&
				error.code === "55000",
		);
		await data.repository.failAttempt({
			attemptId: data.attempt.id,
			actorUserId: data.userId,
			failureCode: "VERIFY_CLEANUP",
			failureReason: "Finish the synthetic transition fixture",
			completedAt: new Date("2026-10-17T10:05:00Z"),
		});
	});

	it("does not restart a terminal attempt", async () => {
		const data = await runningAttempt();
		await data.repository.failAttempt({
			attemptId: data.attempt.id,
			actorUserId: data.userId,
			failureCode: "VERIFY_FAILURE",
			failureReason: "Synthetic verification failure",
			completedAt: new Date("2026-10-17T10:05:00Z"),
		});
		await assert.rejects(
			data.repository.startAttempt({
				attemptId: data.attempt.id,
				deviceId: data.deviceId,
				actorUserId: data.userId,
				startedAt: new Date("2026-10-17T10:06:00Z"),
				deadlineAt: new Date("2026-10-17T10:21:00Z"),
			}),
			(error: unknown) =>
				error instanceof OrderWorkflowError &&
				error.code === "ATTEMPT_STATE_CONFLICT",
		);
	});

	it("allows exactly one winner between timeout and successful completion", async () => {
		const data = await runningAttempt();
		const timeout = new PostgresAttemptTimeoutRepository(pool);
		const complete = async () => {
			const client = await pool.connect();
			try {
				await client.query("begin");
				const result = await client.query(
					`update respiratory.test_attempt
					 set status = 'COMPLETED', completed_at = $2
					 where id = $1 and status = 'RUNNING'
					 returning id`,
					[data.attempt.id, new Date("2026-10-17T10:14:00Z")],
				);
				await client.query("commit");
				return result.rowCount ?? 0;
			} catch (error) {
				await client.query("rollback");
				throw error;
			} finally {
				client.release();
			}
		};

		const [timedOut, completed] = await Promise.all([
			timeout.timeoutOverdue(new Date("2026-10-17T10:16:00Z"), 100),
			complete(),
		]);
		assert.equal(timedOut + completed, 1);
		const final = await pool.query<{ status: string }>(
			"select status from respiratory.test_attempt where id = $1",
			[data.attempt.id],
		);
		assert.ok(["TIMED_OUT", "COMPLETED"].includes(final.rows[0]?.status ?? ""));
	});

	it("allows exactly one winner across cancellation, timeout, and completion", async () => {
		const data = await runningAttempt();
		const timeout = new PostgresAttemptTimeoutRepository(pool);
		const complete = async () => {
			const result = await pool.query(
				`update respiratory.test_attempt
				 set status = 'COMPLETED', completed_at = $2
				 where id = $1 and status = 'RUNNING'
				 returning id`,
				[data.attempt.id, new Date("2026-10-17T10:14:00Z")],
			);
			return result.rowCount ?? 0;
		};
		const [cancelled, timedOut, completed] = await Promise.allSettled([
			data.repository.cancelAttempt({
				attemptId: data.attempt.id,
				actorUserId: data.userId,
				reason: "Synthetic concurrent cancellation",
				completedAt: new Date("2026-10-17T10:14:00Z"),
			}),
			timeout.timeoutOverdue(new Date("2026-10-17T10:16:00Z"), 100),
			complete(),
		]);
		const winners =
			(cancelled.status === "fulfilled" ? 1 : 0) +
			(timedOut.status === "fulfilled" ? timedOut.value : 0) +
			(completed.status === "fulfilled" ? completed.value : 0);
		assert.equal(winners, 1);
		const final = await pool.query<{ status: string }>(
			"select status from respiratory.test_attempt where id = $1",
			[data.attempt.id],
		);
		assert.ok(
			["CANCELLED", "TIMED_OUT", "COMPLETED"].includes(
				final.rows[0]?.status ?? "",
			),
		);
	});
});
