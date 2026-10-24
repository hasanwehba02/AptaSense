import type { FastifyInstance, FastifyRequest } from "fastify";
import type {
	AttemptService,
	DeviceStatus,
	DeviceType,
} from "../modules/attempts/attempt-service.js";
import type { HumanAuthentication } from "../modules/auth/human-authentication.js";
import { readCredential } from "../modules/auth/authorization-header.js";
import type { HumanPrincipal } from "../modules/auth/principal.js";

const authorizationHeaders = {
	type: "object",
	properties: { authorization: { type: "string", minLength: 1 } },
} as const;

const protectedResponses = {
	400: { $ref: "error#" },
	401: { $ref: "error#" },
	403: { $ref: "error#" },
	404: { $ref: "error#" },
	409: { $ref: "error#" },
	422: { $ref: "error#" },
} as const;

const attemptSchema = {
	$id: "attempt",
	type: "object",
	additionalProperties: false,
	required: [
		"id",
		"orderId",
		"sampleId",
		"deviceId",
		"startedByUserId",
		"attemptNumber",
		"status",
		"failureCode",
		"failureReason",
		"createdAt",
		"startedAt",
		"deadlineAt",
		"completedAt",
	],
	properties: {
		id: { type: "string", format: "uuid" },
		orderId: { type: "string", format: "uuid" },
		sampleId: { type: "string", format: "uuid" },
		deviceId: { anyOf: [{ type: "string", format: "uuid" }, { type: "null" }] },
		startedByUserId: {
			anyOf: [{ type: "string", format: "uuid" }, { type: "null" }],
		},
		attemptNumber: { type: "integer", minimum: 1 },
		status: { type: "string" },
		failureCode: { anyOf: [{ type: "string" }, { type: "null" }] },
		failureReason: { anyOf: [{ type: "string" }, { type: "null" }] },
		createdAt: { type: "string", format: "date-time" },
		startedAt: {
			anyOf: [{ type: "string", format: "date-time" }, { type: "null" }],
		},
		deadlineAt: {
			anyOf: [{ type: "string", format: "date-time" }, { type: "null" }],
		},
		completedAt: {
			anyOf: [{ type: "string", format: "date-time" }, { type: "null" }],
		},
	},
} as const;

const deviceSchema = {
	$id: "device",
	type: "object",
	additionalProperties: false,
	required: [
		"id",
		"deviceCode",
		"deviceType",
		"status",
		"createdAt",
		"updatedAt",
	],
	properties: {
		id: { type: "string", format: "uuid" },
		deviceCode: { type: "string" },
		deviceType: { type: "string" },
		status: { type: "string" },
		createdAt: { type: "string", format: "date-time" },
		updatedAt: { type: "string", format: "date-time" },
	},
} as const;

async function principal(
	request: FastifyRequest,
	authentication: HumanAuthentication,
): Promise<HumanPrincipal> {
	return authentication.authenticate(
		readCredential(request.headers.authorization, "human"),
	);
}

export interface AttemptRouteDependencies {
	authenticateHuman: HumanAuthentication;
	attempts: AttemptService;
}

