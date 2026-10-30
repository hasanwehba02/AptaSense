import type {
	MockPatientRecord,
	MockPatientRepository,
} from "./patient-repository.js";

const syntheticPatients = new Map<string, MockPatientRecord>([
	[
		"SYNTH-0001",
		{
			externalPatientId: "SYNTH-0001",
			displayName: "Synthetic Patient ALPHA",
			dateOfBirth: "1990-01-01",
		},
	],
	[
		"SYNTH-0002",
		{
			externalPatientId: "SYNTH-0002",
			displayName: "Synthetic Patient BETA",
			dateOfBirth: "1985-06-15",
		},
	],
	[
		"SYNTH-0003",
		{
			externalPatientId: "SYNTH-0003",
			displayName: "Synthetic Patient GAMMA",
			dateOfBirth: "2001-12-31",
		},
	],
]);

export function createMemoryMockPatientRepository(): MockPatientRepository {
	return {
		async findActiveByExternalId(
			externalPatientId: string,
		): Promise<MockPatientRecord | null> {
			const patient = syntheticPatients.get(externalPatientId);
			return patient ? { ...patient } : null;
		},
		async check(): Promise<void> {},
		async close(): Promise<void> {},
	};
}
