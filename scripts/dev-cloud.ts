import { type ChildProcess, spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { createServer } from "node:net";
import { homedir } from "node:os";
import { dirname, resolve } from "node:path";
import { parseEnv } from "node:util";
import { parseEnvironment } from "../src/config/environment.js";

const BACKEND_PORT = 3000;
const MOCK_HOSPITAL_PORT = 3001;
const VITE_PORT = 5173;
const CLOUD_AUTH_ISSUER = "https://flpnmawomtpyvzjjmxoq.supabase.co/auth/v1";

export class CloudLauncherError extends Error {}

export interface CloudProfilePaths {
	backendEnvironmentFile: string;
	certificateFile: string;
}

export function resolveCloudProfilePaths(
	environment: NodeJS.ProcessEnv,
	homeDirectory: string = homedir(),
): CloudProfilePaths {
	const backendEnvironmentFile =
		environment.RESPIRATORY_CLOUD_ENV_FILE ??
		resolve(
			homeDirectory,
			".config/respiratory-virus-platform/respiratory-backend.env",
		);
	return {
		backendEnvironmentFile,
		certificateFile:
			environment.RESPIRATORY_CLOUD_CA_FILE ??
			resolve(dirname(backendEnvironmentFile), "supabase-prod-ca-2021.crt"),
	};
}

export function buildCloudEnvironment(
	baseEnvironment: NodeJS.ProcessEnv,
	profileEnvironment: NodeJS.ProcessEnv,
	certificateFile: string,
): NodeJS.ProcessEnv {
	return {
		...baseEnvironment,
		...profileEnvironment,
		NODE_EXTRA_CA_CERTS: certificateFile,
	};
}

export function validateCloudEnvironment(
	environment: NodeJS.ProcessEnv,
	fileExists: (path: string) => boolean = existsSync,
): void {
	let configuration: ReturnType<typeof parseEnvironment>;
	try {
		configuration = parseEnvironment(environment);
	} catch (error) {
		const message =
			error instanceof Error ? error.message : "invalid environment";
		throw new CloudLauncherError(`Cloud startup blocked: ${message}`);
	}
	const databaseUrl = new URL(configuration.databaseUrl);
	const errors: string[] = [];

	if (configuration.port !== BACKEND_PORT)
		errors.push(`PORT must be ${BACKEND_PORT}`);
	if (configuration.mockHospitalBaseUrl !== "http://127.0.0.1:3001") {
		errors.push("MOCK_HOSPITAL_BASE_URL must be http://127.0.0.1:3001");
	}
	if (configuration.databaseSslMode !== "verify-full") {
		errors.push("DATABASE_SSL_MODE must be verify-full");
	}
	if (configuration.databasePoolMax !== 1)
		errors.push("DATABASE_POOL_MAX must be 1");
	if (configuration.supabaseAuthIssuer !== CLOUD_AUTH_ISSUER) {
		errors.push(
			"SUPABASE_AUTH_ISSUER must target the configured Supabase Cloud project",
		);
	}
	if (!databaseUrl.username.startsWith("respiratory_backend.")) {
		errors.push(
			"DATABASE_URL must use the restricted respiratory_backend login",
		);
	}
	const certificatePath = environment.NODE_EXTRA_CA_CERTS;
	if (!certificatePath || !fileExists(certificatePath)) {
		errors.push(
			"NODE_EXTRA_CA_CERTS must reference the trusted Supabase CA file",
		);
	}
	if (errors.length > 0) {
		throw new CloudLauncherError(`Cloud startup blocked: ${errors.join("; ")}`);
	}
}

export async function assertPortAvailable(port: number): Promise<void> {
	await new Promise<void>((resolvePromise, reject) => {
		const server = createServer();
		server.once("error", () =>
			reject(
				new CloudLauncherError(`Cloud startup blocked: port ${port} is in use`),
			),
		);
		server.listen({ host: "127.0.0.1", port }, () => {
			server.close((error) => (error ? reject(error) : resolvePromise()));
		});
	});
}

export function stopChildren(children: readonly ChildProcess[]): void {
	for (const child of children) {
		if (child.exitCode === null && !child.killed) child.kill("SIGTERM");
	}
}

async function waitForReady(name: string, url: string): Promise<void> {
	for (let attempt = 0; attempt < 100; attempt += 1) {
		try {
			if ((await fetch(url)).ok) {
				console.log(`[dev:cloud] ${name} ready`);
				return;
			}
		} catch {
			// The process is still starting.
		}
		await new Promise((resolvePromise) => setTimeout(resolvePromise, 100));
	}
	throw new CloudLauncherError(
		`Cloud startup failed: ${name} did not become ready`,
	);
}

async function main(): Promise<void> {
	const root = process.cwd();
	const localEnvironmentFile = resolve(root, ".env");
	const webEnvironmentFile = resolve(root, "web/.env.cloud.local");
	const profilePaths = resolveCloudProfilePaths(process.env);
	if (!existsSync(localEnvironmentFile)) {
		throw new CloudLauncherError(
			"Cloud startup blocked: ignored .env is required",
		);
	}
	if (!existsSync(profilePaths.backendEnvironmentFile)) {
		throw new CloudLauncherError(
			"Cloud startup blocked: protected Cloud backend profile is required",
		);
	}
	if (!existsSync(profilePaths.certificateFile)) {
		throw new CloudLauncherError(
			"Cloud startup blocked: trusted Supabase CA file is required",
		);
	}
	if (!existsSync(webEnvironmentFile)) {
		throw new CloudLauncherError(
			"Cloud startup blocked: ignored web/.env.cloud.local is required",
		);
	}

	const cloudEnvironment = buildCloudEnvironment(
		process.env,
		parseEnv(readFileSync(localEnvironmentFile, "utf8")),
		profilePaths.certificateFile,
	);
	const configuredCloudEnvironment = buildCloudEnvironment(
		cloudEnvironment,
		parseEnv(readFileSync(profilePaths.backendEnvironmentFile, "utf8")),
		profilePaths.certificateFile,
	);
	validateCloudEnvironment(configuredCloudEnvironment);
	await Promise.all(
		[BACKEND_PORT, MOCK_HOSPITAL_PORT, VITE_PORT].map(assertPortAvailable),
	);

	const shared = {
		cwd: root,
		env: configuredCloudEnvironment,
		stdio: "inherit" as const,
	};
	const children = [
		spawn(
			process.execPath,
			["--import", "tsx", "--watch", "src/main.ts"],
			shared,
		),
		spawn(
			process.execPath,
			["--import", "tsx", "--watch", "src/mock-hospital/main.ts"],
			{
				...shared,
				env: {
					...configuredCloudEnvironment,
					MOCK_HOSPITAL_MODE: "memory",
					MOCK_HOSPITAL_HOST: "127.0.0.1",
					MOCK_HOSPITAL_PORT: String(MOCK_HOSPITAL_PORT),
				},
			},
		),
		spawn(
			process.execPath,
			[
				"node_modules/vite/bin/vite.js",
				"--mode",
				"cloud",
				"--port",
				String(VITE_PORT),
				"--strictPort",
			],
			{ ...shared, cwd: resolve(root, "web") },
		),
	];

	let stopping = false;
	const stop = (reason: string) => {
		if (stopping) return;
		stopping = true;
		console.log(`[dev:cloud] stopping services (${reason})`);
		stopChildren(children);
	};
	process.once("SIGINT", () => stop("SIGINT"));
	process.once("SIGTERM", () => stop("SIGTERM"));
	for (const child of children) {
		child.once("error", () => stop("failed to start"));
		child.once("exit", (code, signal) => {
			if (!stopping) stop(`child exited (${signal ?? code ?? "unknown"})`);
		});
	}
	console.log(
		"[dev:cloud] starting backend :3000, mock hospital :3001, Vite :5173",
	);
	void Promise.all([
		waitForReady("backend health", "http://127.0.0.1:3000/health"),
		waitForReady("backend database", "http://127.0.0.1:3000/ready"),
		waitForReady("mock hospital", "http://127.0.0.1:3001/ready"),
		waitForReady("Vite", "http://localhost:5173"),
	]).catch((error: unknown) => {
		const message =
			error instanceof Error ? error.message : "readiness check failed";
		console.error(`[dev:cloud] ${message}`);
		process.exitCode = 1;
		stop("readiness check failed");
	});
}

if (
	process.argv[1] &&
	resolve(process.argv[1]) === resolve(import.meta.filename)
) {
	main().catch((error: unknown) => {
		const message =
			error instanceof Error ? error.message : "Cloud startup blocked";
		console.error(`[dev:cloud] ${message}`);
		process.exitCode = 1;
	});
}
