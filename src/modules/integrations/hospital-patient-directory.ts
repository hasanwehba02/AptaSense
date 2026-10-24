export interface VerifiedHospitalPatient {
	externalPatientId: string;
	displayName: string;
	dateOfBirth: string;
	synthetic: true;
}

export type PatientVerificationResult =
	| { status: "verified"; patient: VerifiedHospitalPatient }
	| { status: "not_found" }
	| { status: "unavailable"; reason: "timeout" | "upstream_error" };

export type PatientIdentityVerificationResult =
	| { status: "verified" }
	| { status: "mismatch" }
	| { status: "unavailable"; reason: "timeout" | "upstream_error" };

export interface HospitalPatientDirectory {
	verifyPatient(externalPatientId: string): Promise<PatientVerificationResult>;
	verifyPatientIdentity?(
		expectedExternalPatientId: string,
		submittedExternalPatientId: string,
		dateOfBirth: string,
	): Promise<PatientIdentityVerificationResult>;
}

export interface HospitalPatientDirectories {
	forSource(sourceCode: string): HospitalPatientDirectory | null;
}

export class ConfiguredHospitalPatientDirectories
	implements HospitalPatientDirectories
{
	constructor(
		private readonly sourceCode: string,
		private readonly directory: HospitalPatientDirectory,
	) {}

	forSource(sourceCode: string): HospitalPatientDirectory | null {
		return sourceCode === this.sourceCode ? this.directory : null;
	}
}
