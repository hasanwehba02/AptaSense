import type { FastifyInstance, FastifyRequest } from "fastify";
import { readCredential } from "../modules/auth/authorization-header.js";
import type { DeviceCredentialService } from "../modules/auth/device-credentials.js";
import type { DevicePrincipal } from "../modules/auth/principal.js";
import type {
	ReaderEnvelope,
	ReaderIngestionService,
} from "../modules/ingestion/reader-ingestion.js";

export interface ReaderRouteDependencies {
	authenticateDevice: Pick<DeviceCredentialService, "authenticate">;
	reader: Pick<ReaderIngestionService, "ingest">;
}

async function principal(
	request: FastifyRequest,
	authentication: ReaderRouteDependencies["authenticateDevice"],
): Promise<DevicePrincipal> {
	return authentication.authenticate(
		readCredential(request.headers.authorization, "device"),
	);
}

export async function registerReaderRoutes(
	app: FastifyInstance,
	dependencies: ReaderRouteDependencies,
): Promise<void> {
	app.post<{ Headers: { authorization: string }; Body: ReaderEnvelope }>(
		"/v1/reader/messages",
		{
			bodyLimit: 65_536,
			schema: {
				tags: ["reader"],
				security: [{ deviceCredential: [] }],
				headers: {
					type: "object",
					required: ["authorization"],
					properties: { authorization: { type: "string", minLength: 1 } },
				},
				body: {
					type: "object",
					additionalProperties: false,
					required: ["messageId", "attemptId", "channels"],
					properties: {
						messageId: { type: "string", minLength: 1, maxLength: 200 },
						attemptId: { type: "string", format: "uuid" },
						channels: {
							type: "array",
							maxItems: 9,
							items: {
								type: "object",
								additionalProperties: false,
								required: ["targetCode", "value"],
								properties: {
									targetCode: { type: "string", minLength: 1, maxLength: 64 },
									value: { anyOf: [{ type: "number" }, { type: "null" }] },
								},
							},
						},
					},
				},
				response: {
					200: {
						type: "object",
						additionalProperties: false,
						required: ["messageId", "status", "replayed", "readingCount"],
						properties: {
							messageId: { type: "string" },
							status: { type: "string", const: "ACCEPTED" },
							replayed: { type: "boolean" },
							readingCount: { type: "integer" },
						},
					},
					202: {
						type: "object",
						additionalProperties: false,
						required: ["messageId", "status", "replayed", "readingCount"],
						properties: {
							messageId: { type: "string" },
							status: { type: "string", const: "ACCEPTED" },
							replayed: { type: "boolean" },
							readingCount: { type: "integer" },
						},
					},
					400: { $ref: "error#" },
					401: { $ref: "error#" },
					403: { $ref: "error#" },
					404: { $ref: "error#" },
					409: { $ref: "error#" },
					413: { $ref: "error#" },
				},
			},
		},
		async (request, reply) => {
			const result = await dependencies.reader.ingest(
				await principal(request, dependencies.authenticateDevice),
				request.body,
			);
			return reply.status(result.replayed ? 200 : 202).send(result);
		},
	);
}
