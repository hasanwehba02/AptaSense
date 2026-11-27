import type { FastifyInstance, FastifyRequest } from "fastify";
import {
	AuthenticationSchemeError,
	readCredential,
} from "../modules/auth/authorization-header.js";
import { DeviceAuthenticationError } from "../modules/auth/device-credentials.js";
import {
	AuthenticationError,
	type HumanAuthentication,
} from "../modules/auth/human-authentication.js";
import type { HumanPrincipal } from "../modules/auth/principal.js";
import { ReaderIngestionError } from "../modules/ingestion/reader-ingestion.js";
import {
	type OrderService,
	type OrderStatus,
	OrderWorkflowError,
} from "../modules/orders/order-service.js";

const errorSchema = {
	type: "object",
	additionalProperties: false,
	required: ["code", "message"],
	properties: {
		code: { type: "string" },
		message: { type: "string" },
	},
} as const;

const tcNumberSchema = { type: "string", pattern: "^\\d{11}$" } as const;
const dateOfBirthSchema = { type: "string", format: "date" } as const;

const sampleSchema = {
	type: "object",
	additionalProperties: false,
	required: [
		"id",
		"orderId",
		"sampleCode",
		"sampleType",
		"status",
		"collectedAt",
		"createdAt",
	],
	properties: {
		id: { type: "string", format: "uuid" },
		orderId: { type: "string", format: "uuid" },
		sampleCode: { type: "string" },
		sampleType: { type: "string", const: "NASAL_SWAB" },
		status: { type: "string" },
		collectedAt: {
			anyOf: [{ type: "string", format: "date-time" }, { type: "null" }],
		},
		createdAt: { type: "string", format: "date-time" },
	},
} as const;

const orderSchema = {
	type: "object",
	additionalProperties: false,
	required: [
		"id",
		"integrationSourceId",
		"integrationSourceCode",
		"externalPatientId",
		"externalOrderId",
		"panelType",
		"priority",
		"status",
		"latestOutcome",
		"version",
		"orderedAt",
		"samples",
	],
	properties: {
		id: { type: "string", format: "uuid" },
		integrationSourceId: { type: "string", format: "uuid" },
		testId: { type: "string" },
		registeredPatient: { type: "boolean" },
		integrationSourceCode: { type: "string" },
		externalPatientId: { type: "string" },
		externalOrderId: { anyOf: [{ type: "string" }, { type: "null" }] },
		panelType: { type: "string", const: "RESPIRATORY_8" },
		priority: { type: "string", enum: ["ROUTINE", "URGENT"] },
		status: { type: "string" },
		latestOutcome: { anyOf: [{ type: "string" }, { type: "null" }] },
		version: { type: "integer", minimum: 1 },
		orderedAt: { type: "string", format: "date-time" },
		samples: { type: "array", items: sampleSchema },
	},
} as const;

const orderStatusSchema = {
	type: "string",
	enum: [
		"REQUESTED",
		"IN_PROGRESS",
		"COMPLETED",
		"PARTIAL",
		"FAILED",
		"CANCELLED",
		"CLOSED",
	],
} as const;

const worklistOrderSchema = {
	type: "object",
	additionalProperties: false,
	required: [
		"id",
		"integrationSourceCode",
		"externalPatientId",
		"externalOrderId",
		"priority",
		"status",
		"latestOutcome",
		"resultAvailability",
		"version",
		"orderedAt",
		"updatedAt",
	],
	properties: {
		id: { type: "string", format: "uuid" },
		integrationSourceCode: { type: "string" },
		testId: { type: "string" },
		externalPatientId: { type: "string" },
		externalOrderId: { anyOf: [{ type: "string" }, { type: "null" }] },
		priority: { type: "string", enum: ["ROUTINE", "URGENT"] },
		status: orderStatusSchema,
		latestOutcome: {
			anyOf: [
				{ type: "string", enum: ["COMPLETE", "PARTIAL", "FAILED"] },
				{ type: "null" },
			],
		},
		resultAvailability: {
			type: "string",
			enum: ["NONE", "CURRENT", "HISTORICAL_ONLY"],
		},
		version: { type: "integer", minimum: 1 },
		orderedAt: { type: "string", format: "date-time" },
		updatedAt: { type: "string", format: "date-time" },
	},
} as const;

const protectedResponses = {
	400: errorSchema,
	401: errorSchema,
	403: errorSchema,
	404: errorSchema,
	409: errorSchema,
	422: errorSchema,
	429: errorSchema,
	503: errorSchema,
} as const;

const authorizationHeaders = {
	type: "object",
	properties: {
		authorization: { type: "string", minLength: 1 },
	},
} as const;

const orderParams = {
	type: "object",
	additionalProperties: false,
	required: ["orderId"],
	properties: { orderId: { type: "string", format: "uuid" } },
} as const;

