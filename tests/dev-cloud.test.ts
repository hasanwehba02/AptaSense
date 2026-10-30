import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	buildCloudEnvironment,
	CloudLauncherError,
	resolveCloudProfilePaths,
	stopChildren,
	validateCloudEnvironment,
} from "../scripts/dev-cloud.js";

const validEnvironment = {
	DATABASE_URL:
		"postgresql://respiratory_backend.project@pooler.example.test:5432/postgres",
	DATABASE_SSL_MODE: "verify-full",
	DATABASE_POOL_MAX: "1",
	SUPABASE_AUTH_ISSUER: "https://flpnmawomtpyvzjjmxoq.supabase.co/auth/v1",
	PAGINATION_CURSOR_SECRET: "test-cursor-secret-at-least-32-bytes-long",
	NODE_EXTRA_CA_CERTS: "/private/ca.pem",
};

describe("dev:cloud launcher", () => {
	it("accepts the restricted Cloud configuration without exposing values", () => {
		assert.doesNotThrow(() =>
			validateCloudEnvironment(
				validEnvironment,
				(path) => path === "/private/ca.pem",
			),
		);
	});

	it("rejects missing CA material and insecure Cloud settings", () => {
		assert.throws(
			() =>
				validateCloudEnvironment(
					{ ...validEnvironment, DATABASE_SSL_MODE: "disable" },
					() => true,
				),
			(error: unknown) =>
				error instanceof CloudLauncherError &&
				!error.message.includes("secret") &&
				error.message.includes("DATABASE_SSL_MODE"),
		);
		assert.throws(
			() => validateCloudEnvironment(validEnvironment, () => false),
			(error: unknown) =>
				error instanceof CloudLauncherError &&
				!error.message.includes("secret") &&
				error.message.includes("NODE_EXTRA_CA_CERTS"),
		);
	});

	it("rejects a local Supabase Auth issuer", () => {
		assert.throws(
			() =>
				validateCloudEnvironment(
					{
						...validEnvironment,
						SUPABASE_AUTH_ISSUER: "http://127.0.0.1:54321/auth/v1",
					},
					() => true,
				),
			(error: unknown) =>
				error instanceof CloudLauncherError &&
				error.message.includes("SUPABASE_AUTH_ISSUER"),
		);
	});

	it("overrides local database settings with the protected Cloud profile", () => {
		const cloudEnvironment = buildCloudEnvironment(
			{
				...validEnvironment,
				DATABASE_URL: "postgresql://app@127.0.0.1:5432/platform",
				DATABASE_SSL_MODE: "disable",
				DATABASE_POOL_MAX: "5",
			},
			validEnvironment,
			"/private/ca.pem",
		);

		assert.equal(cloudEnvironment.DATABASE_URL, validEnvironment.DATABASE_URL);
		assert.equal(cloudEnvironment.DATABASE_SSL_MODE, "verify-full");
		assert.equal(cloudEnvironment.DATABASE_POOL_MAX, "1");
		validateCloudEnvironment(cloudEnvironment, () => true);
	});

	it("uses the protected profile defaults without a local Docker fallback", () => {
		assert.deepEqual(resolveCloudProfilePaths({}, "/private/home"), {
			backendEnvironmentFile:
				"/private/home/.config/respiratory-virus-platform/respiratory-backend.env",
			certificateFile:
				"/private/home/.config/respiratory-virus-platform/supabase-prod-ca-2021.crt",
		});
	});

	it("stops every running child", () => {
		const signals: string[] = [];
		stopChildren([
			{
				exitCode: null,
				killed: false,
				kill: (signal: string) => signals.push(signal),
			},
			{
				exitCode: 0,
				killed: false,
				kill: (signal: string) => signals.push(signal),
			},
		] as never);
		assert.deepEqual(signals, ["SIGTERM"]);
	});
});
