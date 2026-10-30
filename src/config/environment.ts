const NODE_ENV_VALUES = ["development", "test", "production"] as const;
const LOG_LEVEL_VALUES = [
	"fatal",
	"error",
	"warn",
	"info",
	"debug",
	"trace",
	"silent",
] as const;
const DATABASE_SSL_MODE_VALUES = ["disable", "require", "verify-full"] as const;

type NodeEnvironment = (typeof NODE_ENV_VALUES)[number];
type LogLevel = (typeof LOG_LEVEL_VALUES)[number];
export type DatabaseSslMode = (typeof DATABASE_SSL_MODE_VALUES)[number];

export interface Environment {
	nodeEnv: NodeEnvironment;
	host: string;
	port: number;
	logLevel: LogLevel;
	databaseUrl: string;
	databaseConnectTimeoutMs: number;
	databaseSslMode: DatabaseSslMode;
	databasePoolMax: number;
	supabaseAuthIssuer: string;
	supabaseAuthAudience: string;
	paginationCursorSecret: string;
	mockHospitalBaseUrl: string;
	mockHospitalSourceCode: string;
	mockHospitalTimeoutMs: number;
	patientIdentityVerificationValidityMinutes: number;
	attemptTimeoutMinutes: number;
	attemptTimeoutScanIntervalMs: number;
	attemptTimeoutBatchSize: number;
	readerRawPayloadRetentionDays: number;
	corsAllowedOrigins: string[];
}

export class EnvironmentError extends Error {
	override readonly name = "EnvironmentError";
}

function parseChoice<T extends string>(
	name: string,
	value: string | undefined,
	allowed: readonly T[],
	fallback: T,
): T {
	const selected = value ?? fallback;
	if (!allowed.includes(selected as T)) {
		throw new EnvironmentError(`${name} must be one of: ${allowed.join(", ")}`);
	}
	return selected as T;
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
		throw new EnvironmentError(
			`${name} must be an integer from ${minimum} to ${maximum}`,
		);
	}
	const parsed = Number(selected);
	if (!Number.isSafeInteger(parsed) || parsed < minimum || parsed > maximum) {
		throw new EnvironmentError(
			`${name} must be an integer from ${minimum} to ${maximum}`,
		);
	}
	return parsed;
}

function parseDatabaseUrl(value: string | undefined): string {
	if (!value) {
		throw new EnvironmentError("DATABASE_URL is required");
	}

	let url: URL;
	try {
		url = new URL(value);
	} catch {
		throw new EnvironmentError("DATABASE_URL must be a valid PostgreSQL URL");
	}

	if (url.protocol !== "postgres:" && url.protocol !== "postgresql:") {
		throw new EnvironmentError(
			"DATABASE_URL must use the postgres or postgresql protocol",
		);
	}

	if (
		[...url.searchParams.keys()].some((name) =>
			name.toLowerCase().startsWith("ssl"),
		)
	) {
		throw new EnvironmentError(
			"DATABASE_URL must not contain SSL query parameters; configure TLS with DATABASE_SSL_MODE",
		);
	}

	return value;
}

function parseDatabaseSslMode(
	value: string | undefined,
	databaseUrl: string,
): DatabaseSslMode {
	const hostname = new URL(databaseUrl).hostname;
	const loopback = ["127.0.0.1", "localhost", "[::1]", "::1"].includes(
		hostname,
	);
	const mode = parseChoice(
		"DATABASE_SSL_MODE",
		value,
		DATABASE_SSL_MODE_VALUES,
		loopback ? "disable" : "verify-full",
	);
	if (!loopback && mode !== "verify-full") {
		throw new EnvironmentError(
			"DATABASE_SSL_MODE must be verify-full for non-loopback database hosts",
		);
	}
	return mode;
}

function parseAuthIssuer(
	name: string,
	value: string | undefined,
	nodeEnv: NodeEnvironment,
): string {
	if (!value) throw new EnvironmentError(`${name} is required`);

	let url: URL;
	try {
		url = new URL(value);
	} catch {
		throw new EnvironmentError(`${name} must be a valid HTTP or HTTPS URL`);
	}

	const loopback = ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
	if (
		url.protocol !== "https:" &&
		!(url.protocol === "http:" && loopback && nodeEnv !== "production")
	) {
		throw new EnvironmentError(
			`${name} must use HTTPS except on loopback outside production`,
		);
	}

	return value.replace(/\/$/, "");
}

function parseSecret(name: string, value: string | undefined): string {
	if (!value || Buffer.byteLength(value, "utf8") < 32) {
		throw new EnvironmentError(`${name} must be at least 32 bytes`);
	}
	return value;
}

