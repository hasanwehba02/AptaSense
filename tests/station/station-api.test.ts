import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../../src/app.js";
import type { HumanAuthentication } from "../../src/modules/auth/human-authentication.js";
import type {
	OrderRecord,
	OrderStatus,
} from "../../src/modules/orders/order-service.js";
import { OrderService } from "../../src/modules/orders/order-service.js";
import {
	StationService,
	type StationAttemptDetail,
	type StationOrderDetail,
	type StationOrderQuery,
	type StationOrderSummary,
	type StationRepository,
} from "../../src/modules/station/station-service.js";
import {
	human,
	MemoryOrderRepository,
	SOURCE_CODE,
	SOURCE_ID,
} from "../orders/test-support.js";

const OTHER_SOURCE_ID = "22222222-2222-4222-8222-222222222222";

function sampleStatus(order: OrderRecord) {
	const count = (status: string) =>
		order.samples.filter((sample) => sample.status === status).length;
	return {
		total: order.samples.length,
		registered: count("REGISTERED"),
		verified: count("VERIFIED"),
		rejected: count("REJECTED"),
		consumed: count("CONSUMED"),
		discarded: count("DISCARDED"),
	};
}

function summary(order: OrderRecord): StationOrderSummary {
	return {
		id: order.id,
		integrationSourceCode: order.integrationSourceCode,
		externalOrderId: order.externalOrderId,
		priority: order.priority,
		status: order.status,
		version: order.version,
		orderedAt: order.orderedAt,
		updatedAt: order.orderedAt,
		sampleStatus: sampleStatus(order),
		activeAttempt: null,
	};
}

class MemoryStationRepository implements StationRepository {
	readonly attempts = new Map<string, StationAttemptDetail>();

	constructor(private readonly orders: MemoryOrderRepository) {}

	async listOrders(input: StationOrderQuery): Promise<StationOrderSummary[]> {
		return [...this.orders.orders.values()]
			.filter(
				(order) =>
					input.integrationSourceIds.includes(order.integrationSourceId) &&
					(input.sourceCode === null ||
						order.integrationSourceCode === input.sourceCode) &&
					input.statuses.includes(order.status) &&
					(input.orderedFrom === null ||
						order.orderedAt >= input.orderedFrom) &&
					(input.orderedBefore === null ||
						order.orderedAt < input.orderedBefore) &&
					(input.after === null ||
						order.orderedAt < input.after.orderedAt ||
						(order.orderedAt.getTime() === input.after.orderedAt.getTime() &&
							order.id < input.after.id)),
			)
			.sort(
				(left, right) =>
					right.orderedAt.getTime() - left.orderedAt.getTime() ||
					(right.id > left.id ? 1 : right.id < left.id ? -1 : 0),
			)
			.slice(0, input.limit)
			.map(summary);
	}

	async findOrder(
		orderId: string,
		integrationSourceIds: readonly string[],
	): Promise<StationOrderDetail | null> {
		const order = this.orders.orders.get(orderId);
		if (!order || !integrationSourceIds.includes(order.integrationSourceId)) {
			return null;
		}
		return {
			...summary(order),
			panelType: order.panelType,
			samples: order.samples,
			attempts: [...this.attempts.values()].filter(
				(attempt) => attempt.orderId === order.id,
			),
		};
	}

	async findAttempt(
		attemptId: string,
		integrationSourceIds: readonly string[],
	): Promise<StationAttemptDetail | null> {
		const attempt = this.attempts.get(attemptId);
		const order = attempt && this.orders.orders.get(attempt.orderId);
		return attempt &&
			order &&
			integrationSourceIds.includes(order.integrationSourceId)
			? attempt
			: null;
	}
}

function addOrder(
	repository: MemoryOrderRepository,
	id: string,
	orderedAt: string,
	status: OrderStatus = "REQUESTED",
	sourceId = SOURCE_ID,
): OrderRecord {
	const order: OrderRecord = {
		id,
		integrationSourceId: sourceId,
		integrationSourceCode:
			sourceId === SOURCE_ID ? SOURCE_CODE : "OTHER_HOSPITAL",
		orderedByUserId: "doctor-user",
		externalPatientId: `PRIVATE-${id}`,
		externalOrderId: `ORDER-${id.slice(-3)}`,
		panelType: "RESPIRATORY_8",
		priority: "ROUTINE",
		status,
		latestOutcome: null,
		version: 1,
		orderedAt: new Date(orderedAt),
		samples: [],
	};
	repository.orders.set(id, order);
	return order;
}

