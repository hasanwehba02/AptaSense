import { createHash } from "node:crypto";
import type { DevicePrincipal } from "../auth/principal.js";

export const TARGET_CODES = [
	"INFLUENZA_A",
	"INFLUENZA_B",
	"RSV",
	"SARS_COV_2",
	"RHINOVIRUS_ENTEROVIRUS",
	"HMPV",
	"ADENOVIRUS",
	"PARAINFLUENZA",
] as const;

export interface ReaderEnvelope {
	messageId: string;
	attemptId: string;
	channels: Array<{ targetCode: string; value: number | null }>;
}

export interface NormalizedReading {
	targetCode: string;
	value: number | null;
	validity:
		| "VALID"
		| "SENSOR_NO_DATA"
		| "MISSING_FROM_PAYLOAD"
		| "OUT_OF_RANGE";
	invalidReason: string | null;
}

export interface IngestionResult {
	messageId: string;
	status: "ACCEPTED";
	replayed: boolean;
	readingCount: number;
}

export interface ReaderIngestionRepository {
	ingest(input: {
		deviceId: string;
		messageId: string;
		attemptId: string;
		payloadHash: string;
		payloadSizeBytes: number;
		rawPayload: ReaderEnvelope | null;
		rawPayloadExpiresAt: Date | null;
		readings: NormalizedReading[];
	}): Promise<IngestionResult>;
}

export class ReaderIngestionError extends Error {
	override readonly name = "ReaderIngestionError";

	constructor(
		readonly statusCode: 400 | 403 | 404 | 409,
		readonly code: string,
		message: string,
	) {
		super(message);
	}
}

export function normalizeChannels(
	channels: ReaderEnvelope["channels"],
): NormalizedReading[] {
	const values = new Map<string, number | null>();
	for (const channel of channels) {
		if (!(TARGET_CODES as readonly string[]).includes(channel.targetCode)) {
			throw new ReaderIngestionError(
				400,
				"UNKNOWN_TARGET",
				"Unknown target code",
			);
		}
		if (values.has(channel.targetCode)) {
			throw new ReaderIngestionError(
				400,
				"DUPLICATE_TARGET",
				"Duplicate target code",
			);
		}
		values.set(channel.targetCode, channel.value);
	}

	return TARGET_CODES.map((targetCode) => {
		if (!values.has(targetCode)) {
			return {
				targetCode,
				value: null,
				validity: "MISSING_FROM_PAYLOAD" as const,
				invalidReason: "Target was omitted from payload",
			};
		}
		const value = values.get(targetCode) ?? null;
		if (value === null) {
			return {
				targetCode,
				value: null,
				validity: "SENSOR_NO_DATA" as const,
				invalidReason: "Sensor reported no data",
			};
		}
		if (value < 0 || value > 100) {
			return {
				targetCode,
				value,
				validity: "OUT_OF_RANGE" as const,
				invalidReason: "Synthetic signal must be from 0 to 100",
			};
		}
		return {
			targetCode,
			value,
			validity: "VALID" as const,
			invalidReason: null,
		};
	});
}

export function canonicalPayload(envelope: ReaderEnvelope): string {
	return JSON.stringify({
		attemptId: envelope.attemptId,
		channels: [...envelope.channels].sort((left, right) =>
			left.targetCode < right.targetCode
				? -1
				: left.targetCode > right.targetCode
					? 1
					: 0,
		),
	});
}

export class ReaderIngestionService {
	constructor(
		private readonly repository: ReaderIngestionRepository,
		private readonly rawPayloadRetentionDays = 30,
		private readonly now: () => Date = () => new Date(),
	) {}

	ingest(
		principal: DevicePrincipal,
		envelope: ReaderEnvelope,
	): Promise<IngestionResult> {
		const readings = normalizeChannels(envelope.channels);
		const canonical = canonicalPayload(envelope);
		const retainRaw = this.rawPayloadRetentionDays > 0;
		return this.repository.ingest({
			deviceId: principal.deviceId,
			messageId: envelope.messageId,
			attemptId: envelope.attemptId,
			payloadHash: createHash("sha256").update(canonical).digest("hex"),
			payloadSizeBytes: Buffer.byteLength(JSON.stringify(envelope)),
			rawPayload: retainRaw ? envelope : null,
			rawPayloadExpiresAt: retainRaw
				? new Date(
						this.now().getTime() + this.rawPayloadRetentionDays * 86_400_000,
					)
				: null,
			readings,
		});
	}
}
