import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { type AppDependencies, buildApp } from "../src/app.js";

function dependencies(checkDatabase: () => Promise<void>): AppDependencies {
	const notCalled = async (): Promise<never> => {
		throw new Error("domain dependency must not be called by system routes");
	};
	return {
		checkDatabase,
		authenticateHuman: { authenticate: notCalled },
		orders: {
			create: notCalled,
			list: notCalled,
			get: notCalled,
			registerSample: notCalled,
			verifySample: notCalled,
			cancel: notCalled,
			close: notCalled,
		},
	};
}

describe("system routes", () => {
	it("reports process liveness", async () => {
		const app = await buildApp({
			dependencies: dependencies(async () => undefined),
		});

		const response = await app.inject({ method: "GET", url: "/health" });

		assert.equal(response.statusCode, 200);
		assert.deepEqual(response.json(), { status: "ok" });
		await app.close();
	});

	it("reports readiness when PostgreSQL is available", async () => {
		const app = await buildApp({
			dependencies: dependencies(async () => undefined),
		});

		const response = await app.inject({ method: "GET", url: "/ready" });

		assert.equal(response.statusCode, 200);
		assert.deepEqual(response.json(), { status: "ready" });
		await app.close();
	});

	it("fails readiness safely when PostgreSQL is unavailable", async () => {
		const app = await buildApp({
			dependencies: dependencies(async () => {
				throw new Error("connection details must not leak");
			}),
		});

		const response = await app.inject({ method: "GET", url: "/ready" });

		assert.equal(response.statusCode, 503);
		assert.deepEqual(response.json(), { status: "not_ready" });
		assert.doesNotMatch(response.body, /connection details/i);
		await app.close();
	});

	it("publishes system, order, and sample routes in OpenAPI", async () => {
		const app = await buildApp({
			dependencies: dependencies(async () => undefined),
		});
		await app.ready();

		const response = await app.inject({ method: "GET", url: "/openapi.json" });
		const document = response.json();

		assert.equal(response.statusCode, 200);
		assert.equal(document.info.title, "Respiratory Virus Testing Platform API");
		assert.deepEqual(Object.keys(document.paths).sort(), [
			"/health",
			"/ready",
			"/v1/me",
			"/v1/orders",
			"/v1/orders/{orderId}",
			"/v1/orders/{orderId}/cancel",
			"/v1/orders/{orderId}/close",
			"/v1/orders/{orderId}/patient-identity-verifications",
			"/v1/orders/{orderId}/samples",
			"/v1/orders/{orderId}/samples/{sampleId}/verify",
			"/v1/patients/intake",
		]);
		await app.close();
	});
});