describe("testing-station read API", () => {
	let app: FastifyInstance;
	let orders: MemoryOrderRepository;
	let station: MemoryStationRepository;

	beforeEach(async () => {
		orders = new MemoryOrderRepository();
		station = new MemoryStationRepository(orders);
		const authentication: HumanAuthentication = {
			async authenticate(token) {
				if (token === "operator") return human("TEST_OPERATOR");
				if (token === "operator-other")
					return human("TEST_OPERATOR", [OTHER_SOURCE_ID]);
				if (token === "admin") return human("ADMIN");
				if (token === "doctor") return human("DOCTOR");
				throw new Error("invalid test token");
			},
		};
		app = await buildApp({
			dependencies: {
				checkDatabase: async () => undefined,
				authenticateHuman: authentication,
				orders: new OrderService(
					orders,
					{ forSource: () => null },
					"test-cursor-secret-at-least-32-bytes-long",
				),
				station: new StationService(
					station,
					"test-cursor-secret-at-least-32-bytes-long",
				),
			},
		});
	});

	afterEach(async () => app.close());

	it("returns an empty private queue and defaults to requested/in-progress", async () => {
		addOrder(
			orders,
			"00000000-0000-4000-8000-000000000001",
			"2026-10-01T00:00:00.000Z",
			"COMPLETED",
		);
		const response = await app.inject({
			method: "GET",
			url: "/v1/station/orders",
			headers: { authorization: "Bearer operator" },
		});
		assert.equal(response.statusCode, 200);
		assert.equal(response.headers["cache-control"], "private, no-store");
		assert.deepEqual(response.json(), { items: [], nextCursor: null });
		const all = await app.inject({
			method: "GET",
			url: "/v1/station/orders?status=ALL",
			headers: { authorization: "Bearer operator" },
		});
		assert.equal(all.statusCode, 200);
		assert.deepEqual(
			all.json().items.map((item: { status: string }) => item.status),
			["COMPLETED"],
		);
	});

	it("filters by status, source, and inclusive/exclusive dates", async () => {
		addOrder(
			orders,
			"00000000-0000-4000-8000-000000000001",
			"2026-10-01T00:00:00.000Z",
		);
		addOrder(
			orders,
			"00000000-0000-4000-8000-000000000002",
			"2026-10-02T00:00:00.000Z",
			"FAILED",
		);
		addOrder(
			orders,
			"00000000-0000-4000-8000-000000000003",
			"2026-10-03T00:00:00.000Z",
			"FAILED",
		);
		const response = await app.inject({
			method: "GET",
			url: `/v1/station/orders?sourceCode=${SOURCE_CODE}&status=FAILED&orderedFrom=2026-10-02T00%3A00%3A00.000Z&orderedBefore=2026-10-03T00%3A00%3A00.000Z`,
			headers: { authorization: "Bearer operator" },
		});
		assert.equal(response.statusCode, 200);
		assert.deepEqual(
			response.json().items.map((item: { id: string }) => item.id),
			["00000000-0000-4000-8000-000000000002"],
		);
	});

	it("paginates identical timestamps safely while queue states change", async () => {
		const timestamp = "2026-10-04T00:00:00.000Z";
		for (const suffix of ["003", "002", "001"]) {
			addOrder(orders, `00000000-0000-4000-8000-000000000${suffix}`, timestamp);
		}
		const first = await app.inject({
			method: "GET",
			url: "/v1/station/orders?limit=1",
			headers: { authorization: "Bearer operator" },
		});
		const cursor = first.json().nextCursor as string;
		const changing = orders.orders.get("00000000-0000-4000-8000-000000000002");
		assert.ok(changing);
		changing.status = "CANCELLED";
		addOrder(
			orders,
			"ffffffff-ffff-4fff-8fff-ffffffffffff",
			"2026-10-05T00:00:00.000Z",
		);
		const second = await app.inject({
			method: "GET",
			url: `/v1/station/orders?limit=1&cursor=${encodeURIComponent(cursor)}`,
			headers: { authorization: "Bearer operator" },
		});
		assert.deepEqual(
			second.json().items.map((item: { id: string }) => item.id),
			["00000000-0000-4000-8000-000000000001"],
		);

		const tampered = `${cursor.slice(0, -1)}${cursor.endsWith("A") ? "B" : "A"}`;
		for (const url of [
			`/v1/station/orders?limit=1&cursor=${encodeURIComponent(tampered)}`,
			`/v1/station/orders?status=FAILED&limit=1&cursor=${encodeURIComponent(cursor)}`,
		]) {
			const invalid = await app.inject({
				method: "GET",
				url,
				headers: { authorization: "Bearer operator" },
			});
			assert.equal(invalid.statusCode, 400);
			assert.equal(invalid.json().code, "INVALID_CURSOR");
		}
	});

	it("allows operators/admins, denies doctors/readers, and isolates sources", async () => {
		addOrder(
			orders,
			"00000000-0000-4000-8000-000000000010",
			"2026-10-06T00:00:00.000Z",
		);
		addOrder(
			orders,
			"00000000-0000-4000-8000-000000000011",
			"2026-10-07T00:00:00.000Z",
			"REQUESTED",
			OTHER_SOURCE_ID,
		);
		for (const token of ["operator", "admin"]) {
			const allowed = await app.inject({
				method: "GET",
				url: "/v1/station/orders",
				headers: { authorization: `Bearer ${token}` },
			});
			assert.equal(allowed.statusCode, 200);
			assert.equal(allowed.json().items.length, 1);
		}
		const other = await app.inject({
			method: "GET",
			url: "/v1/station/orders",
			headers: { authorization: "Bearer operator-other" },
		});
		assert.equal(
			other.json().items[0].id,
			"00000000-0000-4000-8000-000000000011",
		);
		for (const authorization of ["Bearer doctor", "Device reader-secret"]) {
			const denied = await app.inject({
				method: "GET",
				url: "/v1/station/orders",
				headers: { authorization },
			});
			assert.equal(
				denied.statusCode,
				authorization.startsWith("Device") ? 401 : 403,
			);
		}
	});

	it("returns source-scoped operational details without patient or clinical data", async () => {
		const order = addOrder(
			orders,
			"00000000-0000-4000-8000-000000000020",
			"2026-10-08T00:00:00.000Z",
		);
		order.samples.push({
			id: "10000000-0000-4000-8000-000000000020",
			orderId: order.id,
			sampleCode: "SAMPLE-020",
			sampleType: "NASAL_SWAB",
			status: "VERIFIED",
			collectedAt: null,
			createdAt: order.orderedAt,
		});
		const attemptId = "20000000-0000-4000-8000-000000000020";
		const sample = order.samples[0];
		assert.ok(sample);
		station.attempts.set(attemptId, {
			id: attemptId,
			orderId: order.id,
			sampleId: sample.id,
			deviceId: null,
			attemptNumber: 1,
			status: "CREATED",
			failureCode: null,
			failureReason: null,
			createdAt: order.orderedAt,
			startedAt: null,
			deadlineAt: null,
			completedAt: null,
			integrationSourceCode: SOURCE_CODE,
			orderStatus: "IN_PROGRESS",
			externalOrderId: order.externalOrderId,
			sample,
		});
		const before = orders.events.length;
		for (const url of [
			`/v1/station/orders/${order.id}`,
			`/v1/station/attempts/${attemptId}`,
			`/v1/station/orders/${order.id}`,
		]) {
			const response = await app.inject({
				method: "GET",
				url,
				headers: { authorization: "Bearer operator" },
			});
			assert.equal(response.statusCode, 200);
			assert.equal(response.headers["cache-control"], "private, no-store");
			const body = JSON.stringify(response.json());
			for (const forbidden of [
				"externalPatientId",
				"PRIVATE-",
				"latestOutcome",
				"resultAvailability",
				"startedByUserId",
				"notes",
				"audit",
				"targets",
			]) {
				assert.equal(body.includes(forbidden), false);
			}
		}
		assert.equal(orders.events.length, before);
	});

	it("returns 403 for doctors and 404 for unknown or cross-source details", async () => {
		const order = addOrder(
			orders,
			"00000000-0000-4000-8000-000000000030",
			"2026-10-09T00:00:00.000Z",
		);
		const doctor = await app.inject({
			method: "GET",
			url: `/v1/station/orders/${order.id}`,
			headers: { authorization: "Bearer doctor" },
		});
		assert.equal(doctor.statusCode, 403);
		for (const token of ["operator-other", "operator"]) {
			const id =
				token === "operator"
					? "00000000-0000-4000-8000-000000000099"
					: order.id;
			const missing = await app.inject({
				method: "GET",
				url: `/v1/station/orders/${id}`,
				headers: { authorization: `Bearer ${token}` },
			});
			assert.equal(missing.statusCode, 404);
		}
	});
});
