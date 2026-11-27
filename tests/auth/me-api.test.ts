import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../../src/app.js";
import {
	AuthenticationError,
	type HumanAuthentication,
} from "../../src/modules/auth/human-authentication.js";
import type {
	HumanPrincipal,
	HumanRole,
} from "../../src/modules/auth/principal.js";

function principal(
	roles: HumanRole[],
	sourceIds = ["source-1"],
): HumanPrincipal {
	return {
		type: "human",
		userId: "00000000-0000-4000-8000-000000000001",
		externalSubject: "auth-user-1",
		roles: new Set(roles),
		integrationSourceIds: new Set(sourceIds),
	};
}

describe("authenticated workspace API", () => {
	let app: FastifyInstance;

	beforeEach(async () => {
		const authentication: HumanAuthentication = {
			async authenticate(token) {
				if (token === "doctor") return principal(["DOCTOR"]);
				if (token === "operator") return principal(["TEST_OPERATOR"]);
				if (token === "admin") return principal(["ADMIN"]);
				if (token === "unassigned") return principal(["DOCTOR"], []);
				throw new AuthenticationError("User is not active");
			},
		};
		app = await buildApp({
			corsOrigins: ["http://127.0.0.1:5173", "http://localhost:5173"],
			dependencies: {
				checkDatabase: async () => undefined,
				authenticateHuman: authentication,
				listActiveSources: async (ids) =>
					ids.map((id) => ({ code: id, name: "Assigned branch" })),
				orders: {
					create: async () => {
						throw new Error("not used");
					},
					list: async () => {
						throw new Error("not used");
					},
					get: async () => {
						throw new Error("not used");
					},
					registerSample: async () => {
						throw new Error("not used");
					},
					verifySample: async () => {
						throw new Error("not used");
					},
					cancel: async () => {
						throw new Error("not used");
					},
					close: async () => {
						throw new Error("not used");
					},
				},
			},
		});
	});

	afterEach(async () => app.close());

	it("returns doctor, operator, and admin workspaces from the trusted principal", async () => {
		for (const [token, expected] of [
			["doctor", ["DOCTOR_DASHBOARD"]],
			["operator", ["TESTING_STATION"]],
			["admin", ["DOCTOR_DASHBOARD", "TESTING_STATION"]],
		] as const) {
			const response = await app.inject({
				method: "GET",
				url: "/v1/me",
				headers: { authorization: `Bearer ${token}` },
			});
			assert.equal(response.statusCode, 200);
			assert.equal(response.headers["cache-control"], "private, no-store");
			assert.deepEqual(response.json().workspaces, expected);
			assert.deepEqual(
				response.json().orderSources,
				token === "operator"
					? []
					: [{ code: "source-1", name: "Assigned branch" }],
			);
		}
	});

	it("returns no workspace for a user without source access", async () => {
		const response = await app.inject({
			method: "GET",
			url: "/v1/me",
			headers: { authorization: "Bearer unassigned" },
		});

		assert.equal(response.statusCode, 200);
		assert.deepEqual(response.json().workspaces, []);
	});

	it("allows configured browser preflight but rejects an unconfigured origin", async () => {
		for (const origin of ["http://127.0.0.1:5173", "http://localhost:5173"]) {
			const allowed = await app.inject({
				method: "OPTIONS",
				url: "/v1/me",
				headers: {
					origin,
					"access-control-request-method": "GET",
					"access-control-request-headers":
						"authorization, content-type, idempotency-key",
				},
			});
			assert.equal(allowed.statusCode, 204);
			assert.equal(allowed.headers["access-control-allow-origin"], origin);
			assert.equal(
				allowed.headers["access-control-allow-headers"],
				"authorization, content-type, idempotency-key",
			);
		}

		const rejected = await app.inject({
			method: "OPTIONS",
			url: "/v1/me",
			headers: { origin: "https://untrusted.example" },
		});
		assert.equal(rejected.statusCode, 404);
	});

	it("returns CORS headers on configured-origin authenticated requests", async () => {
		const response = await app.inject({
			method: "GET",
			url: "/v1/me",
			headers: {
				authorization: "Bearer doctor",
				origin: "http://127.0.0.1:5173",
			},
		});
		assert.equal(response.statusCode, 200);
		assert.equal(
			response.headers["access-control-allow-origin"],
			"http://127.0.0.1:5173",
		);
	});

	it("rejects disabled, unknown, and device credentials", async () => {
		for (const authorization of [
			"Bearer disabled",
			"Bearer unknown",
			"Device device-key",
		]) {
			const response = await app.inject({
				method: "GET",
				url: "/v1/me",
				headers: { authorization },
			});
			assert.equal(response.statusCode, 401);
			assert.deepEqual(response.json(), {
				code: "UNAUTHENTICATED",
				message: "Authentication failed",
			});
		}
	});
});
