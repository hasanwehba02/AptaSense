import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	canHuman,
	type HumanPermission,
} from "../../src/modules/auth/authorization.js";
import type {
	HumanPrincipal,
	HumanRole,
} from "../../src/modules/auth/principal.js";

function principal(role: HumanRole): HumanPrincipal {
	return {
		type: "human",
		userId: `${role.toLowerCase()}-1`,
		externalSubject: `${role.toLowerCase()}-subject`,
		roles: new Set([role]),
		integrationSourceIds: new Set(["source-1"]),
	};
}

const scopedMatrix: Record<HumanRole, HumanPermission[]> = {
	DOCTOR: [
		"CREATE_ORDER",
		"CANCEL_ORDER",
		"CLOSE_ORDER",
		"READ_ORDER_WORKLIST",
		"READ_ORDER_RESULT",
		"APPROVE_RETRY",
		"APPROVE_REPROCESSING",
	],
	TEST_OPERATOR: ["MANAGE_SAMPLE", "MANAGE_ATTEMPT"],
	ADMIN: [
		"CREATE_ORDER",
		"CANCEL_ORDER",
		"CLOSE_ORDER",
		"READ_ORDER_WORKLIST",
		"READ_ORDER_RESULT",
		"MANAGE_SAMPLE",
		"MANAGE_ATTEMPT",
		"APPROVE_RETRY",
		"APPROVE_REPROCESSING",
		"READ_AUDIT",
	],
};

describe("human authorization", () => {
	for (const role of ["DOCTOR", "TEST_OPERATOR", "ADMIN"] as const) {
		it(`${role} follows its complete source-scoped permission matrix`, () => {
			const actor = principal(role);
			const scopedPermissions: HumanPermission[] = [
				"CREATE_ORDER",
				"CANCEL_ORDER",
				"CLOSE_ORDER",
				"READ_ORDER_WORKLIST",
				"READ_ORDER_RESULT",
				"MANAGE_SAMPLE",
				"MANAGE_ATTEMPT",
				"APPROVE_RETRY",
				"APPROVE_REPROCESSING",
				"READ_AUDIT",
			];
			for (const permission of scopedPermissions) {
				assert.equal(
					canHuman(actor, permission, "source-1"),
					scopedMatrix[role].includes(permission),
					`${role} ${permission}`,
				);
				assert.equal(canHuman(actor, permission, "source-2"), false);
				assert.equal(canHuman(actor, permission), false);
			}
		});
	}

	it("limits global management permissions to administrators", () => {
		for (const permission of [
			"MANAGE_USERS",
			"MANAGE_DEVICES",
			"MANAGE_PROCESSING_CONFIG",
		] as const) {
			assert.equal(canHuman(principal("ADMIN"), permission), true);
			assert.equal(canHuman(principal("DOCTOR"), permission), false);
			assert.equal(canHuman(principal("TEST_OPERATOR"), permission), false);
			assert.equal(canHuman(principal("ADMIN"), permission, "source-1"), false);
		}
	});
});
