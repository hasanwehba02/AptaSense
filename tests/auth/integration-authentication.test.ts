import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { canIntegration } from "../../src/modules/auth/integration-authentication.js";
import type { IntegrationPrincipal } from "../../src/modules/auth/principal.js";

describe("integration authorization boundary", () => {
	it("requires both source identity and explicit scope", () => {
		const principal: IntegrationPrincipal = {
			type: "integration",
			clientId: "hospital-client-1",
			integrationSourceId: "source-1",
			scopes: new Set(["orders:write"]),
		};

		assert.equal(canIntegration(principal, "orders:write", "source-1"), true);
		assert.equal(canIntegration(principal, "orders:read", "source-1"), false);
		assert.equal(canIntegration(principal, "orders:write", "source-2"), false);
	});
});
