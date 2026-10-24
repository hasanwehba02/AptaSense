import type {
	HospitalPatientDirectory,
	PatientIdentityVerificationResult,
	PatientVerificationResult,
	VerifiedHospitalPatient,
} from "../../../modules/integrations/hospital-patient-directory.js";

export interface HttpMockHospitalAdapterOptions {
	baseUrl: string;
	timeoutMs: number;
	fetchImplementation?: typeof fetch;
}

function isVerifiedPatient(value: unknown): value is VerifiedHospitalPatient {
	if (typeof value !== "object" || value === null) return false;
	const patient = value as Record<string, unknown>;
	return (
		typeof patient.externalPatientId === "string" &&
		typeof patient.displayName === "string" &&
		typeof patient.dateOfBirth === "string" &&
		/^\d{4}-\d{2}-\d{2}$/.test(patient.dateOfBirth) &&
		patient.synthetic === true
	);
}

export class HttpMockHospitalAdapter implements HospitalPatientDirectory {
	readonly #baseUrl: URL;
	readonly #timeoutMs: number;
	readonly #fetch: typeof fetch;

	constructor(options: HttpMockHospitalAdapterOptions) {
		this.#baseUrl = new URL(options.baseUrl);
		this.#timeoutMs = options.timeoutMs;
		this.#fetch = options.fetchImplementation ?? fetch;
	}

	async verifyPatient(
		externalPatientId: string,
	): Promise<PatientVerificationResult> {
		const controller = new AbortController();
		const timer = setTimeout(() => controller.abort(), this.#timeoutMs);
		const url = new URL(
			`/v1/patients/${encodeURIComponent(externalPatientId)}/verification`,
			this.#baseUrl,
		);

		try {
			const response = await this.#fetch(url, { signal: controller.signal });
			if (response.status === 404) return { status: "not_found" };
			if (!response.ok) {
				return { status: "unavailable", reason: "upstream_error" };
			}

			const patient: unknown = await response.json();
			if (!isVerifiedPatient(patient)) {
				return { status: "unavailable", reason: "upstream_error" };
			}

			return { status: "verified", patient };
		} catch {
			return {
				status: "unavailable",
				reason: controller.signal.aborted ? "timeout" : "upstream_error",
			};
		} finally {
			clearTimeout(timer);
		}
	}

	async verifyPatientIdentity(
		expectedExternalPatientId: string,
		submittedExternalPatientId: string,
		dateOfBirth: string,
	): Promise<PatientIdentityVerificationResult> {
		const controller = new AbortController();
		const timer = setTimeout(() => controller.abort(), this.#timeoutMs);
		const url = new URL("/v1/patient-identity-verifications", this.#baseUrl);

		try {
			const response = await this.#fetch(url, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({
					expectedExternalPatientId,
					submittedExternalPatientId,
					dateOfBirth,
				}),
				signal: controller.signal,
			});
			if (!response.ok) {
				return { status: "unavailable", reason: "upstream_error" };
			}
			const result: unknown = await response.json();
			if (
				typeof result !== "object" ||
				result === null ||
				typeof (result as { verified?: unknown }).verified !== "boolean"
			) {
				return { status: "unavailable", reason: "upstream_error" };
			}
			return (result as { verified: boolean }).verified
				? { status: "verified" }
				: { status: "mismatch" };
		} catch {
			return {
				status: "unavailable",
				reason: controller.signal.aborted ? "timeout" : "upstream_error",
			};
		} finally {
			clearTimeout(timer);
		}
	}
}
