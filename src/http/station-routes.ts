import type { FastifyInstance, FastifyRequest } from "fastify";
import { readCredential } from "../modules/auth/authorization-header.js";
import type { HumanAuthentication } from "../modules/auth/human-authentication.js";
import type { HumanPrincipal } from "../modules/auth/principal.js";
import {
	ORDER_STATUSES,
	type OrderStatus,
} from "../modules/orders/order-service.js";
import type { StationService } from "../modules/station/station-service.js";

const authorizationHeaders = {
	type: "object",
	properties: { authorization: { type: "string", minLength: 1 } },
} as const;

const protectedResponses = {
	400: { $ref: "error#" },
	401: { $ref: "error#" },
	403: { $ref: "error#" },
	404: { $ref: "error#" },
} as const;

const nullableDate = {
	anyOf: [{ type: "string", format: "date-time" }, { type: "null" }],
} as const;

const orderStatusSchema = {
	type: "string",
	enum: ORDER_STATUSES,
} as const;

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
		status: {
			type: "string",
			enum: ["REGISTERED", "VERIFIED", "REJECTED", "CONSUMED", "DISCARDED"],
		},
		collectedAt: nullableDate,
		createdAt: { type: "string", format: "date-time" },
	},
} as const;

const attemptProperties = {
	id: { type: "string", format: "uuid" },
	orderId: { type: "string", format: "uuid" },
	sampleId: { type: "string", format: "uuid" },
	deviceId: {
		anyOf: [{ type: "string", format: "uuid" }, { type: "null" }],
	},
	attemptNumber: { type: "integer", minimum: 1 },
	status: {
		type: "string",
		enum: [
			"CREATED",
			"RUNNING",
			"COMPLETED",
			"PARTIAL",
			"FAILED",
			"TIMED_OUT",
			"CANCELLED",
		],
	},
	failureCode: { anyOf: [{ type: "string" }, { type: "null" }] },
	failureReason: { anyOf: [{ type: "string" }, { type: "null" }] },
	createdAt: { type: "string", format: "date-time" },
	startedAt: nullableDate,
	deadlineAt: nullableDate,
	completedAt: nullableDate,
} as const;

const attemptRequired = [
	"id",
	"orderId",
	"sampleId",
	"deviceId",
	"attemptNumber",
	"status",
	"failureCode",
	"failureReason",
	"createdAt",
	"startedAt",
	"deadlineAt",
	"completedAt",
] as const;

const attemptSchema = {
	type: "object",
	additionalProperties: false,
	required: attemptRequired,
	properties: attemptProperties,
} as const;

const activeAttemptSchema = {
	type: "object",
	additionalProperties: false,
	required: [
		"id",
		"sampleId",
		"deviceId",
		"attemptNumber",
		"status",
		"createdAt",
		"startedAt",
		"deadlineAt",
	],
	properties: {
		id: { type: "string", format: "uuid" },
		sampleId: { type: "string", format: "uuid" },
		deviceId: {
			anyOf: [{ type: "string", format: "uuid" }, { type: "null" }],
		},
		attemptNumber: { type: "integer", minimum: 1 },
		status: { type: "string", enum: ["CREATED", "RUNNING"] },
		createdAt: { type: "string", format: "date-time" },
		startedAt: nullableDate,
		deadlineAt: nullableDate,
	},
} as const;

const orderSummaryProperties = {
	id: { type: "string", format: "uuid" },
	testId: { type: "string" },
	registeredPatient: { type: "boolean" },
	integrationSourceCode: { type: "string" },
	externalOrderId: { anyOf: [{ type: "string" }, { type: "null" }] },
	priority: { type: "string", enum: ["ROUTINE", "URGENT"] },
	status: orderStatusSchema,
	version: { type: "integer", minimum: 1 },
	orderedAt: { type: "string", format: "date-time" },
	updatedAt: { type: "string", format: "date-time" },
	sampleStatus: {
		type: "object",
		additionalProperties: false,
		required: [
			"total",
			"registered",
			"verified",
			"rejected",
			"consumed",
			"discarded",
		],
		properties: Object.fromEntries(
			[
				"total",
				"registered",
				"verified",
				"rejected",
				"consumed",
				"discarded",
			].map((key) => [key, { type: "integer", minimum: 0 }]),
		),
	},
	activeAttempt: { anyOf: [activeAttemptSchema, { type: "null" }] },
} as const;

