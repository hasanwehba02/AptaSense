import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { HttpMockHospitalAdapter } from "../../src/adapters/hospital/mock/http-mock-hospital-adapter.js";

const patient = {
	externalPatientId: "SYNTH-0001",
	displayName: "Synthetic Patient ALPHA",
	dateOfBirth: "1990-01-01",
	synthetic: true,
};

function adapter(fetchImplementation: typeof fetch, timeoutMs = 50) {
	return new HttpMockHospitalAdapter({
		baseUrl: "http://mock-hospital.test",
		timeoutMs,
		fetchImplementation,
	});
}

describe("HTTP mock hospital adapter", () => {
	it("maps a valid response to the core port", async () => {
		const result = await adapter((async (input) => {
			assert.equal(
				String(input),
				"http://mock-hospital.test/v1/patients/SYNTH-0001/verification",
			);
			return Response.json(patient);
		}) as typeof fetch).verifyPatient("SYNTH-0001");

		assert.deepEqual(result, { status: "verified", patient });
	});

	it("maps 404 to not found", async () => {
		const result = await adapter(
			(async () => new Response(null, { status: 404 })) as typeof fetch,
		).verifyPatient("SYNTH-9999");

		assert.deepEqual(result, { status: "not_found" });
	});

	it("maps server and malformed responses to unavailable", async () => {
		const serverError = await adapter(
			(async () => new Response(null, { status: 503 })) as typeof fetch,
		).verifyPatient("SYNTH-0001");
		const malformed = await adapter((async () =>
			Response.json({
				externalPatientId: "SYNTH-0001",
			})) as typeof fetch).verifyPatient("SYNTH-0001");

		assert.deepEqual(serverError, {
			status: "unavailable",
			reason: "upstream_error",
		});
		assert.deepEqual(malformed, {
			status: "unavailable",
			reason: "upstream_error",
		});
	});

	it("maps network failures to unavailable", async () => {
		const result = await adapter((async () => {
			throw new TypeError("network failed");
		}) as typeof fetch).verifyPatient("SYNTH-0001");

		assert.deepEqual(result, {
			status: "unavailable",
			reason: "upstream_error",
		});
	});

	it("maps an aborted request to timeout", async () => {
		const neverResponds = ((
			_input: string | URL | Request,
			init?: RequestInit,
		) =>
			new Promise<Response>((_resolve, reject) => {
				init?.signal?.addEventListener("abort", () =>
					reject(new DOMException("aborted", "AbortError")),
				);
			})) as typeof fetch;

		const result = await adapter(neverResponds, 5).verifyPatient("SYNTH-0001");

		assert.deepEqual(result, { status: "unavailable", reason: "timeout" });
	});

	it("posts both identifiers and maps outcome-only responses", async () => {
		const result = await adapter((async (input, init) => {
			assert.equal(
				String(input),
				"http://mock-hospital.test/v1/patient-identity-verifications",
			);
			assert.equal(init?.method, "POST");
			assert.deepEqual(JSON.parse(String(init?.body)), {
				expectedExternalPatientId: "SYNTH-0001",
				submittedExternalPatientId: "SYNTH-0001",
				dateOfBirth: "1990-01-01",
			});
			return Response.json({ verified: true });
		}) as typeof fetch).verifyPatientIdentity(
			"SYNTH-0001",
			"SYNTH-0001",
			"1990-01-01",
		);
		assert.deepEqual(result, { status: "verified" });

		const mismatch = await adapter((async () =>
			Response.json({
				verified: false,
			})) as typeof fetch).verifyPatientIdentity(
			"SYNTH-0001",
			"SYNTH-0002",
			"1990-01-01",
		);
		assert.deepEqual(mismatch, { status: "mismatch" });
	});

	it("maps identity-check outages, malformed responses and timeouts", async () => {
		const failed = await adapter(
			(async () => new Response(null, { status: 503 })) as typeof fetch,
		).verifyPatientIdentity("SYNTH-0001", "SYNTH-0001", "1990-01-01");
		const malformed = await adapter((async () =>
			Response.json({
				patient: patient,
			})) as typeof fetch).verifyPatientIdentity(
			"SYNTH-0001",
			"SYNTH-0001",
			"1990-01-01",
		);
		const neverResponds = ((
			_input: string | URL | Request,
			init?: RequestInit,
		) =>
			new Promise<Response>((_resolve, reject) => {
				init?.signal?.addEventListener("abort", () =>
					reject(new DOMException("aborted", "AbortError")),
				);
			})) as typeof fetch;
		const timeout = await adapter(neverResponds, 5).verifyPatientIdentity(
			"SYNTH-0001",
			"SYNTH-0001",
			"1990-01-01",
		);

		assert.deepEqual(failed, {
			status: "unavailable",
			reason: "upstream_error",
		});
		assert.deepEqual(malformed, {
			status: "unavailable",
			reason: "upstream_error",
		});
		assert.deepEqual(timeout, { status: "unavailable", reason: "timeout" });
	});
});
