export interface MockHospitalEnvironment {
	host: string;
	port: number;
	logLevel: string;
	databaseUrl: string;
	databaseConnectTimeoutMs: number;
}

export class MockHospitalEnvironmentError extends Error {
	override readonly name = "MockHospitalEnvironmentError";
}

function parseInteger(
	name: string,
	value: string | undefined,
	fallback: number,
	minimum: number,
	maximum: number,
): number {
	const selected = value ?? String(fallback);
	if (!/^\d+$/.test(selected)) {
		throw new MockHospitalEnvironmentError(
			`${name} must be an integer from ${minimum} to ${maximum}`,
		);
	}
	const parsed = Number(selected);
	if (!Number.isSafeInteger(parsed) || parsed < minimum || parsed > maximum) {
		throw new MockHospitalEnvironmentError(
			`${name} must be an integer from ${minimum} to ${maximum}`,
		);
	}
	return parsed;
}

function parseDatabaseUrl(value: string | undefined): string {
	if (!value) {
		throw new MockHospitalEnvironmentError(
			"MOCK_HOSPITAL_DATABASE_URL is required",
		);
	}
	try {
		const url = new URL(value);
		if (url.protocol !== "postgres:" && url.protocol !== "postgresql:") {
			throw new Error();
		}
	} catch {
		throw new MockHospitalEnvironmentError(
			"MOCK_HOSPITAL_DATABASE_URL must be a valid PostgreSQL URL",
		);
	}
	return value;
}

export function parseMockHospitalEnvironment(
	source: NodeJS.ProcessEnv,
): MockHospitalEnvironment {
	const host = source.MOCK_HOSPITAL_HOST?.trim() || "127.0.0.1";
	if (/\s/.test(host)) {
		throw new MockHospitalEnvironmentError(
			"MOCK_HOSPITAL_HOST must not contain whitespace",
		);
	}

	return {
		host,
		port: parseInteger(
			"MOCK_HOSPITAL_PORT",
			source.MOCK_HOSPITAL_PORT,
			3001,
			1,
			65_535,
		),
		logLevel: source.MOCK_HOSPITAL_LOG_LEVEL?.trim() || "info",
		databaseUrl: parseDatabaseUrl(source.MOCK_HOSPITAL_DATABASE_URL),
		databaseConnectTimeoutMs: parseInteger(
			"MOCK_HOSPITAL_DATABASE_CONNECT_TIMEOUT_MS",
			source.MOCK_HOSPITAL_DATABASE_CONNECT_TIMEOUT_MS,
			2000,
			100,
			30_000,
		),
	};
}
