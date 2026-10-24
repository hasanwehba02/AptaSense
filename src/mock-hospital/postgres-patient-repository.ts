import { Pool } from "pg";
import type {
	MockPatientRecord,
	MockPatientRepository,
} from "./patient-repository.js";

interface PatientRow {
	external_patient_id: string;
	display_name: string;
	date_of_birth: string;
}

export function createPostgresMockPatientRepository(
	connectionString: string,
	connectionTimeoutMillis: number,
): MockPatientRepository {
	const pool = new Pool({
		connectionString,
		connectionTimeoutMillis,
		max: 5,
		application_name: "respiratory-mock-hospital",
	});

	return {
		async findActiveByExternalId(
			externalPatientId: string,
		): Promise<MockPatientRecord | null> {
			const result = await pool.query<PatientRow>(
				`select external_patient_id, display_name, date_of_birth::text
				 from mock_hospital.patient
				 where external_patient_id = $1 and status = 'ACTIVE'`,
				[externalPatientId],
			);
			const row = result.rows[0];
			if (!row) return null;
			return {
				externalPatientId: row.external_patient_id,
				displayName: row.display_name,
				dateOfBirth: row.date_of_birth,
			};
		},
		async check(): Promise<void> {
			await pool.query("select 1");
		},
		async close(): Promise<void> {
			await pool.end();
		},
	};
}
