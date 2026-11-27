import type { FastifyInstance, FastifyRequest } from "fastify";
import { readCredential } from "../modules/auth/authorization-header.js";
import type { HumanAuthentication } from "../modules/auth/human-authentication.js";
import type { HumanPrincipal } from "../modules/auth/principal.js";
import type { ResultService } from "../modules/results/result-service.js";

export interface ResultRouteDependencies {
	authenticateHuman: HumanAuthentication;
	results: Pick<
		ResultService,
		| "get"
		| "addNote"
		| "audit"
		| "voidRun"
		| "listStationNotes"
		| "addStationNote"
	>;
}

const authHeaders = {
	type: "object",
	required: ["authorization"],
	properties: { authorization: { type: "string", minLength: 1 } },
} as const;
const errors = {
	400: { $ref: "error#" },
	401: { $ref: "error#" },
	403: { $ref: "error#" },
	404: { $ref: "error#" },
	409: { $ref: "error#" },
} as const;
const date = { type: "string", format: "date-time" } as const;
const nullableDate = { anyOf: [date, { type: "null" }] } as const;
const nullableString = {
	anyOf: [{ type: "string" }, { type: "null" }],
} as const;
const noteSchema = {
	type: "object",
	additionalProperties: false,
	required: ["id", "authorId", "text", "createdAt"],
	properties: {
		id: { type: "string" },
		authorId: { type: "string" },
		text: { type: "string" },
		createdAt: date,
		kind: { type: "string", enum: ["DOCTOR", "STATION"] },
		sharedWithStation: { type: "boolean" },
	},
} as const;
const resultSchema = {
	type: "object",
	additionalProperties: false,
	required: [
		"orderId",
		"status",
		"latestOutcome",
		"currentRunId",
		"panelSummary",
		"warnings",
		"attempts",
		"notes",
	],
	properties: {
		orderId: { type: "string" },
		status: { type: "string" },
		latestOutcome: nullableString,
		currentRunId: nullableString,
		panelSummary: nullableString,
		warnings: { type: "array", items: { type: "string" } },
		attempts: {
			type: "array",
			items: {
				type: "object",
				additionalProperties: false,
				required: ["id", "attemptNumber", "status", "completedAt", "runs"],
				properties: {
					id: { type: "string" },
					attemptNumber: { type: "integer" },
					status: { type: "string" },
					completedAt: nullableDate,
					runs: {
						type: "array",
						items: {
							type: "object",
							additionalProperties: false,
							required: [
								"id",
								"runNumber",
								"useStatus",
								"configurationVersion",
								"createdAt",
								"finalizedAt",
								"voidReason",
								"targets",
							],
							properties: {
								id: { type: "string" },
								runNumber: { type: "integer" },
								useStatus: { type: "string" },
								configurationVersion: { type: "integer" },
								createdAt: date,
								finalizedAt: date,
								voidReason: nullableString,
								targets: {
									type: "array",
									minItems: 8,
									maxItems: 8,
									items: {
										type: "object",
										additionalProperties: false,
										required: [
											"targetCode",
											"displayName",
											"validity",
											"signalValue",
											"classification",
											"createdAt",
										],
										properties: {
											targetCode: { type: "string" },
											displayName: { type: "string" },
											validity: { type: "string" },
											signalValue: nullableString,
											classification: { type: "string" },
											createdAt: date,
										},
									},
								},
							},
						},
					},
				},
			},
		},
		notes: { type: "array", items: noteSchema },
	},
} as const;

async function actor(
	request: FastifyRequest,
	auth: HumanAuthentication,
): Promise<HumanPrincipal> {
	return auth.authenticate(
		readCredential(request.headers.authorization, "human"),
	);
}

