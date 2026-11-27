import swagger from "@fastify/swagger";
import Fastify, { type FastifyInstance } from "fastify";
import {
	type AttemptRouteDependencies,
	registerAttemptRoutes,
} from "./http/attempt-routes.js";
import {
	type MeRouteDependencies,
	registerMeRoutes,
} from "./http/me-routes.js";
import {
	type OrderRouteDependencies,
	registerOrderRoutes,
} from "./http/order-routes.js";
import {
	type ProcessingRouteDependencies,
	registerProcessingRoutes,
} from "./http/processing-routes.js";
import {
	type ReaderRouteDependencies,
	registerReaderRoutes,
} from "./http/reader-routes.js";
import {
	type ResultRouteDependencies,
	registerResultRoutes,
} from "./http/result-routes.js";
import {
	registerStationRoutes,
	type StationRouteDependencies,
} from "./http/station-routes.js";

const statusSchema = {
	type: "object",
	additionalProperties: false,
	required: ["status"],
	properties: {
		status: { type: "string" },
	},
} as const;

export interface AppDependencies extends OrderRouteDependencies {
	listActiveSources?: MeRouteDependencies["listActiveSources"];
	patientIdentityVerificationValidityMinutes?: number;
	attempts?: AttemptRouteDependencies["attempts"];
	authenticateDevice?: ReaderRouteDependencies["authenticateDevice"];
	reader?: ReaderRouteDependencies["reader"];
	processing?: ProcessingRouteDependencies["processing"];
	results?: ResultRouteDependencies["results"];
	station?: StationRouteDependencies["station"];
	checkDatabase(): Promise<void>;
}

export interface BuildAppOptions {
	dependencies: AppDependencies;
	logger?: boolean | { level: string };
	corsOrigins?: readonly string[];
}

export async function buildApp(
	options: BuildAppOptions,
): Promise<FastifyInstance> {
	const app = Fastify({ logger: options.logger ?? false });
	const corsOrigins = new Set(options.corsOrigins ?? []);
	app.addHook("onRequest", async (request, reply) => {
		const origin = request.headers.origin;
		if (!origin || !corsOrigins.has(origin)) return;

		reply.header("access-control-allow-origin", origin);
		reply.header(
			"access-control-allow-headers",
			"authorization, content-type, idempotency-key",
		);
		reply.header("access-control-allow-methods", "GET, POST, PATCH");
		reply.header("vary", "Origin");
		if (request.method === "OPTIONS") return reply.status(204).send();
	});
	app.addSchema({
		$id: "error",
		type: "object",
		additionalProperties: false,
		required: ["code", "message"],
		properties: { code: { type: "string" }, message: { type: "string" } },
	});

	await app.register(swagger, {
		openapi: {
			openapi: "3.1.0",
			info: {
				title: "Respiratory Virus Testing Platform API",
				description:
					"Research simulation API. Not a clinically validated diagnostic system.",
				version: "0.1.0",
			},
			components: {
				securitySchemes: {
					humanBearer: { type: "http", scheme: "bearer", bearerFormat: "JWT" },
					deviceCredential: { type: "http", scheme: "Device" },
					integrationCredential: { type: "http", scheme: "Integration" },
				},
			},
		},
	});

	await registerOrderRoutes(app, {
		authenticateHuman: options.dependencies.authenticateHuman,
		orders: options.dependencies.orders,
		patientIdentityVerificationValidityMinutes:
			options.dependencies.patientIdentityVerificationValidityMinutes ?? 15,
	});
	await registerMeRoutes(app, {
		authenticateHuman: options.dependencies.authenticateHuman,
		listActiveSources: options.dependencies.listActiveSources,
	});
	if (options.dependencies.station) {
		await registerStationRoutes(app, {
			authenticateHuman: options.dependencies.authenticateHuman,
			station: options.dependencies.station,
		});
	}
	if (options.dependencies.attempts) {
		await registerAttemptRoutes(app, {
			authenticateHuman: options.dependencies.authenticateHuman,
			attempts: options.dependencies.attempts,
		});
	}
	if (options.dependencies.authenticateDevice && options.dependencies.reader) {
		await registerReaderRoutes(app, {
			authenticateDevice: options.dependencies.authenticateDevice,
			reader: options.dependencies.reader,
		});
	}
	if (options.dependencies.processing) {
		await registerProcessingRoutes(app, {
			authenticateHuman: options.dependencies.authenticateHuman,
			processing: options.dependencies.processing,
		});
	}
	if (options.dependencies.results) {
		await registerResultRoutes(app, {
			authenticateHuman: options.dependencies.authenticateHuman,
			results: options.dependencies.results,
		});
	}

	app.get(
		"/health",
		{
			schema: {
				tags: ["system"],
				summary: "Process liveness",
				response: { 200: statusSchema },
			},
		},
		async () => ({ status: "ok" }),
	);

	app.get(
		"/ready",
		{
			schema: {
				tags: ["system"],
				summary: "Dependency readiness",
				response: { 200: statusSchema, 503: statusSchema },
			},
		},
		async (_request, reply) => {
			try {
				await options.dependencies.checkDatabase();
				return { status: "ready" };
			} catch {
				return reply.status(503).send({ status: "not_ready" });
			}
		},
	);

	app.get(
		"/openapi.json",
		{
			schema: {
				hide: true,
			},
		},
		async () => app.swagger(),
	);

	return app;
}
