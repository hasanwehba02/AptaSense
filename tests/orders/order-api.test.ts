import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../../src/app.js";
import type { HumanAuthentication } from "../../src/modules/auth/human-authentication.js";
import { OrderService } from "../../src/modules/orders/order-service.js";
import type {
	OrderRecord,
	OrderStatus,
} from "../../src/modules/orders/order-service.js";
import {
	human,
	MemoryOrderRepository,
	SOURCE_CODE,
	SOURCE_ID,
} from "./test-support.js";

const OTHER_SOURCE_ID = "22222222-2222-4222-8222-222222222222";

function addOrder(
	repository: MemoryOrderRepository,
	input: {
		id: string;
		orderedAt: string;
		status?: OrderStatus;
		sourceId?: string;
		sourceCode?: string;
		orderedByUserId?: string | null;
	},
): OrderRecord {
	const order: OrderRecord = {
		id: input.id,
		integrationSourceId: input.sourceId ?? SOURCE_ID,
		integrationSourceCode: input.sourceCode ?? SOURCE_CODE,
		orderedByUserId:
			input.orderedByUserId === undefined
				? "doctor-user"
				: input.orderedByUserId,
		externalPatientId: `SYNTH-${input.id.slice(0, 8)}`,
		externalOrderId: null,
		panelType: "RESPIRATORY_8",
		priority: "ROUTINE",
		status: input.status ?? "REQUESTED",
		latestOutcome: null,
		version: 1,
		orderedAt: new Date(input.orderedAt),
		samples: [],
	};
	repository.orders.set(order.id, order);
	return order;
}