export async function registerAttemptRoutes(
	app: FastifyInstance,
	dependencies: AttemptRouteDependencies,
): Promise<void> {
	app.addSchema(attemptSchema);
	app.addSchema(deviceSchema);

	app.post<{
		Headers: { authorization: string };
		Body: { deviceCode: string; deviceType: DeviceType; expiresAt?: string };
	}>(
		"/v1/devices",
		{
			schema: {
				tags: ["devices"],
				security: [{ humanBearer: [] }],
				headers: authorizationHeaders,
				body: {
					type: "object",
					additionalProperties: false,
					required: ["deviceCode", "deviceType"],
					properties: {
						deviceCode: {
							type: "string",
							pattern: "^[A-Z0-9][A-Z0-9_-]{1,63}$",
						},
						deviceType: {
							type: "string",
							enum: ["WOKWI_SIMULATOR", "PHYSICAL_READER"],
						},
						expiresAt: { type: "string", format: "date-time" },
					},
				},
				response: {
					201: {
						type: "object",
						additionalProperties: false,
						required: ["device", "credential"],
						properties: {
							device: { $ref: "device#" },
							credential: {
								type: "object",
								additionalProperties: false,
								required: ["id", "key", "expiresAt"],
								properties: {
									id: { type: "string", format: "uuid" },
									key: { type: "string" },
									expiresAt: {
										anyOf: [
											{ type: "string", format: "date-time" },
											{ type: "null" },
										],
									},
								},
							},
						},
					},
					...protectedResponses,
				},
			},
		},
		async (request, reply) => {
			const actor = await principal(request, dependencies.authenticateHuman);
			const result = await dependencies.attempts.registerDevice(
				actor,
				request.body.deviceCode,
				request.body.deviceType,
				request.body.expiresAt ? new Date(request.body.expiresAt) : null,
			);
			return reply.status(201).send(result);
		},
	);

	app.patch<{
		Params: { deviceId: string };
		Headers: { authorization: string };
		Body: { status: DeviceStatus };
	}>(
		"/v1/devices/:deviceId/status",
		{
			schema: {
				tags: ["devices"],
				security: [{ humanBearer: [] }],
				headers: authorizationHeaders,
				params: {
					type: "object",
					required: ["deviceId"],
					properties: { deviceId: { type: "string", format: "uuid" } },
				},
				body: {
					type: "object",
					additionalProperties: false,
					required: ["status"],
					properties: {
						status: { type: "string", enum: ["ACTIVE", "DISABLED", "RETIRED"] },
					},
				},
				response: { 200: { $ref: "device#" }, ...protectedResponses },
			},
		},
		async (request) => {
			const actor = await principal(request, dependencies.authenticateHuman);
			return dependencies.attempts.setDeviceStatus(
				actor,
				request.params.deviceId,
				request.body.status,
			);
		},
	);

	for (const kind of ["attempts", "retries"] as const) {
		app.post<{
			Params: { orderId: string };
			Headers: { authorization: string };
			Body: { sampleId: string; reason?: string };
		}>(
			`/v1/orders/:orderId/${kind}`,
			{
				schema: {
					tags: ["attempts"],
					security: [{ humanBearer: [] }],
					headers: authorizationHeaders,
					params: {
						type: "object",
						required: ["orderId"],
						properties: { orderId: { type: "string", format: "uuid" } },
					},
					body: {
						type: "object",
						additionalProperties: false,
						required:
							kind === "retries" ? ["sampleId", "reason"] : ["sampleId"],
						properties: {
							sampleId: { type: "string", format: "uuid" },
							reason: { type: "string", minLength: 1, maxLength: 1000 },
						},
					},
					response: { 201: { $ref: "attempt#" }, ...protectedResponses },
				},
			},
			async (request, reply) => {
				const actor = await principal(request, dependencies.authenticateHuman);
				const attempt =
					kind === "retries"
						? await dependencies.attempts.createRetry(
								actor,
								request.params.orderId,
								request.body.sampleId,
								request.body.reason as string,
							)
						: await dependencies.attempts.createInitial(
								actor,
								request.params.orderId,
								request.body.sampleId,
							);
				return reply.status(201).send(attempt);
			},
		);
	}

	app.get<{
		Params: { orderId: string };
		Headers: { authorization: string };
	}>(
		"/v1/orders/:orderId/attempts",
		{
			schema: {
				tags: ["attempts"],
				security: [{ humanBearer: [] }],
				headers: authorizationHeaders,
				params: {
					type: "object",
					required: ["orderId"],
					properties: { orderId: { type: "string", format: "uuid" } },
				},
				response: {
					200: { type: "array", items: { $ref: "attempt#" } },
					...protectedResponses,
				},
			},
		},
		async (request) => {
			const actor = await principal(request, dependencies.authenticateHuman);
			return dependencies.attempts.list(actor, request.params.orderId);
		},
	);

	for (const action of ["start", "fail", "cancel"] as const) {
		app.post<{
			Params: { attemptId: string };
			Headers: { authorization: string };
			Body: { deviceId?: string; failureCode?: string; reason?: string };
		}>(
			`/v1/attempts/:attemptId/${action}`,
			{
				schema: {
					tags: ["attempts"],
					security: [{ humanBearer: [] }],
					headers: authorizationHeaders,
					params: {
						type: "object",
						required: ["attemptId"],
						properties: { attemptId: { type: "string", format: "uuid" } },
					},
					body: {
						type: "object",
						additionalProperties: false,
						required:
							action === "start"
								? ["deviceId"]
								: action === "fail"
									? ["failureCode", "reason"]
									: ["reason"],
						properties: {
							deviceId: { type: "string", format: "uuid" },
							failureCode: { type: "string", minLength: 1, maxLength: 100 },
							reason: { type: "string", minLength: 1, maxLength: 1000 },
						},
					},
					response: { 200: { $ref: "attempt#" }, ...protectedResponses },
				},
			},
			async (request) => {
				const actor = await principal(request, dependencies.authenticateHuman);
				if (action === "start") {
					return dependencies.attempts.start(
						actor,
						request.params.attemptId,
						request.body.deviceId as string,
					);
				}
				if (action === "fail") {
					return dependencies.attempts.fail(
						actor,
						request.params.attemptId,
						request.body.failureCode as string,
						request.body.reason as string,
					);
				}
				return dependencies.attempts.cancel(
					actor,
					request.params.attemptId,
					request.body.reason as string,
				);
			},
		);
	}
}
