import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildMockHospitalApp } from "../../src/mock-hospital/app.js";
import type { MockPatientRepository } from "../../src/mock-hospital/patient-repository.js";

const patient = {
	externalPatientId: "SYNTH-0001",
	displayName: "Synthetic Patient ALPHA",
	dateOfBirth: "1990-01-01",
};

function repository(
	find: MockPatientRepository["findActiveByExternalId"],
): MockPatientRepository {
	return {
		findActiveByExternalId: find,
		check: async () => undefined,
		close: async () => undefined,
	};
}

describe("mock hospital contract", () => {
	it("verifies a known synthetic patient", async () => {
		const app = await buildMockHospitalApp({
			repository: repository(async () => patient),
		});
		const response = await app.inject({
			method: "GET",
			url: "/v1/patients/SYNTH-0001/verification",
		});

		assert.equal(response.statusCode, 200);
		assert.deepEqual(response.json(), { ...patient, synthetic: true });
		await app.close();
	});

	it("returns not found without creating patient data", async () => {
		const app = await buildMockHospitalApp({
			repository: repository(async () => null),
		});
		const response = await app.inject({
			method: "GET",
			url: "/v1/patients/SYNTH-9999/verification",
		});

		assert.equal(response.statusCode, 404);
		assert.deepEqual(response.json(), {
			code: "PATIENT_NOT_FOUND",
			message: "Synthetic patient was not found",
		});
		await app.close();
	});

	it("returns unavailable without leaking database errors", async () => {
		const app = await buildMockHospitalApp({
			repository: repository(async () => {
				throw new Error("postgresql://user:secret@private-host/database");
			}),
		});
		const response = await app.inject({
			method: "GET",
			url: "/v1/patients/SYNTH-0001/verification",
		});

		assert.equal(response.statusCode, 503);
		assert.deepEqual(response.json(), {
			code: "HOSPITAL_UNAVAILABLE",
			message: "Mock hospital is temporarily unavailable",
		});
		assert.doesNotMatch(response.body, /secret|private-host/i);
		await app.close();
	});

	it("rejects invalid external patient IDs", async () => {
		const app = await buildMockHospitalApp({
			repository: repository(async () => patient),
		});
		const response = await app.inject({
			method: "GET",
			url: "/v1/patients/not_valid/verification",
		});

		assert.equal(response.statusCode, 400);
		await app.close();
	});

	it("checks both identity fields without returning patient details", async () => {
		const app = await buildMockHospitalApp({
			repository: repository(async (id) =>
				id === patient.externalPatientId ? patient : null,
			),
		});
		const url = "/v1/patient-identity-verifications";
		const body = {
			expectedExternalPatientId: patient.externalPatientId,
			submittedExternalPatientId: patient.externalPatientId,
			dateOfBirth: patient.dateOfBirth,
		};
		const correct = await app.inject({ method: "POST", url, payload: body });
		const wrongId = await app.inject({
			method: "POST",
			url,
			payload: { ...body, submittedExternalPatientId: "SYNTH-0002" },
		});
		const wrongDob = await app.inject({
			method: "POST",
			url,
			payload: { ...body, dateOfBirth: "1991-01-01" },
		});
		const unknownExpected = await app.inject({
			method: "POST",
			url,
			payload: { ...body, expectedExternalPatientId: "SYNTH-9999" },
		});

		assert.deepEqual(correct.json(), { verified: true });
		for (const response of [wrongId, wrongDob, unknownExpected]) {
			assert.equal(response.statusCode, 200);
			assert.deepEqual(response.json(), { verified: false });
		}
		assert.doesNotMatch(correct.body, /1990|SYNTH|Patient/);
		await app.close();
	});

	it("rejects missing or invalid identity fields with generic errors", async () => {
		const app = await buildMockHospitalApp({
			repository: repository(async () => patient),
		});
		const url = "/v1/patient-identity-verifications";
		for (const payload of [
			{ expectedExternalPatientId: "SYNTH-0001", dateOfBirth: "1990-01-01" },
			{
				expectedExternalPatientId: "SYNTH-0001",
				submittedExternalPatientId: "private_identifier",
				dateOfBirth: "1990-01-01",
			},
			{
				expectedExternalPatientId: "SYNTH-0001",
				submittedExternalPatientId: "SYNTH-0001",
				dateOfBirth: "private_date",
			},
		]) {
			const response = await app.inject({ method: "POST", url, payload });
			assert.equal(response.statusCode, 400);
			assert.deepEqual(response.json(), {
				code: "INVALID_REQUEST",
				message: "Invalid identity verification request",
			});
		}
		await app.close();
	});

	it("does not expose repository failures from identity checks", async () => {
		const app = await buildMockHospitalApp({
			repository: repository(async () => {
				throw new Error("secret dateOfBirth SYNTH-0001");
			}),
		});
		const response = await app.inject({
			method: "POST",
			url: "/v1/patient-identity-verifications",
			payload: {
				expectedExternalPatientId: "SYNTH-0001",
				submittedExternalPatientId: "SYNTH-0001",
				dateOfBirth: "1990-01-01",
			},
		});
		assert.equal(response.statusCode, 503);
		assert.doesNotMatch(response.body, /secret|dateOfBirth|SYNTH|1990/);
		await app.close();
	});
});
