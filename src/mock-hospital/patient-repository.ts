export interface MockPatientRecord {
	externalPatientId: string;
	displayName: string;
	dateOfBirth: string;
}

export interface MockPatientRepository {
	findActiveByExternalId(
		externalPatientId: string,
	): Promise<MockPatientRecord | null>;
	check(): Promise<void>;
	close(): Promise<void>;
}
