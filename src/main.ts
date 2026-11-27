import { PostgresAttemptRepository } from "./adapters/attempts/postgres-attempt-repository.js";
import { PostgresAttemptTimeoutRepository } from "./adapters/attempts/postgres-attempt-timeout-repository.js";
import { PostgresDeviceCredentialRepository } from "./adapters/auth/postgres-device-credential-repository.js";
import { PostgresHumanIdentityRepository } from "./adapters/auth/postgres-human-identity-repository.js";
import { HttpMockHospitalAdapter } from "./adapters/hospital/mock/http-mock-hospital-adapter.js";
import { PostgresReaderIngestionRepository } from "./adapters/ingestion/postgres-reader-ingestion-repository.js";
import { PostgresOrderRepository } from "./adapters/orders/postgres-order-repository.js";
import { PostgresProcessingRepository } from "./adapters/processing/postgres-processing-repository.js";
import { PostgresResultRepository } from "./adapters/results/postgres-result-repository.js";
import { PostgresStationRepository } from "./adapters/station/postgres-station-repository.js";
import { buildApp } from "./app.js";
import { parseEnvironment } from "./config/environment.js";
import { AttemptService } from "./modules/attempts/attempt-service.js";
import { AttemptTimeoutWorker } from "./modules/attempts/attempt-timeout-worker.js";
import { DeviceCredentialService } from "./modules/auth/device-credentials.js";
import {
	createSupabaseTokenVerifier,
	HumanAuthenticator,
} from "./modules/auth/human-authentication.js";
import { ReaderIngestionService } from "./modules/ingestion/reader-ingestion.js";
import { ConfiguredHospitalPatientDirectories } from "./modules/integrations/hospital-patient-directory.js";
import { OrderService } from "./modules/orders/order-service.js";
import { ProcessingService } from "./modules/processing/processing-service.js";
import { ResultService } from "./modules/results/result-service.js";
import { StationService } from "./modules/station/station-service.js";
import { createLoggerOptions } from "./platform/logger.js";
import { createPostgresDependency } from "./platform/postgres.js";

const environment = parseEnvironment(process.env);
const database = createPostgresDependency(
	environment.databaseUrl,
	environment.databaseConnectTimeoutMs,
	{
		sslMode: environment.databaseSslMode,
		poolMax: environment.databasePoolMax,
	},
);
const humanIdentities = new PostgresHumanIdentityRepository(database.pool);
const humanAuthenticator = new HumanAuthenticator(
	createSupabaseTokenVerifier({
		issuer: environment.supabaseAuthIssuer,
		audience: environment.supabaseAuthAudience,
	}),
	humanIdentities,
);
const orderService = new OrderService(
	new PostgresOrderRepository(database.pool),
	new ConfiguredHospitalPatientDirectories(
		environment.mockHospitalSourceCode,
		new HttpMockHospitalAdapter({
			baseUrl: environment.mockHospitalBaseUrl,
			timeoutMs: environment.mockHospitalTimeoutMs,
		}),
	),
	environment.paginationCursorSecret,
);
const attemptRepository = new PostgresAttemptRepository(database.pool);
const deviceCredentials = new DeviceCredentialService(
	new PostgresDeviceCredentialRepository(database.pool),
);
const attemptService = new AttemptService(
	attemptRepository,
	deviceCredentials,
	environment.attemptTimeoutMinutes,
);
const readerService = new ReaderIngestionService(
	new PostgresReaderIngestionRepository(database.pool),
	environment.readerRawPayloadRetentionDays,
);
const processingService = new ProcessingService(
	new PostgresProcessingRepository(database.pool),
);
const resultService = new ResultService(
	new PostgresResultRepository(database.pool),
);
const stationService = new StationService(
	new PostgresStationRepository(database.pool),
	environment.paginationCursorSecret,
);
const app = await buildApp({
	dependencies: {
		checkDatabase: database.check,
		authenticateHuman: humanAuthenticator,
		listActiveSources: (sourceIds, userId) =>
			humanIdentities.listActiveSources(sourceIds, userId),
		orders: orderService,
		patientIdentityVerificationValidityMinutes:
			environment.patientIdentityVerificationValidityMinutes,
		attempts: attemptService,
		authenticateDevice: deviceCredentials,
		reader: readerService,
		processing: processingService,
		results: resultService,
		station: stationService,
	},
	logger: createLoggerOptions(environment.logLevel),
	corsOrigins: environment.corsAllowedOrigins,
});
const timeoutWorker = new AttemptTimeoutWorker(
	new PostgresAttemptTimeoutRepository(database.pool),
	environment.attemptTimeoutScanIntervalMs,
	environment.attemptTimeoutBatchSize,
	app.log,
);

let shuttingDown = false;

async function shutdown(signal: NodeJS.Signals): Promise<void> {
	if (shuttingDown) return;
	shuttingDown = true;

	app.log.info({ signal }, "shutting down");
	await timeoutWorker.stop();
	await app.close();
	await database.close();
}

process.once("SIGINT", () => {
	void shutdown("SIGINT");
});
process.once("SIGTERM", () => {
	void shutdown("SIGTERM");
});

try {
	await app.listen({ host: environment.host, port: environment.port });
	timeoutWorker.start();
} catch (error) {
	app.log.error(error, "server failed to start");
	await database.close();
	process.exitCode = 1;
}