function parseServiceUrl(name: string, value: string | undefined): string {
	if (!value) throw new EnvironmentError(`${name} is required`);
	let url: URL;
	try {
		url = new URL(value);
	} catch {
		throw new EnvironmentError(`${name} must be a valid HTTP or HTTPS URL`);
	}
	const localHttp =
		url.protocol === "http:" &&
		["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
	if (url.protocol !== "https:" && !localHttp) {
		throw new EnvironmentError(`${name} must use HTTPS except on loopback`);
	}
	return value.replace(/\/$/, "");
}

function parseCorsAllowedOrigins(value: string | undefined): string[] {
	if (!value) return [];
	return [...new Set(value.split(",").map((origin) => origin.trim()))].map(
		(origin) => {
			let url: URL;
			try {
				url = new URL(origin);
			} catch {
				throw new EnvironmentError(
					"CORS_ALLOWED_ORIGINS must contain valid origins",
				);
			}
			if (
				url.origin !== origin ||
				url.protocol !== "http:" ||
				!["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)
			) {
				throw new EnvironmentError(
					"CORS_ALLOWED_ORIGINS supports loopback HTTP origins only",
				);
			}
			return origin;
		},
	);
}

export function parseEnvironment(source: NodeJS.ProcessEnv): Environment {
	const nodeEnv = parseChoice(
		"NODE_ENV",
		source.NODE_ENV,
		NODE_ENV_VALUES,
		"development",
	);
	const host = source.HOST?.trim() || "127.0.0.1";
	if (/\s/.test(host)) {
		throw new EnvironmentError("HOST must not contain whitespace");
	}
	const mockHospitalSourceCode =
		source.MOCK_HOSPITAL_SOURCE_CODE?.trim() || "MOCK_HOSPITAL_DEMO";
	if (!/^[A-Z][A-Z0-9_]{1,63}$/.test(mockHospitalSourceCode)) {
		throw new EnvironmentError("MOCK_HOSPITAL_SOURCE_CODE has invalid format");
	}
	const databaseUrl = parseDatabaseUrl(source.DATABASE_URL);

	return {
		nodeEnv,
		host,
		port: parseInteger("PORT", source.PORT, 3000, 1, 65_535),
		logLevel: parseChoice(
			"LOG_LEVEL",
			source.LOG_LEVEL,
			LOG_LEVEL_VALUES,
			"info",
		),
		databaseUrl,
		databaseConnectTimeoutMs: parseInteger(
			"DATABASE_CONNECT_TIMEOUT_MS",
			source.DATABASE_CONNECT_TIMEOUT_MS,
			2000,
			100,
			30_000,
		),
		databaseSslMode: parseDatabaseSslMode(
			source.DATABASE_SSL_MODE,
			databaseUrl,
		),
		databasePoolMax: parseInteger(
			"DATABASE_POOL_MAX",
			source.DATABASE_POOL_MAX,
			5,
			1,
			5,
		),
		supabaseAuthIssuer: parseAuthIssuer(
			"SUPABASE_AUTH_ISSUER",
			source.SUPABASE_AUTH_ISSUER,
			nodeEnv,
		),
		supabaseAuthAudience:
			source.SUPABASE_AUTH_AUDIENCE?.trim() || "authenticated",
		paginationCursorSecret: parseSecret(
			"PAGINATION_CURSOR_SECRET",
			source.PAGINATION_CURSOR_SECRET,
		),
		mockHospitalBaseUrl: parseServiceUrl(
			"MOCK_HOSPITAL_BASE_URL",
			source.MOCK_HOSPITAL_BASE_URL ?? "http://127.0.0.1:3001",
		),
		mockHospitalSourceCode,
		mockHospitalTimeoutMs: parseInteger(
			"MOCK_HOSPITAL_TIMEOUT_MS",
			source.MOCK_HOSPITAL_TIMEOUT_MS,
			2000,
			100,
			30_000,
		),
		patientIdentityVerificationValidityMinutes: parseInteger(
			"PATIENT_IDENTITY_VERIFICATION_VALIDITY_MINUTES",
			source.PATIENT_IDENTITY_VERIFICATION_VALIDITY_MINUTES,
			15,
			1,
			60,
		),
		attemptTimeoutMinutes: parseInteger(
			"ATTEMPT_TIMEOUT_MINUTES",
			source.ATTEMPT_TIMEOUT_MINUTES,
			15,
			1,
			1440,
		),
		attemptTimeoutScanIntervalMs: parseInteger(
			"ATTEMPT_TIMEOUT_SCAN_INTERVAL_MS",
			source.ATTEMPT_TIMEOUT_SCAN_INTERVAL_MS,
			30_000,
			1000,
			3_600_000,
		),
		attemptTimeoutBatchSize: parseInteger(
			"ATTEMPT_TIMEOUT_BATCH_SIZE",
			source.ATTEMPT_TIMEOUT_BATCH_SIZE,
			100,
			1,
			1000,
		),
		readerRawPayloadRetentionDays: parseInteger(
			"READER_RAW_PAYLOAD_RETENTION_DAYS",
			source.READER_RAW_PAYLOAD_RETENTION_DAYS,
			30,
			0,
			3650,
		),
		corsAllowedOrigins: parseCorsAllowedOrigins(source.CORS_ALLOWED_ORIGINS),
	};
}