export async function registerResultRoutes(
	app: FastifyInstance,
	dependencies: ResultRouteDependencies,
): Promise<void> {
	const orderParams = {
		type: "object",
		required: ["orderId"],
		properties: { orderId: { type: "string", format: "uuid" } },
	} as const;
	const noteBody = {
		type: "object",
		additionalProperties: false,
		required: ["text"],
		properties: {
			text: { type: "string", minLength: 1, maxLength: 4000, pattern: "\\S" },
		},
	} as const;
	app.get<{ Params: { orderId: string }; Headers: { authorization: string } }>(
		"/v1/station/orders/:orderId/notes",
		{
			schema: {
				tags: ["station"],
				security: [{ humanBearer: [] }],
				headers: authHeaders,
				params: orderParams,
				response: { 200: { type: "array", items: noteSchema }, ...errors },
			},
		},
		async (request) =>
			dependencies.results.listStationNotes(
				await actor(request, dependencies.authenticateHuman),
				request.params.orderId,
			),
	);
	app.post<{
		Params: { orderId: string };
		Headers: { authorization: string };
		Body: { text: string };
	}>(
		"/v1/station/orders/:orderId/notes",
		{
			schema: {
				tags: ["station"],
				security: [{ humanBearer: [] }],
				headers: authHeaders,
				params: orderParams,
				body: noteBody,
				response: { 201: noteSchema, ...errors },
			},
		},
		async (request, reply) =>
			reply
				.status(201)
				.send(
					await dependencies.results.addStationNote(
						await actor(request, dependencies.authenticateHuman),
						request.params.orderId,
						request.body.text.trim(),
					),
				),
	);
	app.get<{ Params: { orderId: string }; Headers: { authorization: string } }>(
		"/v1/orders/:orderId/results",
		{
			schema: {
				tags: ["results"],
				security: [{ humanBearer: [] }],
				headers: authHeaders,
				params: orderParams,
				response: { 200: resultSchema, ...errors },
			},
		},
		async (request) =>
			dependencies.results.get(
				await actor(request, dependencies.authenticateHuman),
				request.params.orderId,
			),
	);
	app.post<{
		Params: { orderId: string };
		Headers: { authorization: string };
		Body: { text: string; shareWithStation?: boolean };
	}>(
		"/v1/orders/:orderId/notes",
		{
			schema: {
				tags: ["results"],
				security: [{ humanBearer: [] }],
				headers: authHeaders,
				params: orderParams,
				body: {
					...noteBody,
					properties: {
						...noteBody.properties,
						shareWithStation: { type: "boolean" },
					},
				},
				response: { 201: noteSchema, ...errors },
			},
		},
		async (request, reply) =>
			reply
				.status(201)
				.send(
					await dependencies.results.addNote(
						await actor(request, dependencies.authenticateHuman),
						request.params.orderId,
						request.body.text.trim(),
						request.body.shareWithStation,
					),
				),
	);
	app.get<{ Params: { orderId: string }; Headers: { authorization: string } }>(
		"/v1/orders/:orderId/audit",
		{
			schema: {
				tags: ["audit"],
				security: [{ humanBearer: [] }],
				headers: authHeaders,
				params: orderParams,
				response: {
					200: {
						type: "array",
						items: {
							type: "object",
							additionalProperties: false,
							required: [
								"id",
								"action",
								"actorType",
								"actorId",
								"previousState",
								"newState",
								"details",
								"createdAt",
							],
							properties: {
								id: { type: "string" },
								action: { type: "string" },
								actorType: { type: "string" },
								actorId: nullableString,
								previousState: nullableString,
								newState: nullableString,
								details: { type: "object", additionalProperties: true },
								createdAt: date,
							},
						},
					},
					...errors,
				},
			},
		},
		async (request) =>
			dependencies.results.audit(
				await actor(request, dependencies.authenticateHuman),
				request.params.orderId,
			),
	);
	app.post<{
		Params: { runId: string };
		Headers: { authorization: string };
		Body: { reason: string };
	}>(
		"/v1/processing-runs/:runId/void",
		{
			schema: {
				tags: ["results"],
				security: [{ humanBearer: [] }],
				headers: authHeaders,
				params: {
					type: "object",
					required: ["runId"],
					properties: { runId: { type: "string", format: "uuid" } },
				},
				body: {
					type: "object",
					additionalProperties: false,
					required: ["reason"],
					properties: {
						reason: { type: "string", minLength: 1, maxLength: 1000 },
					},
				},
				response: { 204: { type: "null" }, ...errors },
			},
		},
		async (request, reply) => {
			await dependencies.results.voidRun(
				await actor(request, dependencies.authenticateHuman),
				request.params.runId,
				request.body.reason,
			);
			return reply.status(204).send();
		},
	);
}