const orderSummaryRequired = [
	"id",
	"integrationSourceCode",
	"externalOrderId",
	"priority",
	"status",
	"version",
	"orderedAt",
	"updatedAt",
	"sampleStatus",
	"activeAttempt",
] as const;

const orderSummarySchema = {
	type: "object",
	additionalProperties: false,
	required: orderSummaryRequired,
	properties: orderSummaryProperties,
} as const;

const orderDetailSchema = {
	type: "object",
	additionalProperties: false,
	required: [...orderSummaryRequired, "panelType", "samples", "attempts"],
	properties: {
		...orderSummaryProperties,
		panelType: { type: "string", const: "RESPIRATORY_8" },
		samples: { type: "array", items: sampleSchema },
		attempts: { type: "array", items: attemptSchema },
	},
} as const;

const attemptDetailSchema = {
	type: "object",
	additionalProperties: false,
	required: [
		...attemptRequired,
		"integrationSourceCode",
		"orderStatus",
		"externalOrderId",
		"sample",
	],
	properties: {
		...attemptProperties,
		integrationSourceCode: { type: "string" },
		orderStatus: orderStatusSchema,
		externalOrderId: { anyOf: [{ type: "string" }, { type: "null" }] },
		sample: sampleSchema,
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

export interface StationRouteDependencies {
	authenticateHuman: HumanAuthentication;
	station: Pick<StationService, "list" | "getOrder" | "getAttempt">;
}

export async function registerStationRoutes(
	app: FastifyInstance,
	dependencies: StationRouteDependencies,
): Promise<void> {
	app.get<{
		Headers: { authorization: string };
		Querystring: {
			sourceCode?: string;
			status?: OrderStatus | "ALL";
			orderedFrom?: string;
			orderedBefore?: string;
			limit?: number;
			cursor?: string;
		};
	}>(
		"/v1/station/orders",
		{
			schema: {
				tags: ["station"],
				summary: "List the authorized testing-station work queue",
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
						status: { type: "string", enum: ["ALL", ...ORDER_STATUSES] },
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
							items: { type: "array", items: orderSummarySchema },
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
			return dependencies.station.list(actor, {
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

	app.get<{ Headers: { authorization: string }; Params: { orderId: string } }>(
		"/v1/station/orders/:orderId",
		{
			schema: {
				tags: ["station"],
				security: [{ humanBearer: [] }],
				headers: authorizationHeaders,
				params: {
					type: "object",
					additionalProperties: false,
					required: ["orderId"],
					properties: { orderId: { type: "string", format: "uuid" } },
				},
				response: { 200: orderDetailSchema, ...protectedResponses },
			},
		},
		async (request, reply) => {
			reply.header("cache-control", "private, no-store");
			const actor = await principal(request, dependencies.authenticateHuman);
			return dependencies.station.getOrder(actor, request.params.orderId);
		},
	);

	app.get<{
		Headers: { authorization: string };
		Params: { attemptId: string };
	}>(
		"/v1/station/attempts/:attemptId",
		{
			schema: {
				tags: ["station"],
				security: [{ humanBearer: [] }],
				headers: authorizationHeaders,
				params: {
					type: "object",
					additionalProperties: false,
					required: ["attemptId"],
					properties: { attemptId: { type: "string", format: "uuid" } },
				},
				response: { 200: attemptDetailSchema, ...protectedResponses },
			},
		},
		async (request, reply) => {
			reply.header("cache-control", "private, no-store");
			const actor = await principal(request, dependencies.authenticateHuman);
			return dependencies.station.getAttempt(actor, request.params.attemptId);
		},
	);
}
