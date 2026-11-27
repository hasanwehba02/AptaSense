import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { Pool } from "pg";
import { PostgresAttemptRepository } from "../../src/adapters/attempts/postgres-attempt-repository.js";
import { PostgresDeviceCredentialRepository } from "../../src/adapters/auth/postgres-device-credential-repository.js";
import { PostgresReaderIngestionRepository } from "../../src/adapters/ingestion/postgres-reader-ingestion-repository.js";
import { PostgresOrderRepository } from "../../src/adapters/orders/postgres-order-repository.js";
import { PostgresProcessingRepository } from "../../src/adapters/processing/postgres-processing-repository.js";
import { PostgresResultRepository } from "../../src/adapters/results/postgres-result-repository.js";
import { PostgresStationRepository } from "../../src/adapters/station/postgres-station-repository.js";
import { buildApp } from "../../src/app.js";
import { AttemptService } from "../../src/modules/attempts/attempt-service.js";
import { DeviceCredentialService } from "../../src/modules/auth/device-credentials.js";
import type {
	HumanPrincipal,
	HumanRole,
} from "../../src/modules/auth/principal.js";
import {
	ReaderIngestionService,
	TARGET_CODES,
} from "../../src/modules/ingestion/reader-ingestion.js";
import { OrderService } from "../../src/modules/orders/order-service.js";
import { ProcessingService } from "../../src/modules/processing/processing-service.js";
import { ResultService } from "../../src/modules/results/result-service.js";
import { StationService } from "../../src/modules/station/station-service.js";
import { createPostgresDependency } from "../../src/platform/postgres.js";

const databaseUrl = process.env.TEST_DATABASE_URL;
const suite =
	databaseUrl && process.env.TEST_DATABASE_ALLOW_WRITES === "true"
		? describe
		: describe.skip;
let pool: Pool;

