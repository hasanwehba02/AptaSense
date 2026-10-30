import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	MockHospitalEnvironmentError,
	parseMockHospitalEnvironment,
} from "../../src/mock-hospital/environment.js";

const postgres = {
	MOCK_HOSPITAL_MODE: "postgres",
	MOCK_HOSPITAL_DATABASE_URL:
		"postgresql://mock_hospital_app:secret@localhost:55433/mock_hospital",
};

describe("mock hospital environment", () => {
	it("defaults to the Docker-free memory mode", () => {
		assert.deepEqual(parseMockHospitalEnvironment({}), {
			host: "127.0.0.1",
			port: 3001,
			logLevel: "info",
			mode: "memory",
			databaseUrl: undefined,
			databaseConnectTimeoutMs: 2000,
		});
	});

	it("requires a valid database URL only in postgres mode", () => {
		assert.equal(
			parseMockHospitalEnvironment(postgres).databaseUrl,
			postgres.MOCK_HOSPITAL_DATABASE_URL,
		);
		assert.throws(
			() => parseMockHospitalEnvironment({ MOCK_HOSPITAL_MODE: "postgres" }),
			MockHospitalEnvironmentError,
		);
		assert.throws(
			() =>
				parseMockHospitalEnvironment({
					MOCK_HOSPITAL_MODE: "postgres",
					MOCK_HOSPITAL_DATABASE_URL: "https://example.test",
				}),
			MockHospitalEnvironmentError,
		);
	});

	it("rejects unsupported modes", () => {
		assert.throws(
			() => parseMockHospitalEnvironment({ MOCK_HOSPITAL_MODE: "remote" }),
			MockHospitalEnvironmentError,
		);
	});
});
