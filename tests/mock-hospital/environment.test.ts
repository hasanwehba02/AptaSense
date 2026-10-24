import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	MockHospitalEnvironmentError,
	parseMockHospitalEnvironment,
} from "../../src/mock-hospital/environment.js";

const valid = {
	MOCK_HOSPITAL_DATABASE_URL:
		"postgresql://mock_hospital_app:secret@localhost:55433/mock_hospital",
};

describe("mock hospital environment", () => {
	it("uses local-only defaults", () => {
		assert.deepEqual(parseMockHospitalEnvironment(valid), {
			host: "127.0.0.1",
			port: 3001,
			logLevel: "info",
			databaseUrl: valid.MOCK_HOSPITAL_DATABASE_URL,
			databaseConnectTimeoutMs: 2000,
		});
	});

	it("rejects missing or non-PostgreSQL database URLs", () => {
		assert.throws(
			() => parseMockHospitalEnvironment({}),
			MockHospitalEnvironmentError,
		);
		assert.throws(
			() =>
				parseMockHospitalEnvironment({
					MOCK_HOSPITAL_DATABASE_URL: "https://example.test",
				}),
			MockHospitalEnvironmentError,
		);
	});
});
