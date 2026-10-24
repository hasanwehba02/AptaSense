import assert from "node:assert/strict";
import { Writable } from "node:stream";
import { describe, it } from "node:test";
import Fastify from "fastify";
import { createLoggerOptions } from "../../src/platform/logger.js";

describe("authentication log redaction", () => {
	it("removes human, device, and integration credentials from logs", async () => {
		let output = "";
		const stream = new Writable({
			write(chunk, _encoding, callback) {
				output += chunk.toString();
				callback();
			},
		});
		const app = Fastify({
			logger: { ...createLoggerOptions("info"), stream },
		});

		app.log.info({
			authorization: "Bearer human-secret",
			deviceKey: "device-secret",
			integrationKey: "integration-secret",
		});
		await app.close();

		assert.doesNotMatch(
			output,
			/human-secret|device-secret|integration-secret/,
		);
		assert.match(output, /\[REDACTED\]/);
	});
});
