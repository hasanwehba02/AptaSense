import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, it } from "node:test";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../../src/app.js";
import { ReaderIngestionError } from "../../src/modules/ingestion/reader-ingestion.js";

describe("reader API", () => {
	let app: FastifyInstance;
	let error: ReaderIngestionError | null;

	beforeEach(async () => {
		error = null;
		const never = async (): Promise<never> => {
			throw new Error("not used");
		};
		app = await buildApp({
			dependencies: {
				checkDatabase: async () => undefined,
				authenticateHuman: { authenticate: never },
				orders: {
					create: never,
					list: never,
					get: never,
					registerSample: never,
					verifySample: never,
					cancel: never,
					close: never,
				},
				authenticateDevice: {
					authenticate: async () => ({
						type: "device",
						deviceId: "device",
						credentialId: "credential",
					}),
				},
				reader: {
					ingest: async (_principal, envelope) => {
						if (error) throw error;
						return {
							messageId: envelope.messageId,
							status: "ACCEPTED",
							replayed: false,
							readingCount: 8,
						};
					},
				},
			},
		});
	});

	afterEach(async () => {
		await app.close();
	});

	it("accepts JSON import and maps domain errors", async () => {
		const request = {
			method: "POST" as const,
			url: "/v1/reader/messages",
			headers: { authorization: "Device key" },
			payload: {
				messageId: "wokwi-1",
				attemptId: randomUUID(),
				channels: [],
			},
		};
		assert.equal((await app.inject(request)).statusCode, 202);
		error = new ReaderIngestionError(
			409,
			"MESSAGE_ID_CONFLICT",
			"Message conflict",
		);
		const conflict = await app.inject(request);
		assert.equal(conflict.statusCode, 409);
		assert.equal(conflict.json().code, "MESSAGE_ID_CONFLICT");
	});

	it("rejects malformed, structurally invalid, and oversized JSON before ingestion", async () => {
		const headers = {
			authorization: "Device key",
			"content-type": "application/json",
		};
		const malformed = await app.inject({
			method: "POST",
			url: "/v1/reader/messages",
			headers,
			payload: "{",
		});
		assert.equal(malformed.statusCode, 400);
		assert.equal(malformed.json().code, "MALFORMED_JSON");
		const invalid = await app.inject({
			method: "POST",
			url: "/v1/reader/messages",
			headers,
			payload: "{}",
		});
		assert.equal(invalid.statusCode, 400);
		const oversized = await app.inject({
			method: "POST",
			url: "/v1/reader/messages",
			headers,
			payload: JSON.stringify({ padding: "x".repeat(65_536) }),
		});
		assert.equal(oversized.statusCode, 413);
	});
});
