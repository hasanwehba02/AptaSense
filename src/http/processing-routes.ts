import type { FastifyInstance, FastifyRequest } from "fastify";
import { readCredential } from "../modules/auth/authorization-header.js";
import type { HumanAuthentication } from "../modules/auth/human-authentication.js";
import type { HumanPrincipal } from "../modules/auth/principal.js";
import type { ProcessingService } from "../modules/processing/processing-service.js";

export interface ProcessingRouteDependencies {
	authenticateHuman: HumanAuthentication;
	processing: Pick<ProcessingService, "reprocess">;
}

async function principal(
	request: FastifyRequest,
	authentication: HumanAuthentication,
): Promise<HumanPrincipal> {
	return authentication.authenticate(
		readCredential(request.headers.authorization, "human"),
	);
}

export async function registerProcessingRoutes(
	app: FastifyInstance,
	dependencies: ProcessingRouteDependencies,
): Promise<void> {
	app.post<{
		Params: { attemptId: string };
		Headers: { authorization: string };
		Body: { reason: string };
	}>(
		"/v1/attempts/:attemptId/reprocess",
		{
			schema: {
				tags: ["processing"],
				security: [{ humanBearer: [] }],
				headers: {
					type: "object",
					required: ["authorization"],
					properties: { authorization: { type: "string", minLength: 1 } },
				},
				params: {
					type: "object",
					required: ["attemptId"],
					properties: { attemptId: { type: "string", format: "uuid" } },
				},
				body: {
					type: "object",
					additionalProperties: false,
					required: ["reason"],
					properties: {
						reason: { type: "string", minLength: 1, maxLength: 1000 },
					},
				},
				response: {
					201: {
						type: "object",
						additionalProperties: false,
						required: [
							"id",
							"attemptId",
							"runNumber",
							"runStatus",
							"useStatus",
						],
						properties: {
							id: { type: "string", format: "uuid" },
							attemptId: { type: "string", format: "uuid" },
							runNumber: { type: "integer" },
							runStatus: { type: "string", const: "FINALIZED" },
							useStatus: { type: "string", const: "APPROVED" },
						},
					},
					400: { $ref: "error#" },
					401: { $ref: "error#" },
					403: { $ref: "error#" },
					404: { $ref: "error#" },
					409: { $ref: "error#" },
				},
			},
		},
		async (request, reply) => {
			const actor = await principal(request, dependencies.authenticateHuman);
			const run = await dependencies.processing.reprocess(
				actor,
				request.params.attemptId,
				request.body.reason,
			);
			return reply.status(201).send(run);
		},
	);
}
