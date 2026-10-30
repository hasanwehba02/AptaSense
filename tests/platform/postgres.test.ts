import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createPostgresDependency } from "../../src/platform/postgres.js";

describe("createPostgresDependency", () => {
	it("keeps the local Docker default non-TLS with a bounded pool", async () => {
		const dependency = createPostgresDependency(
			"postgresql://app:secret@127.0.0.1:5432/platform",
			500,
		);

		try {
			assert.equal(dependency.pool.options.max, 5);
			assert.equal(dependency.pool.options.ssl, false);
		} finally {
			await dependency.close();
		}
	});

	it("verifies certificates and hostnames for Cloud", async () => {
		const dependency = createPostgresDependency(
			"postgresql://respiratory_runtime:secret@session-pooler.example.test:5432/postgres",
			500,
			{ sslMode: "require", poolMax: 1 },
		);

		try {
			assert.equal(dependency.pool.options.max, 1);
			assert.deepEqual(dependency.pool.options.ssl, {
				rejectUnauthorized: true,
				servername: "session-pooler.example.test",
			});
		} finally {
			await dependency.close();
		}
	});

	it("uses the database host for SNI in verify-full mode", async () => {
		const dependency = createPostgresDependency(
			"postgresql://respiratory_runtime:secret@session-pooler.example.test:5432/postgres",
			500,
			{ sslMode: "verify-full", poolMax: 1 },
		);

		try {
			assert.deepEqual(dependency.pool.options.ssl, {
				rejectUnauthorized: true,
				servername: "session-pooler.example.test",
			});
		} finally {
			await dependency.close();
		}
	});
});
