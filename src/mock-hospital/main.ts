import { buildMockHospitalApp } from "./app.js";
import { parseMockHospitalEnvironment } from "./environment.js";
import { createMemoryMockPatientRepository } from "./memory-patient-repository.js";
import { createPostgresMockPatientRepository } from "./postgres-patient-repository.js";

const environment = parseMockHospitalEnvironment(process.env);
const repository =
	environment.mode === "memory"
		? createMemoryMockPatientRepository()
		: createPostgresMockPatientRepository(
				environment.databaseUrl as string,
				environment.databaseConnectTimeoutMs,
			);
const app = await buildMockHospitalApp({
	repository,
	logger: { level: environment.logLevel },
});

let shuttingDown = false;

async function shutdown(signal: NodeJS.Signals): Promise<void> {
	if (shuttingDown) return;
	shuttingDown = true;
	app.log.info({ signal }, "shutting down mock hospital");
	await app.close();
	await repository.close();
}

process.once("SIGINT", () => void shutdown("SIGINT"));
process.once("SIGTERM", () => void shutdown("SIGTERM"));

try {
	await app.listen({ host: environment.host, port: environment.port });
} catch (error) {
	app.log.error(error, "mock hospital failed to start");
	await repository.close();
	process.exitCode = 1;
}