export interface OrderRouteDependencies {
	authenticateHuman: HumanAuthentication;
	orders: Pick<
		OrderService,
		| "create"
		| "list"
		| "get"
		| "registerSample"
		| "verifySample"
		| "cancel"
		| "close"
	> &
		Partial<Pick<OrderService, "verifyPatientIdentity" | "resolvePatient">>;
	patientIdentityVerificationValidityMinutes?: number;
}

async function principal(
	request: FastifyRequest,
	authentication: HumanAuthentication,
): Promise<HumanPrincipal> {
	return authentication.authenticate(
		readCredential(request.headers.authorization, "human"),
	);
}

export async function registerOrderRoutes(
	app: FastifyInstance,
	dependencies: OrderRouteDependencies,
): Promise<void> {
	app.setErrorHandler((error, _request, reply) => {
		if (
			error instanceof AuthenticationError ||
			error instanceof AuthenticationSchemeError ||
			error instanceof DeviceAuthenticationError
		) {
			return reply
				.status(401)
				.send({ code: "UNAUTHENTICATED", message: "Authentication failed" });
		}
		if (error instanceof OrderWorkflowError) {
			return reply
				.status(error.statusCode)
				.send({ code: error.code, message: error.message });
		}
		if (error instanceof ReaderIngestionError) {
			return reply
				.status(error.statusCode)
				.send({ code: error.code, message: error.message });
		}
		const transportCode =
			typeof error === "object" && error !== null && "code" in error
				? error.code
				: null;
		if (transportCode === "FST_ERR_CTP_BODY_TOO_LARGE") {
			return reply
				.status(413)
				.send({ code: "PAYLOAD_TOO_LARGE", message: "Payload exceeds 64 KiB" });
		}
		if (transportCode === "FST_ERR_CTP_INVALID_JSON_BODY") {
			return reply
				.status(400)
				.send({ code: "MALFORMED_JSON", message: "Malformed JSON" });
		}
		if (typeof error === "object" && error !== null && "validation" in error) {
			return reply.status(400).send({
				code: "VALIDATION_ERROR",
				message: "Request validation failed",
			});
		}
		app.log.error(error, "request failed");
		return reply
			.status(500)
			.send({ code: "INTERNAL_ERROR", message: "Request failed" });
	});

	app.post<{
		Headers: { authorization: string };
		Body: { sourceCode: string; tcNumber: string; dateOfBirth: string };
	}>(
		"/v1/patients/intake",
		{
			schema: {
				tags: ["orders"],
				security: [{ humanBearer: [] }],
				headers: authorizationHeaders,
				body: {
					type: "object",
					additionalProperties: false,
					required: ["sourceCode", "tcNumber", "dateOfBirth"],
					properties: {
						sourceCode: { type: "string", pattern: "^[A-Z][A-Z0-9_]{1,63}$" },
						tcNumber: tcNumberSchema,
						dateOfBirth: dateOfBirthSchema,
					},
				},
				response: {
					200: {
						type: "object",
						additionalProperties: false,
						required: ["patientId", "history"],
						properties: {
							patientId: { type: "string" },
							history: {
								type: "array",
								items: {
									type: "object",
									additionalProperties: false,
									required: [
										"id",
										"testId",
										"orderedAt",
										"status",
										"latestOutcome",
									],
									properties: {
										id: {
											anyOf: [
												{ type: "string", format: "uuid" },
												{ type: "null" },
											],
										},
										testId: { type: "string" },
										orderedAt: { type: "string", format: "date-time" },
										status: { type: "string" },
										latestOutcome: {
											anyOf: [{ type: "string" }, { type: "null" }],
										},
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
			reply.header("cache-control", "private, no-store");
			const actor = await principal(request, dependencies.authenticateHuman);
			if (!dependencies.orders.resolvePatient)
				throw new OrderWorkflowError(
					503,
					"REGISTRY_UNAVAILABLE",
					"Patient registration is unavailable",
				);
			return dependencies.orders.resolvePatient({
				...request.body,
				principal: actor,
			});
		},
	);

	app.post<{
		Headers: { authorization: string; "idempotency-key": string };
		Body: {
			sourceCode: string;
			externalPatientId: string;
			dateOfBirth?: string;
			tcNumber?: string;
			externalOrderId?: string;
			priority?: "ROUTINE" | "URGENT";
		};
	}>(
		"/v1/orders",
		{
			schema: {
				tags: ["orders"],
				security: [{ humanBearer: [] }],
				headers: {
					...authorizationHeaders,
					required: ["idempotency-key"],
					properties: {
						...authorizationHeaders.properties,
						"idempotency-key": { type: "string", minLength: 1, maxLength: 200 },
					},
				},
				body: {
					type: "object",
					additionalProperties: false,
					required: ["sourceCode", "externalPatientId"],
					properties: {
						sourceCode: { type: "string", pattern: "^[A-Z][A-Z0-9_]{1,63}$" },
						externalPatientId: { type: "string", minLength: 1, maxLength: 256 },
						dateOfBirth: dateOfBirthSchema,
						tcNumber: tcNumberSchema,
						externalOrderId: { type: "string", minLength: 1, maxLength: 256 },
						priority: { type: "string", enum: ["ROUTINE", "URGENT"] },
					},
				},
				response: { 200: orderSchema, 201: orderSchema, ...protectedResponses },
			},
		},
		async (request, reply) => {
			const actor = await principal(request, dependencies.authenticateHuman);
			const result = await dependencies.orders.create({
				principal: actor,
				sourceCode: request.body.sourceCode,
				externalPatientId: request.body.externalPatientId,
				...(request.body.tcNumber === undefined
					? {}
					: { tcNumber: request.body.tcNumber }),
				...(request.body.dateOfBirth === undefined
					? {}
					: { dateOfBirth: request.body.dateOfBirth }),
				...(request.body.externalOrderId === undefined
					? {}
					: { externalOrderId: request.body.externalOrderId }),
				priority: request.body.priority ?? "ROUTINE",
				idempotencyKey: request.headers["idempotency-key"],
			});
			return reply.status(result.replayed ? 200 : 201).send(result.order);
		},
	);

	app.get<{
		Headers: { authorization: string };
		Querystring: {
			sourceCode?: string;
			status?: OrderStatus;
			orderedFrom?: string;
			orderedBefore?: string;
			limit?: number;
			cursor?: string;
		};
	}>(
		"/v1/orders",
		{
			schema: {
				tags: ["orders"],
				summary: "List the authorized doctor order worklist",
				security: [{ humanBearer: [] }],
				headers: authorizationHeaders,
				querystring: {
					type: "object",
					additionalProperties: false,
					properties: {
						sourceCode: {
							type: "string",
							pattern: "^[A-Z][A-Z0-9_]{1,63}$",
						},
						status: orderStatusSchema,
						orderedFrom: { type: "string", format: "date-time" },
						orderedBefore: { type: "string", format: "date-time" },
						limit: { type: "integer", minimum: 1, maximum: 100, default: 25 },
						cursor: { type: "string", minLength: 1, maxLength: 2048 },
					},
				},
				response: {
					200: {
						type: "object",
						additionalProperties: false,
						required: ["items", "nextCursor"],
						properties: {
							items: { type: "array", items: worklistOrderSchema },
							nextCursor: {
								anyOf: [{ type: "string" }, { type: "null" }],
							},
						},
					},
					...protectedResponses,
				},
			},
		},
		async (request, reply) => {
			reply.header("cache-control", "private, no-store");
			const actor = await principal(request, dependencies.authenticateHuman);
			return dependencies.orders.list(actor, {
				...(request.query.sourceCode
					? { sourceCode: request.query.sourceCode }
					: {}),
				...(request.query.status ? { status: request.query.status } : {}),
				...(request.query.orderedFrom
					? { orderedFrom: new Date(request.query.orderedFrom) }
					: {}),
				...(request.query.orderedBefore
					? { orderedBefore: new Date(request.query.orderedBefore) }
					: {}),
				limit: request.query.limit ?? 25,
				...(request.query.cursor ? { cursor: request.query.cursor } : {}),
			});
		},
	);

	app.get<{ Params: { orderId: string }; Headers: { authorization: string } }>(
		"/v1/orders/:orderId",
		{
			schema: {
				tags: ["orders"],
				security: [{ humanBearer: [] }],
				headers: authorizationHeaders,
				params: orderParams,
				response: { 200: orderSchema, ...protectedResponses },
			},
		},
		async (request) => {
			const actor = await principal(request, dependencies.authenticateHuman);
			return dependencies.orders.get(actor, request.params.orderId);
		},
	);

	app.post<{
		Params: { orderId: string };
		Headers: { authorization: string };
		Body: { sampleCode: string; collectedAt?: string };
	}>(
		"/v1/orders/:orderId/samples",
		{
			schema: {
				tags: ["samples"],
				security: [{ humanBearer: [] }],
				headers: authorizationHeaders,
				params: orderParams,
				body: {
					type: "object",
					additionalProperties: false,
					required: ["sampleCode"],
					properties: {
						sampleCode: { type: "string", minLength: 1, maxLength: 128 },
						collectedAt: { type: "string", format: "date-time" },
					},
				},
				response: { 201: sampleSchema, ...protectedResponses },
			},
		},
		async (request, reply) => {
			const actor = await principal(request, dependencies.authenticateHuman);
			const sample = await dependencies.orders.registerSample({
				principal: actor,
				orderId: request.params.orderId,
				sampleCode: request.body.sampleCode,
				...(request.body.collectedAt
					? { collectedAt: new Date(request.body.collectedAt) }
					: {}),
			});
			return reply.status(201).send(sample);
		},
	);

	app.post<{
		Params: { orderId: string; sampleId: string };
		Headers: { authorization: string };
	}>(
		"/v1/orders/:orderId/samples/:sampleId/verify",
		{
			schema: {
				tags: ["samples"],
				security: [{ humanBearer: [] }],
				headers: authorizationHeaders,
				params: {
					type: "object",
					additionalProperties: false,
					required: ["orderId", "sampleId"],
					properties: {
						orderId: { type: "string", format: "uuid" },
						sampleId: { type: "string", format: "uuid" },
					},
				},
				response: { 200: sampleSchema, ...protectedResponses },
			},
		},
		async (request) => {
			const actor = await principal(request, dependencies.authenticateHuman);
			return dependencies.orders.verifySample(
				actor,
				request.params.orderId,
				request.params.sampleId,
			);
		},
	);

	app.post<{
		Params: { orderId: string };
		Headers: { authorization: string };
		Body: { patientIdentifier: string; dateOfBirth: string; tcNumber?: string };
	}>(
		"/v1/orders/:orderId/patient-identity-verifications",
		{
			schema: {
				tags: ["orders"],
				security: [{ humanBearer: [] }],
				headers: authorizationHeaders,
				params: orderParams,
				body: {
					type: "object",
					additionalProperties: false,
					required: ["patientIdentifier", "dateOfBirth"],
					properties: {
						patientIdentifier: {
							type: "string",
							pattern: "^[A-Z0-9-]{1,64}$",
						},
						dateOfBirth: dateOfBirthSchema,
						tcNumber: tcNumberSchema,
					},
				},
				response: {
					201: {
						type: "object",
						additionalProperties: false,
						required: ["status", "verifiedAt", "expiresAt"],
						properties: {
							status: { type: "string", enum: ["VERIFIED"] },
							verifiedAt: { type: "string", format: "date-time" },
							expiresAt: { type: "string", format: "date-time" },
						},
					},
					...protectedResponses,
				},
			},
		},
		async (request, reply) => {
			const actor = await principal(request, dependencies.authenticateHuman);
			if (!dependencies.orders.verifyPatientIdentity) {
				throw new OrderWorkflowError(
					503,
					"INTEGRATION_UNAVAILABLE",
					"Hospital identity verification is unavailable",
				);
			}
			const verification = await dependencies.orders.verifyPatientIdentity({
				principal: actor,
				orderId: request.params.orderId,
				patientIdentifier: request.body.patientIdentifier,
				...(request.body.tcNumber === undefined
					? {}
					: { tcNumber: request.body.tcNumber }),
				dateOfBirth: request.body.dateOfBirth,
				validityMinutes:
					dependencies.patientIdentityVerificationValidityMinutes ?? 15,
			});
			if (verification.outcome !== "VERIFIED" || !verification.expiresAt) {
				throw new OrderWorkflowError(
					verification.outcome === "UNAVAILABLE" ? 503 : 422,
					verification.outcome === "UNAVAILABLE"
						? "INTEGRATION_UNAVAILABLE"
						: "IDENTITY_VERIFICATION_FAILED",
					verification.outcome === "UNAVAILABLE"
						? "Hospital identity verification is unavailable"
						: "Patient identity verification failed",
				);
			}
			return reply.status(201).send({
				status: "VERIFIED",
				verifiedAt: verification.verifiedAt,
				expiresAt: verification.expiresAt,
			});
		},
	);

	for (const action of ["cancel", "close"] as const) {
		app.post<{
			Params: { orderId: string };
			Headers: { authorization: string };
			Body: { reason: string };
		}>(
			`/v1/orders/:orderId/${action}`,
			{
				schema: {
					tags: ["orders"],
					security: [{ humanBearer: [] }],
					headers: authorizationHeaders,
					params: orderParams,
					body: {
						type: "object",
						additionalProperties: false,
						required: ["reason"],
						properties: {
							reason: { type: "string", minLength: 1, maxLength: 1000 },
						},
					},
					response: { 200: orderSchema, ...protectedResponses },
				},
			},
			async (request) => {
				const actor = await principal(request, dependencies.authenticateHuman);
				return action === "cancel"
					? dependencies.orders.cancel(
							actor,
							request.params.orderId,
							request.body.reason,
						)
					: dependencies.orders.close(
							actor,
							request.params.orderId,
							request.body.reason,
						);
			},
		);
	}
}
