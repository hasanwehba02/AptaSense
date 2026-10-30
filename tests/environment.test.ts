import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	EnvironmentError,
	parseEnvironment,
} from "../src/config/environment.js";

const validEnvironment = {
	DATABASE_URL: "postgresql://app:secret@localhost:5432/platform",
	SUPABASE_AUTH_ISSUER: "https://project-ref.supabase.co/auth/v1",
	PAGINATION_CURSOR_SECRET: "test-cursor-secret-at-least-32-bytes-long",
};

describe("parseEnvironment", () => {
	it("applies safe development defaults", () => {
		const environment = parseEnvironment(validEnvironment);

		assert.deepEqual(environment, {
			nodeEnv: "development",
			host: "127.0.0.1",
			port: 3000,
			logLevel: "info",
			databaseUrl: validEnvironment.DATABASE_URL,
			databaseConnectTimeoutMs: 2000,
			databaseSslMode: "disable",
			databasePoolMax: 5,
			supabaseAuthIssuer: validEnvironment.SUPABASE_AUTH_ISSUER,
			supabaseAuthAudience: "authenticated",
			paginationCursorSecret: validEnvironment.PAGINATION_CURSOR_SECRET,
			mockHospitalBaseUrl: "http://127.0.0.1:3001",
			mockHospitalSourceCode: "MOCK_HOSPITAL_DEMO",
			mockHospitalTimeoutMs: 2000,
			patientIdentityVerificationValidityMinutes: 15,
			attemptTimeoutMinutes: 15,
			attemptTimeoutScanIntervalMs: 30_000,
			attemptTimeoutBatchSize: 100,
			readerRawPayloadRetentionDays: 30,
			corsAllowedOrigins: [],
		});
	});

	it("rejects a missing database URL without exposing other environment values", () => {
		assert.throws(() => parseEnvironment({ SOME_SECRET: "must-not-appear" }), {
			name: "EnvironmentError",
			message: "DATABASE_URL is required",
		});
	});

	it("rejects invalid ports", () => {
		assert.throws(
			() => parseEnvironment({ ...validEnvironment, PORT: "70000" }),
			EnvironmentError,
		);
	});

	it("rejects non-PostgreSQL URLs", () => {
		assert.throws(
			() =>
				parseEnvironment({
					...validEnvironment,
					DATABASE_URL: "https://example.test/database",
				}),
			EnvironmentError,
		);
	});

	it("allows local HTTP Auth only outside production", () => {
		assert.equal(
			parseEnvironment({
				...validEnvironment,
				SUPABASE_AUTH_ISSUER: "http://127.0.0.1:54321/auth/v1/",
			}).supabaseAuthIssuer,
			"http://127.0.0.1:54321/auth/v1",
		);
		assert.throws(
			() =>
				parseEnvironment({
					...validEnvironment,
					SUPABASE_AUTH_ISSUER: "http://auth.example.test/auth/v1",
				}),
			EnvironmentError,
		);
		assert.throws(
			() =>
				parseEnvironment({
					...validEnvironment,
					NODE_ENV: "production",
					SUPABASE_AUTH_ISSUER: "http://localhost:54321/auth/v1",
				}),
			EnvironmentError,
		);
	});

	it("requires a pagination cursor secret of at least 32 bytes", () => {
		assert.throws(
			() =>
				parseEnvironment({
					...validEnvironment,
					PAGINATION_CURSOR_SECRET: "too-short",
				}),
			EnvironmentError,
		);
	});

	it("rejects insecure non-loopback hospital URLs", () => {
		assert.throws(
			() =>
				parseEnvironment({
					...validEnvironment,
					MOCK_HOSPITAL_BASE_URL: "http://hospital.example.test",
				}),
			EnvironmentError,
		);
	});

	it("rejects invalid hospital source codes", () => {
		assert.throws(
			() =>
				parseEnvironment({
					...validEnvironment,
					MOCK_HOSPITAL_SOURCE_CODE: "bad source",
				}),
			EnvironmentError,
		);
	});

	it("defaults non-loopback databases to certificate-verified TLS", () => {
		const environment = parseEnvironment({
			...validEnvironment,
			DATABASE_URL: "postgresql://app:secret@db.example.test:5432/platform",
		});

		assert.equal(environment.databaseSslMode, "verify-full");
	});

	it("rejects insecure TLS modes for non-loopback databases", () => {
		for (const mode of ["disable", "require"]) {
			assert.throws(
				() =>
					parseEnvironment({
						...validEnvironment,
						DATABASE_URL:
							"postgresql://app:secret@db.example.test:5432/platform",
						DATABASE_SSL_MODE: mode,
					}),
				{
					name: "EnvironmentError",
					message:
						"DATABASE_SSL_MODE must be verify-full for non-loopback database hosts",
				},
			);
		}
	});

	it("rejects SSL query parameters in the database URL", () => {
		for (const parameter of [
			"sslmode=disable",
			"sslrootcert=/tmp/ca.pem",
			"sslcert=/tmp/cert.pem",
			"sslkey=/tmp/key.pem",
			"sslcrl=/tmp/crl.pem",
		]) {
			assert.throws(
				() =>
					parseEnvironment({
						...validEnvironment,
						DATABASE_URL: `postgresql://app:secret@localhost:5432/platform?${parameter}`,
					}),
				{
					name: "EnvironmentError",
					message:
						"DATABASE_URL must not contain SSL query parameters; configure TLS with DATABASE_SSL_MODE",
				},
			);
		}
	});

	it("allows disabling TLS only for loopback databases", () => {
		assert.equal(
			parseEnvironment({
				...validEnvironment,
				DATABASE_URL: "postgresql://app:secret@[::1]:5432/platform",
				DATABASE_SSL_MODE: "disable",
			}).databaseSslMode,
			"disable",
		);
	});

	it("accepts certificate verification and Cloud session-pooler settings", () => {
		const environment = parseEnvironment({
			...validEnvironment,
			DATABASE_URL:
				"postgresql://respiratory_runtime.flpnmawomtpyvzjjmxoq:secret@aws-0-example.pooler.supabase.com:5432/postgres",
			DATABASE_SSL_MODE: "verify-full",
			DATABASE_POOL_MAX: "1",
		});

		assert.equal(environment.databaseSslMode, "verify-full");
		assert.equal(environment.databasePoolMax, 1);
	});

	it("rejects invalid database TLS modes and pool sizes", () => {
		assert.throws(
			() =>
				parseEnvironment({
					...validEnvironment,
					DATABASE_SSL_MODE: "prefer",
				}),
			EnvironmentError,
		);
		assert.throws(
			() =>
				parseEnvironment({
					...validEnvironment,
					DATABASE_POOL_MAX: "0",
				}),
			EnvironmentError,
		);
		assert.throws(
			() =>
				parseEnvironment({
					...validEnvironment,
					DATABASE_POOL_MAX: "6",
				}),
			EnvironmentError,
		);
		assert.throws(
			() =>
				parseEnvironment({
					...validEnvironment,
					DATABASE_POOL_MAX: "many",
				}),
			EnvironmentError,
		);
	});
});
