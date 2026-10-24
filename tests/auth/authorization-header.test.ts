import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	AuthenticationSchemeError,
	readCredential,
} from "../../src/modules/auth/authorization-header.js";

describe("authentication scheme separation", () => {
	it("extracts only the expected credential scheme", () => {
		assert.equal(readCredential("Bearer human-jwt", "human"), "human-jwt");
		assert.equal(
			readCredential("Device rvd_prefix_secret", "device"),
			"rvd_prefix_secret",
		);
		assert.equal(
			readCredential("Integration hospital-key", "integration"),
			"hospital-key",
		);
	});

	it("prevents human, device, and integration credentials crossing paths", () => {
		assert.throws(
			() => readCredential("Bearer human-jwt", "device"),
			AuthenticationSchemeError,
		);
		assert.throws(
			() => readCredential("Device rvd_prefix_secret", "human"),
			AuthenticationSchemeError,
		);
		assert.throws(
			() => readCredential("Integration hospital-key", "human"),
			AuthenticationSchemeError,
		);
	});
});
