import type { FastifyInstance } from "fastify";
import { hasHumanPermission } from "../modules/auth/authorization.js";
import { readCredential } from "../modules/auth/authorization-header.js";
import type { HumanAuthentication } from "../modules/auth/human-authentication.js";
import type { HumanPrincipal } from "../modules/auth/principal.js";

const authorizationHeaders = {
	type: "object",
	properties: { authorization: { type: "string", minLength: 1 } },
} as const;

const errorSchema = {
	type: "object",
	additionalProperties: false,
	required: ["code", "message"],
	properties: {
		code: { type: "string" },
		message: { type: "string" },
	},
} as const;

const workspaceSchema = {
	type: "string",
	enum: ["DOCTOR_DASHBOARD", "TESTING_STATION"],
} as const;

function availableWorkspaces(principal: HumanPrincipal): string[] {
	if (principal.integrationSourceIds.size === 0) return [];

	return [
		...(hasHumanPermission(principal, "READ_ORDER_WORKLIST")
			? ["DOCTOR_DASHBOARD"]
			: []),
		...(hasHumanPermission(principal, "READ_STATION_WORKLIST")
			? ["TESTING_STATION"]
			: []),
	];
}

export interface MeRouteDependencies {
	authenticateHuman: HumanAuthentication;
	listActiveSources?:
		| ((
				sourceIds: readonly string[],
				userId: string,
		  ) => Promise<{ code: string; name: string }[]>)
		| undefined;
}

export async function registerMeRoutes(
	app: FastifyInstance,
	dependencies: MeRouteDependencies,
): Promise<void> {
	app.get<{ Headers: { authorization: string } }>(
		"/v1/me",
		{
			schema: {
				tags: ["authentication"],
				summary: "Get the authenticated user's authorized workspaces",
				security: [{ humanBearer: [] }],
				headers: authorizationHeaders,
				response: {
					200: {
						type: "object",
						additionalProperties: false,
						required: ["userId", "roles", "workspaces", "orderSources"],
						properties: {
							userId: { type: "string", format: "uuid" },
							roles: {
								type: "array",
								items: {
									type: "string",
									enum: ["DOCTOR", "TEST_OPERATOR", "ADMIN"],
								},
							},
							workspaces: { type: "array", items: workspaceSchema },
							orderSources: {
								type: "array",
								items: {
									type: "object",
									additionalProperties: false,
									required: ["code", "name"],
									properties: {
										code: { type: "string" },
										name: { type: "string" },
									},
								},
							},
						},
					},
					401: errorSchema,
				},
			},
		},
		async (request, reply) => {
			reply.header("cache-control", "private, no-store");
			const principal = await dependencies.authenticateHuman.authenticate(
				readCredential(request.headers.authorization, "human"),
			);
			return {
				userId: principal.userId,
				roles: [...principal.roles].sort(),
				workspaces: availableWorkspaces(principal),
				orderSources: hasHumanPermission(principal, "CREATE_ORDER")
					? ((await dependencies.listActiveSources?.(
							[...principal.integrationSourceIds],
							principal.userId,
						)) ?? [])
					: [],
			};
		},
	);
}
