import Fastify, { type FastifyInstance } from "fastify";
import type { MockPatientRepository } from "./patient-repository.js";

const errorSchema = {
	type: "object",
	additionalProperties: false,
	required: ["code", "message"],
	properties: {
		code: { type: "string" },
		message: { type: "string" },
	},
} as const;

const patientSchema = {
	type: "object",
	additionalProperties: false,
	required: ["externalPatientId", "displayName", "dateOfBirth", "synthetic"],
	properties: {
		externalPatientId: { type: "string" },
		displayName: { type: "string" },
		dateOfBirth: { type: "string", format: "date" },
		synthetic: { type: "boolean", const: true },
	},
} as const;

export interface BuildMockHospitalOptions {
	repository: MockPatientRepository;
	logger?: boolean | { level: string };
}

export async function buildMockHospitalApp(
	options: BuildMockHospitalOptions,
): Promise<FastifyInstance> {
	const app = Fastify({ logger: options.logger ?? false });

	app.get("/health", async () => ({ status: "ok", syntheticOnly: true }));

	app.get("/ready", async (_request, reply) => {
		try {
			await options.repository.check();
			return { status: "ready", syntheticOnly: true };
		} catch {
			return reply
				.status(503)
				.send({ status: "not_ready", syntheticOnly: true });
		}
	});

	app.get<{ Params: { externalPatientId: string } }>(
		"/v1/patients/:externalPatientId/verification",
		{
			schema: {
				params: {
					type: "object",
					additionalProperties: false,
					required: ["externalPatientId"],
					properties: {
						externalPatientId: {
							type: "string",
							pattern: "^[A-Z0-9-]{1,64}$",
						},
					},
				},
				response: { 200: patientSchema, 404: errorSchema, 503: errorSchema },
			},
		},
		async (request, reply) => {
			try {
				const patient = await options.repository.findActiveByExternalId(
					request.params.externalPatientId,
				);
				if (!patient) {
					return reply.status(404).send({
						code: "PATIENT_NOT_FOUND",
						message: "Synthetic patient was not found",
					});
				}
				return { ...patient, synthetic: true as const };
			} catch {
				request.log.warn("mock hospital database unavailable");
				return reply.status(503).send({
					code: "HOSPITAL_UNAVAILABLE",
					message: "Mock hospital is temporarily unavailable",
				});
			}
		},
	);

	app.post(
		"/v1/patient-identity-verifications",
		{
			schema: {
				response: {
					200: {
						type: "object",
						additionalProperties: false,
						required: ["verified"],
						properties: { verified: { type: "boolean" } },
					},
					400: errorSchema,
					503: errorSchema,
				},
			},
		},
		async (request, reply) => {
			const body = request.body;
			if (
				typeof body !== "object" ||
				body === null ||
				Array.isArray(body) ||
				Object.keys(body).length !== 3
			) {
				return reply.status(400).send({
					code: "INVALID_REQUEST",
					message: "Invalid identity verification request",
				});
			}
			const {
				expectedExternalPatientId,
				submittedExternalPatientId,
				dateOfBirth,
			} = body as Record<string, unknown>;
			if (
				typeof expectedExternalPatientId !== "string" ||
				!/^SYNTH-[0-9]{4}$/.test(expectedExternalPatientId) ||
				typeof submittedExternalPatientId !== "string" ||
				!/^SYNTH-[0-9]{4}$/.test(submittedExternalPatientId) ||
				typeof dateOfBirth !== "string" ||
				!/^\d{4}-\d{2}-\d{2}$/.test(dateOfBirth)
			) {
				return reply.status(400).send({
					code: "INVALID_REQUEST",
					message: "Invalid identity verification request",
				});
			}

			try {
				const patient = await options.repository.findActiveByExternalId(
					expectedExternalPatientId,
				);
				return {
					verified:
						patient?.externalPatientId === submittedExternalPatientId &&
						patient?.dateOfBirth === dateOfBirth,
				};
			} catch {
				request.log.warn("mock hospital database unavailable");
				return reply.status(503).send({
					code: "HOSPITAL_UNAVAILABLE",
					message: "Mock hospital is temporarily unavailable",
				});
			}
		},
	);

	return app;
}