suite("PostgreSQL full workflow and connection recovery", {
	concurrency: false,
}, () => {
	before(() => {
		pool = new Pool({ connectionString: databaseUrl, max: 8 });
	});
	after(async () => {
		await pool.end();
	});

	it("runs doctor order through reader result and matches published contracts", async (test) => {
		const source = await pool.query<{ id: string }>(
			"select id from respiratory.integration_source where source_code = 'MOCK_HOSPITAL_DEMO'",
		);
		const sourceId = source.rows[0]?.id;
		assert.ok(sourceId);
		const branchCode = `BRANCH_${randomUUID().replaceAll("-", "").toUpperCase()}`;
		const secondBranch = await pool.query<{ id: string }>(
			"insert into respiratory.integration_source (source_code, name, source_type) values ($1, 'Second hospital branch', 'MOCK_HOSPITAL') returning id",
			[branchCode],
		);
		const secondBranchId = secondBranch.rows[0]?.id;
		assert.ok(secondBranchId);
		const users = {
			doctor: randomUUID(),
			operator: randomUUID(),
			admin: randomUUID(),
		};
		for (const [role, id] of Object.entries(users)) {
			await pool.query(
				`insert into respiratory.app_user (id, identity_provider, external_subject, display_name)
				 values ($1, 'test', $2, $3)`,
				[id, `e2e-${id}`, `Synthetic ${role}`],
			);
		}
		const principal = (role: HumanRole): HumanPrincipal => ({
			type: "human",
			userId:
				role === "TEST_OPERATOR"
					? users.operator
					: users[role.toLowerCase() as "doctor" | "admin"],
			externalSubject: role.toLowerCase(),
			roles: new Set([role]),
			integrationSourceIds: new Set([sourceId, secondBranchId]),
		});
		const deviceCredentials = new DeviceCredentialService(
			new PostgresDeviceCredentialRepository(pool),
		);
		const app = await buildApp({
			dependencies: {
				checkDatabase: async () => {
					await pool.query("select 1");
				},
				authenticateHuman: {
					authenticate: async (token) =>
						principal(
							token === "operator"
								? "TEST_OPERATOR"
								: (token.toUpperCase() as HumanRole),
						),
				},
				orders: new OrderService(
					new PostgresOrderRepository(pool),
					{
						forSource: () => ({
							verifyPatient: async (externalPatientId) => ({
								status: "verified" as const,
								patient: {
									externalPatientId,
									displayName: "Synthetic Patient",
									dateOfBirth: "1990-01-01",
									synthetic: true as const,
								},
							}),
							verifyPatientIdentity: async () => ({
								status: "verified" as const,
							}),
						}),
					},
					"test-cursor-secret-at-least-32-bytes-long",
				),
				attempts: new AttemptService(
					new PostgresAttemptRepository(pool),
					deviceCredentials,
					15,
				),
				authenticateDevice: deviceCredentials,
				reader: new ReaderIngestionService(
					new PostgresReaderIngestionRepository(pool),
				),
				processing: new ProcessingService(
					new PostgresProcessingRepository(pool),
				),
				results: new ResultService(new PostgresResultRepository(pool)),
				station: new StationService(
					new PostgresStationRepository(pool),
					"test-cursor-secret-at-least-32-bytes-long",
				),
			},
		});
		test.after(async () => app.close());
		const headers = (token: string) => ({ authorization: `Bearer ${token}` });
		const identity = {
			sourceCode: "MOCK_HOSPITAL_DEMO",
			tcNumber: "00000000001",
			dateOfBirth: "1990-01-01",
		};
		const intakeRequest = {
			method: "POST",
			url: "/v1/patients/intake",
			headers: headers("doctor"),
			payload: identity,
		} as const;
		const [intake, concurrentIntake] = await Promise.all([
			app.inject(intakeRequest),
			app.inject(intakeRequest),
		]);
		assert.equal(intake.statusCode, 200);
		assert.deepEqual(concurrentIntake.json(), intake.json());
		const patientIdentifier: string = intake.json().patientId;
		assert.match(patientIdentifier, /^P-\d{4,}$/);
		assert.deepEqual(intake.json().history, []);
		assert.equal(
			(await app.inject({ ...intakeRequest, headers: headers("operator") }))
				.statusCode,
			403,
		);
		assert.equal(
			(
				await app.inject({
					...intakeRequest,
					payload: { ...identity, dateOfBirth: "1990-01-02" },
				})
			).statusCode,
			422,
		);
		const orderRequest = {
			method: "POST",
			url: "/v1/orders",
			headers: {
				...headers("doctor"),
				"idempotency-key": `e2e-${randomUUID()}`,
			},
			payload: {
				...identity,
				externalPatientId: patientIdentifier,
			},
		} as const;
		const mismatch = await app.inject({
			...orderRequest,
			payload: { ...orderRequest.payload, dateOfBirth: "1990-01-02" },
		});
		assert.equal(mismatch.statusCode, 422);
		assert.equal(mismatch.json().code, "PATIENT_IDENTITY_MISMATCH");
		const created = await app.inject(orderRequest);
		const replay = await app.inject(orderRequest);
		assert.equal(created.statusCode, 201);
		assert.match(created.json().testId, /^T-\d{4,}$/);
		assert.equal(replay.statusCode, 200);
		assert.equal(replay.json().id, created.json().id);
		assert.equal(replay.json().testId, created.json().testId);
		const orderId = created.json().id;
		const returningPatient = await app.inject(intakeRequest);
		assert.equal(returningPatient.json().patientId, patientIdentifier);
		assert.equal(
			returningPatient.json().history[0].testId,
			created.json().testId,
		);
		assert.equal(returningPatient.json().history[0].id, orderId);
		const otherBranch = await app.inject({
			...intakeRequest,
			payload: { ...identity, sourceCode: branchCode },
		});
		assert.equal(otherBranch.statusCode, 200);
		assert.equal(otherBranch.json().patientId, patientIdentifier);
		assert.deepEqual(otherBranch.json().history, []);
		const repeatTest = await app.inject({
			...orderRequest,
			headers: { ...orderRequest.headers, "idempotency-key": randomUUID() },
		});
		assert.equal(repeatTest.statusCode, 201);
		assert.equal(
			BigInt(repeatTest.json().testId.slice(2)),
			BigInt(created.json().testId.slice(2)) + 1n,
		);
		const stationQueue = await app.inject({
			method: "GET",
			url: "/v1/station/orders",
			headers: headers("operator"),
		});
		assert.equal(stationQueue.statusCode, 200);
		const stationOrder = stationQueue
			.json()
			.items.find((item: { id: string }) => item.id === orderId);
		assert.ok(stationOrder);
		assert.equal("externalPatientId" in stationOrder, false);
		assert.equal(
			(
				await app.inject({
					method: "POST",
					url: `/v1/orders/${orderId}/patient-identity-verifications`,
					headers: headers("operator"),
					payload: {
						patientIdentifier,
						tcNumber: identity.tcNumber,
						dateOfBirth: identity.dateOfBirth,
					},
				})
			).statusCode,
			201,
		);
		const sample = await app.inject({
			method: "POST",
			url: `/v1/orders/${orderId}/samples`,
			headers: headers("operator"),
			payload: { sampleCode: `SAMPLE-${randomUUID()}` },
		});
		assert.equal(sample.statusCode, 201);
		assert.equal(
			(
				await app.inject({
					method: "POST",
					url: `/v1/orders/${orderId}/samples/${sample.json().id}/verify`,
					headers: headers("operator"),
				})
			).statusCode,
			200,
		);
		const device = await app.inject({
			method: "POST",
			url: "/v1/devices",
			headers: headers("admin"),
			payload: {
				deviceCode: `SIM_${randomUUID().replaceAll("-", "").slice(0, 16).toUpperCase()}`,
				deviceType: "WOKWI_SIMULATOR",
			},
		});
		assert.equal(device.statusCode, 201);
		const attempt = await app.inject({
			method: "POST",
			url: `/v1/orders/${orderId}/attempts`,
			headers: headers("operator"),
			payload: { sampleId: sample.json().id },
		});
		assert.equal(attempt.statusCode, 201);
		const stationAttempt = await app.inject({
			method: "GET",
			url: `/v1/station/attempts/${attempt.json().id}`,
			headers: headers("operator"),
		});
		assert.equal(stationAttempt.statusCode, 200);
		assert.equal(stationAttempt.json().sample.orderId, orderId);
		assert.equal(
			(
				await app.inject({
					method: "POST",
					url: `/v1/attempts/${attempt.json().id}/start`,
					headers: headers("operator"),
					payload: { deviceId: device.json().device.id },
				})
			).statusCode,
			200,
		);
		const reader = await app.inject({
			method: "POST",
			url: "/v1/reader/messages",
			headers: { authorization: `Device ${device.json().credential.key}` },
			payload: {
				messageId: randomUUID(),
				attemptId: attempt.json().id,
				channels: TARGET_CODES.map((targetCode, index) => ({
					targetCode,
					value: index < 2 ? 75 : 10,
				})),
			},
		});
		assert.equal(reader.statusCode, 202);
		const stationNotesUrl = `/v1/station/orders/${orderId}/notes`;
		const doctorNote = await app.inject({
			method: "POST",
			url: `/v1/orders/${orderId}/notes`,
			headers: headers("doctor"),
			payload: { text: "Doctor follow-up" },
		});
		assert.equal(doctorNote.statusCode, 201);
		const handoff = await app.inject({
			method: "POST",
			url: `/v1/orders/${orderId}/notes`,
			headers: headers("doctor"),
			payload: { text: "Doctor handoff", shareWithStation: true },
		});
		assert.equal(handoff.statusCode, 201);
		assert.equal(handoff.json().sharedWithStation, true);
		const stationNote = await app.inject({
			method: "POST",
			url: stationNotesUrl,
			headers: headers("operator"),
			payload: { text: "Station handoff" },
		});
		assert.equal(stationNote.statusCode, 201);
		const stationNotes = await app.inject({
			method: "GET",
			url: stationNotesUrl,
			headers: headers("operator"),
		});
		assert.equal(stationNotes.statusCode, 200);
		assert.deepEqual(stationNotes.json(), [handoff.json(), stationNote.json()]);
		const result = await app.inject({
			method: "GET",
			url: `/v1/orders/${orderId}/results`,
			headers: headers("doctor"),
		});
		assert.equal(result.statusCode, 200);
		assert.deepEqual(result.json().notes, [
			doctorNote.json(),
			handoff.json(),
			stationNote.json(),
		]);
		assert.equal(result.json().attempts[0].runs[0].targets.length, 8);
		assert.equal(
			result
				.json()
				.attempts[0].runs[0].targets.filter(
					(target: { classification: string }) =>
						target.classification === "POSITIVE",
				).length,
			2,
		);
		const currentWorklist = await app.inject({
			method: "GET",
			url: "/v1/orders?limit=100",
			headers: headers("doctor"),
		});
		assert.equal(currentWorklist.statusCode, 200);
		assert.equal(
			currentWorklist
				.json()
				.items.find((item: { id: string }) => item.id === orderId)
				?.resultAvailability,
			"CURRENT",
		);
		const voided = await app.inject({
			method: "POST",
			url: `/v1/processing-runs/${result.json().currentRunId}/void`,
			headers: headers("doctor"),
			payload: { reason: "Synthetic worklist availability verification" },
		});
		assert.equal(voided.statusCode, 204);
		const historicalWorklist = await app.inject({
			method: "GET",
			url: "/v1/orders?limit=100",
			headers: headers("doctor"),
		});
		assert.equal(
			historicalWorklist
				.json()
				.items.find((item: { id: string }) => item.id === orderId)
				?.resultAvailability,
			"HISTORICAL_ONLY",
		);
		const openapi = (
			await app.inject({ method: "GET", url: "/openapi.json" })
		).json();
		for (const [path, method, status] of [
			["/v1/orders", "get", "200"],
			["/v1/orders", "post", "201"],
			["/v1/orders/{orderId}/samples", "post", "201"],
			["/v1/station/orders", "get", "200"],
			["/v1/station/orders/{orderId}", "get", "200"],
			["/v1/station/attempts/{attemptId}", "get", "200"],
			["/v1/reader/messages", "post", "202"],
			["/v1/orders/{orderId}/results", "get", "200"],
		] as const)
			assert.ok(openapi.paths[path]?.[method]?.responses?.[status]);
	});

	it("bounds unavailable connections and reconnects after termination", async () => {
		const unavailable = createPostgresDependency(
			"postgresql://invalid:invalid@127.0.0.1:5434/invalid",
			100,
		);
		const started = Date.now();
		await assert.rejects(unavailable.check());
		assert.ok(Date.now() - started < 2_000);
		await unavailable.close();

		const dependency = createPostgresDependency(databaseUrl as string, 500);
		const client = await dependency.pool.connect();
		const backend = await client.query<{ pid: number }>(
			"select pg_backend_pid() as pid",
		);
		const disconnected = new Promise<void>((resolve) =>
			client.once("error", () => resolve()),
		);
		await pool.query("select pg_terminate_backend($1)", [backend.rows[0]?.pid]);
		await disconnected;
		client.release(true);
		await dependency.check();
		await dependency.close();
	});
});
