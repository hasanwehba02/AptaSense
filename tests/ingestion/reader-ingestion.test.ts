import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	canonicalPayload,
	normalizeChannels,
	ReaderIngestionError,
	type ReaderIngestionRepository,
	ReaderIngestionService,
} from "../../src/modules/ingestion/reader-ingestion.js";

describe("reader ingestion contract", () => {
	it("canonicalizes channel order independently from message ID", () => {
		const left = canonicalPayload({
			messageId: "one",
			attemptId: "attempt",
			channels: [
				{ targetCode: "RSV", value: 12 },
				{ targetCode: "INFLUENZA_A", value: 4 },
			],
		});
		const right = canonicalPayload({
			messageId: "two",
			attemptId: "attempt",
			channels: [
				{ targetCode: "INFLUENZA_A", value: 4 },
				{ targetCode: "RSV", value: 12 },
			],
		});
		assert.equal(left, right);
	});

	it("normalizes missing, null, out-of-range, and valid channels into eight rows", () => {
		const readings = normalizeChannels([
			{ targetCode: "INFLUENZA_A", value: 0 },
			{ targetCode: "INFLUENZA_B", value: null },
			{ targetCode: "RSV", value: 100.001 },
		]);
		assert.equal(readings.length, 8);
		assert.deepEqual(
			readings.slice(0, 4).map((row) => row.validity),
			["VALID", "SENSOR_NO_DATA", "OUT_OF_RANGE", "MISSING_FROM_PAYLOAD"],
		);
	});

	it("rejects duplicate and unknown targets", () => {
		assert.throws(
			() =>
				normalizeChannels([
					{ targetCode: "RSV", value: 1 },
					{ targetCode: "RSV", value: 2 },
				]),
			(error) =>
				error instanceof ReaderIngestionError &&
				error.code === "DUPLICATE_TARGET",
		);
		assert.throws(
			() => normalizeChannels([{ targetCode: "UNKNOWN", value: 1 }]),
			(error) =>
				error instanceof ReaderIngestionError &&
				error.code === "UNKNOWN_TARGET",
		);
	});

	it("uses SHA-256 content hashing and configurable raw retention", async () => {
		let captured:
			| Parameters<ReaderIngestionRepository["ingest"]>[0]
			| undefined;
		const service = new ReaderIngestionService(
			{
				async ingest(input) {
					captured = input;
					return {
						messageId: input.messageId,
						status: "ACCEPTED",
						replayed: false,
						readingCount: 8,
					};
				},
			},
			30,
			() => new Date("2026-10-17T00:00:00Z"),
		);
		await service.ingest(
			{ type: "device", deviceId: "device", credentialId: "credential" },
			{
				messageId: "message",
				attemptId: "attempt",
				channels: [],
			},
		);
		assert.match(captured?.payloadHash ?? "", /^[0-9a-f]{64}$/);
		assert.equal(
			captured?.rawPayloadExpiresAt?.toISOString(),
			"2026-11-16T00:00:00.000Z",
		);
	});
});
