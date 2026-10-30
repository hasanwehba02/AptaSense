import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildMockHospitalApp } from "../../src/mock-hospital/app.js";
import { createMemoryMockPatientRepository } from "../../src/mock-hospital/memory-patient-repository.js";

describe("memory mock patient repository", () => {
	it("returns deterministic synthetic fixtures without a database", async () => {
		const repository = createMemoryMockPatientRepository();

		assert.deepEqual(await repository.findActiveByExternalId("SYNTH-0001"), {
			externalPatientId: "SYNTH-0001",
			displayName: "Synthetic Patient ALPHA",
			dateOfBirth: "1990-01-01",
		});
		assert.deepEqual(await repository.findActiveByExternalId("SYNTH-0002"), {
			externalPatientId: "SYNTH-0002",
			displayName: "Synthetic Patient BETA",
			dateOfBirth: "1985-06-15",
		});
		assert.equal(await repository.findActiveByExternalId("SYNTH-9999"), null);
		await repository.check();
		await repository.close();
	});

	it("does not allow callers to alter fixtures", async () => {
		const repository = createMemoryMockPatientRepository();
		const patient = await repository.findActiveByExternalId("SYNTH-0003");
		assert.ok(patient);
		patient.displayName = "Changed";

		assert.equal(
			(await repository.findActiveByExternalId("SYNTH-0003"))?.displayName,
			"Synthetic Patient GAMMA",
		);
	});

	it("preserves lookup and identity-verification contracts", async () => {
		const app = await buildMockHospitalApp({
			repository: createMemoryMockPatientRepository(),
		});
		const lookup = await app.inject({
			method: "GET",
			url: "/v1/patients/SYNTH-0001/verification",
		});
		const verification = await app.inject({
			method: "POST",
			url: "/v1/patient-identity-verifications",
			payload: {
				expectedExternalPatientId: "SYNTH-0001",
				submittedExternalPatientId: "SYNTH-0001",
				dateOfBirth: "1990-01-01",
			},
		});

		assert.equal(lookup.statusCode, 200);
		assert.deepEqual(verification.json(), { verified: true });
		await app.close();
	});
});