describe("order and sample API", () => {
	let app: FastifyInstance;
	let repository: MemoryOrderRepository;
	let identityOutcome: "verified" | "mismatch" | "unavailable" = "verified";

	beforeEach(async () => {
		repository = new MemoryOrderRepository();
		identityOutcome = "verified";
		const authentication: HumanAuthentication = {
			async authenticate(token) {
				if (token === "doctor") return human("DOCTOR");
				if (token === "doctor-peer")
					return {
						...human("DOCTOR"),
						userId: "doctor-peer-user",
					};
				if (token === "doctor-other") return human("DOCTOR", [OTHER_SOURCE_ID]);
				if (token === "operator") return human("TEST_OPERATOR");
				if (token === "operator-other")
					return human("TEST_OPERATOR", [OTHER_SOURCE_ID]);
				if (token === "admin") return human("ADMIN");
				throw new Error("invalid test token");
			},
		};
		const orders = new OrderService(
			repository,
			{
				forSource: () => ({
					async verifyPatient(externalPatientId) {
						return {
							status: "verified",
							patient: {
								externalPatientId,
								displayName: "Synthetic Patient",
								dateOfBirth: "1990-01-01",
								synthetic: true,
							},
						};
					},
					async verifyPatientIdentity(
						expectedExternalPatientId,
						submittedExternalPatientId,
						dateOfBirth,
					) {
						if (identityOutcome === "unavailable") {
							return {
								status: "unavailable" as const,
								reason: "timeout" as const,
							};
						}
						return identityOutcome === "verified" &&
							expectedExternalPatientId === submittedExternalPatientId &&
							dateOfBirth === "1990-01-01"
							? { status: "verified" as const }
							: { status: "mismatch" as const };
					},
				}),
			},
			"test-cursor-secret-at-least-32-bytes-long",
		);
		app = await buildApp({
			dependencies: {
				checkDatabase: async () => undefined,
				authenticateHuman: authentication,
				orders,
				patientIdentityVerificationValidityMinutes: 1,
			},
		});
	});

	afterEach(async () => {
		await app.close();
	});

	it("creates, replays, and retrieves an authorized order", async () => {
		const request = {
			method: "POST" as const,
			url: "/v1/orders",
			headers: {
				authorization: "Bearer doctor",
				"idempotency-key": "api-request-1",
			},
			payload: {
				sourceCode: SOURCE_CODE,
				externalPatientId: "SYNTH-0001",
			},
		};
		const created = await app.inject(request);
		const replay = await app.inject(request);
		assert.equal(created.statusCode, 201);
		assert.equal(replay.statusCode, 200);
		assert.equal(created.json().id, replay.json().id);

		const found = await app.inject({
			method: "GET",
			url: `/v1/orders/${created.json().id}`,
			headers: { authorization: "Bearer doctor" },
		});
		assert.equal(found.statusCode, 200);
		assert.equal(found.json().externalPatientId, "SYNTH-0001");
	});

	it("lists an empty authorized worklist without caching", async () => {
		const response = await app.inject({
			method: "GET",
			url: "/v1/orders",
			headers: { authorization: "Bearer doctor" },
		});
		assert.equal(response.statusCode, 200);
		assert.equal(response.headers["cache-control"], "private, no-store");
		assert.deepEqual(response.json(), { items: [], nextCursor: null });
	});

	it("isolates same-source doctors, legacy orders, direct IDs, and idempotency replays", async () => {
		const own = addOrder(repository, {
			id: "00000000-0000-4000-8000-000000000101",
			orderedAt: "2026-10-10T00:00:00.000Z",
		});
		const peer = addOrder(repository, {
			id: "00000000-0000-4000-8000-000000000102",
			orderedAt: "2026-10-11T00:00:00.000Z",
			orderedByUserId: "doctor-peer-user",
		});
		const legacy = addOrder(repository, {
			id: "00000000-0000-4000-8000-000000000103",
			orderedAt: "2026-10-12T00:00:00.000Z",
			orderedByUserId: null,
		});
		repository.resultAvailability.set(own.id, "CURRENT");
		repository.resultAvailability.set(peer.id, "CURRENT");

		const worklist = await app.inject({
			method: "GET",
			url: "/v1/orders?status=REQUESTED&limit=1",
			headers: { authorization: "Bearer doctor" },
		});
		assert.equal(worklist.statusCode, 200);
		assert.deepEqual(
			worklist.json().items.map((item: { id: string }) => item.id),
			[own.id],
		);
		assert.equal(worklist.json().items[0].resultAvailability, "CURRENT");
		assert.equal(worklist.json().nextCursor, null);

		for (const url of [
			`/v1/orders/${peer.id}`,
			`/v1/orders/${legacy.id}`,
			`/v1/orders/${peer.id}/attempts`,
			`/v1/orders/${peer.id}/results`,
		]) {
			const denied = await app.inject({
				method: "GET",
				url,
				headers: { authorization: "Bearer doctor" },
			});
			assert.equal(denied.statusCode, 404);
		}
		const deniedCancel = await app.inject({
			method: "POST",
			url: `/v1/orders/${peer.id}/cancel`,
			headers: { authorization: "Bearer doctor" },
			payload: { reason: "Not mine" },
		});
		assert.equal(deniedCancel.statusCode, 404);
		const deniedClose = await app.inject({
			method: "POST",
			url: `/v1/orders/${peer.id}/close`,
			headers: { authorization: "Bearer doctor" },
			payload: { reason: "Not mine" },
		});
		assert.equal(deniedClose.statusCode, 404);

		const admin = await app.inject({
			method: "GET",
			url: "/v1/orders",
			headers: { authorization: "Bearer admin" },
		});
		assert.equal(admin.statusCode, 200);
		assert.equal(admin.json().items.length, 3);

		const create = (token: string) =>
			app.inject({
				method: "POST",
				url: "/v1/orders",
				headers: {
					authorization: `Bearer ${token}`,
					"idempotency-key": "same-key-different-doctor",
				},
				payload: { sourceCode: SOURCE_CODE, externalPatientId: "SYNTH-0001" },
			});
		const first = await create("doctor");
		const second = await create("doctor-peer");
		assert.equal(first.statusCode, 201);
		assert.equal(second.statusCode, 201);
		assert.notEqual(first.json().id, second.json().id);
	});

	it("filters statuses and inclusive/exclusive order dates", async () => {
		addOrder(repository, {
			id: "00000000-0000-4000-8000-000000000001",
			orderedAt: "2026-10-01T00:00:00.000Z",
		});
		addOrder(repository, {
			id: "00000000-0000-4000-8000-000000000002",
			orderedAt: "2026-10-02T00:00:00.000Z",
			status: "IN_PROGRESS",
		});
		addOrder(repository, {
			id: "00000000-0000-4000-8000-000000000003",
			orderedAt: "2026-10-03T00:00:00.000Z",
		});
		const response = await app.inject({
			method: "GET",
			url: "/v1/orders?status=REQUESTED&orderedFrom=2026-10-01T00%3A00%3A00.000Z&orderedBefore=2026-10-03T00%3A00%3A00.000Z",
			headers: { authorization: "Bearer doctor" },
		});
		assert.equal(response.statusCode, 200);
		assert.deepEqual(
			response.json().items.map((item: { id: string }) => item.id),
			["00000000-0000-4000-8000-000000000001"],
		);
	});

	it("uses signed deterministic cursors across identical timestamps and status changes", async () => {
		const timestamp = "2026-10-04T00:00:00.000Z";
		for (const suffix of ["003", "002", "001"]) {
			addOrder(repository, {
				id: `00000000-0000-4000-8000-000000000${suffix}`,
				orderedAt: timestamp,
			});
		}
		const first = await app.inject({
			method: "GET",
			url: "/v1/orders?status=REQUESTED&limit=1",
			headers: { authorization: "Bearer doctor" },
		});
		assert.equal(first.statusCode, 200);
		assert.equal(
			first.json().items[0].id,
			"00000000-0000-4000-8000-000000000003",
		);
		const cursor = first.json().nextCursor as string;
		const changing = repository.orders.get(
			"00000000-0000-4000-8000-000000000002",
		);
		assert.ok(changing);
		changing.status = "IN_PROGRESS";
		addOrder(repository, {
			id: "ffffffff-ffff-4fff-8fff-ffffffffffff",
			orderedAt: "2026-10-05T00:00:00.000Z",
		});
		const second = await app.inject({
			method: "GET",
			url: `/v1/orders?status=REQUESTED&limit=1&cursor=${encodeURIComponent(cursor)}`,
			headers: { authorization: "Bearer doctor" },
		});
		assert.equal(second.statusCode, 200);
		assert.deepEqual(
			second.json().items.map((item: { id: string }) => item.id),
			["00000000-0000-4000-8000-000000000001"],
		);

		const tampered = `${cursor.slice(0, -1)}${cursor.endsWith("A") ? "B" : "A"}`;
		for (const url of [
			`/v1/orders?status=REQUESTED&limit=1&cursor=${encodeURIComponent(tampered)}`,
			`/v1/orders?status=IN_PROGRESS&limit=1&cursor=${encodeURIComponent(cursor)}`,
		]) {
			const invalid = await app.inject({
				method: "GET",
				url,
				headers: { authorization: "Bearer doctor" },
			});
			assert.equal(invalid.statusCode, 400);
			assert.equal(invalid.json().code, "INVALID_CURSOR");
			assert.equal(JSON.stringify(invalid.json()).includes("select"), false);
		}
		const incompatibleScope = await app.inject({
			method: "GET",
			url: `/v1/orders?status=REQUESTED&limit=1&cursor=${encodeURIComponent(cursor)}`,
			headers: { authorization: "Bearer doctor-other" },
		});
		assert.equal(incompatibleScope.statusCode, 400);
		assert.equal(incompatibleScope.json().code, "INVALID_CURSOR");
	});

	it("isolates sources, enforces roles, and reports result availability", async () => {
		const visible = addOrder(repository, {
			id: "00000000-0000-4000-8000-000000000010",
			orderedAt: "2026-10-06T00:00:00.000Z",
		});
		repository.resultAvailability.set(visible.id, "CURRENT");
		addOrder(repository, {
			id: "00000000-0000-4000-8000-000000000011",
			orderedAt: "2026-10-07T00:00:00.000Z",
			sourceId: OTHER_SOURCE_ID,
			sourceCode: "OTHER_HOSPITAL",
		});

		for (const token of ["doctor", "admin"]) {
			const allowed = await app.inject({
				method: "GET",
				url: "/v1/orders",
				headers: { authorization: `Bearer ${token}` },
			});
			assert.equal(allowed.statusCode, 200);
			assert.equal(allowed.json().items.length, 1);
			assert.equal(allowed.json().items[0].resultAvailability, "CURRENT");
			assert.equal("integrationSourceId" in allowed.json().items[0], false);
			assert.equal("samples" in allowed.json().items[0], false);
		}

		const operator = await app.inject({
			method: "GET",
			url: "/v1/orders",
			headers: { authorization: "Bearer operator" },
		});
		assert.equal(operator.statusCode, 403);
		const reader = await app.inject({
			method: "GET",
			url: "/v1/orders",
			headers: { authorization: "Device reader-secret" },
		});
		assert.equal(reader.statusCode, 401);
	});

	it("registers and verifies a sample with operator authorization", async () => {
		const created = await app.inject({
			method: "POST",
			url: "/v1/orders",
			headers: {
				authorization: "Bearer doctor",
				"idempotency-key": "api-request-2",
			},
			payload: { sourceCode: SOURCE_CODE, externalPatientId: "SYNTH-0001" },
		});
		const orderId = created.json().id;
		const registered = await app.inject({
			method: "POST",
			url: `/v1/orders/${orderId}/samples`,
			headers: { authorization: "Bearer operator" },
			payload: { sampleCode: "SAMPLE-API-1" },
		});
		assert.equal(registered.statusCode, 201);
		assert.equal(registered.json().status, "REGISTERED");

		const verified = await app.inject({
			method: "POST",
			url: `/v1/orders/${orderId}/samples/${registered.json().id}/verify`,
			headers: { authorization: "Bearer operator" },
		});
		assert.equal(verified.statusCode, 200);
		assert.equal(verified.json().status, "VERIFIED");
	});

	it("verifies two patient identifiers without storing them", async () => {
		const order = addOrder(repository, {
			id: "00000000-0000-4000-8000-000000000021",
			orderedAt: "2026-10-08T00:00:00.000Z",
		});
		order.externalPatientId = "SYNTH-0001";
		const response = await app.inject({
			method: "POST",
			url: `/v1/orders/${order.id}/patient-identity-verifications`,
			headers: { authorization: "Bearer operator" },
			payload: { patientIdentifier: "SYNTH-0001", dateOfBirth: "1990-01-01" },
		});
		assert.equal(response.statusCode, 201);
		assert.deepEqual(Object.keys(response.json()).sort(), [
			"expiresAt",
			"status",
			"verifiedAt",
		]);
		assert.equal(
			repository.identityVerifications[0]?.operatorUserId,
			"test_operator-user",
		);
		assert.equal(
			new Date(response.json().expiresAt).getTime() -
				new Date(response.json().verifiedAt).getTime(),
			60_000,
		);
		assert.equal(
			JSON.stringify(repository.events).includes("SYNTH-0001"),
			false,
		);
	});

	it("rejects bad identity pairs, unauthorized sources, invalid bodies, and outages safely", async () => {
		const order = addOrder(repository, {
			id: "00000000-0000-4000-8000-000000000022",
			orderedAt: "2026-10-08T00:00:00.000Z",
		});
		order.externalPatientId = "SYNTH-0001";
		const request = (token: string, payload: object) =>
			app.inject({
				method: "POST",
				url: `/v1/orders/${order.id}/patient-identity-verifications`,
				headers: { authorization: `Bearer ${token}` },
				payload,
			});
		const mismatch = await request("operator", {
			patientIdentifier: "SYNTH-0002",
			dateOfBirth: "1990-01-01",
		});
		assert.equal(mismatch.statusCode, 422);
		assert.equal(mismatch.json().code, "IDENTITY_VERIFICATION_FAILED");
		assert.equal(mismatch.body.includes("SYNTH-0002"), false);
		assert.equal(
			(
				await request("doctor", {
					patientIdentifier: "SYNTH-0001",
					dateOfBirth: "1990-01-01",
				})
			).statusCode,
			404,
		);
		assert.equal(
			(
				await request("operator", {
					patientIdentifier: "bad",
					dateOfBirth: "1990-01-01",
				})
			).statusCode,
			400,
		);
		assert.equal(
			(await request("operator", { patientIdentifier: "SYNTH-0001" }))
				.statusCode,
			400,
		);
		assert.equal(
			(
				await request("operator-other", {
					patientIdentifier: "SYNTH-0001",
					dateOfBirth: "1990-01-01",
				})
			).statusCode,
			404,
		);
		identityOutcome = "unavailable";
		const unavailable = await request("operator", {
			patientIdentifier: "SYNTH-0001",
			dateOfBirth: "1990-01-01",
		});
		assert.equal(unavailable.statusCode, 503);
		assert.equal(
			repository.identityVerifications.filter(
				(item) => item.outcome === "MISMATCH",
			).length,
			1,
		);
	});

	it("rate limits the sixth incorrect verification", async () => {
		const order = addOrder(repository, {
			id: "00000000-0000-4000-8000-000000000023",
			orderedAt: "2026-10-08T00:00:00.000Z",
		});
		order.externalPatientId = "SYNTH-0001";
		const attempts = await Promise.all(
			Array.from({ length: 6 }, () =>
				app.inject({
					method: "POST",
					url: `/v1/orders/${order.id}/patient-identity-verifications`,
					headers: { authorization: "Bearer operator" },
					payload: {
						patientIdentifier: "SYNTH-0002",
						dateOfBirth: "1990-01-01",
					},
				}),
			),
		);
		assert.equal(
			attempts.filter((response) => response.statusCode === 422).length,
			5,
		);
		assert.equal(
			attempts.filter((response) => response.statusCode === 429).length,
			1,
		);
	});

	it("rejects missing auth, wrong roles, malformed bodies, and idempotency conflicts", async () => {
		const missingAuth = await app.inject({
			method: "GET",
			url: `/v1/orders/${crypto.randomUUID()}`,
		});
		assert.equal(missingAuth.statusCode, 401);

		const wrongRole = await app.inject({
			method: "POST",
			url: "/v1/orders",
			headers: {
				authorization: "Bearer operator",
				"idempotency-key": "api-request-3",
			},
			payload: { sourceCode: SOURCE_CODE, externalPatientId: "SYNTH-0001" },
		});
		assert.equal(wrongRole.statusCode, 403);

		const malformed = await app.inject({
			method: "POST",
			url: "/v1/orders",
			headers: {
				authorization: "Bearer doctor",
				"idempotency-key": "api-request-4",
			},
			payload: { sourceCode: "bad", externalPatientId: "" },
		});
		assert.equal(malformed.statusCode, 400);

		const valid = {
			method: "POST" as const,
			url: "/v1/orders",
			headers: {
				authorization: "Bearer doctor",
				"idempotency-key": "api-request-5",
			},
			payload: { sourceCode: SOURCE_CODE, externalPatientId: "SYNTH-0001" },
		};
		await app.inject(valid);
		const conflict = await app.inject({
			...valid,
			payload: { ...valid.payload, externalPatientId: "SYNTH-0002" },
		});
		assert.equal(conflict.statusCode, 409);
		assert.equal(conflict.json().code, "IDEMPOTENCY_CONFLICT");
	});
});
