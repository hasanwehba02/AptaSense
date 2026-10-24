import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	assertLocalProvisioningEnvironment,
	LocalProvisioningError,
	parseLocalIdentityArguments,
} from "../../src/modules/auth/local-identity-provisioning.js";

describe("local identity provisioning guard", () => {
	it("requires explicit confirmation and a non-production loopback database", () => {
		const allowed = {
			NODE_ENV: "development",
			LOCAL_PROVISION_CONFIRM: "WRITE_SYNTHETIC_LOCAL_DATA",
			DATABASE_URL: "postgresql://local:test@127.0.0.1:54322/postgres",
		};
		assert.equal(
			assertLocalProvisioningEnvironment(allowed),
			allowed.DATABASE_URL,
		);
		for (const environment of [
			{ ...allowed, NODE_ENV: "production" },
			{ ...allowed, LOCAL_PROVISION_CONFIRM: "yes" },
			{
				...allowed,
				DATABASE_URL: "postgresql://remote:test@db.example.test/postgres",
			},
		]) {
			assert.throws(
				() => assertLocalProvisioningEnvironment(environment),
				LocalProvisioningError,
			);
		}
	});

	it("accepts only synthetic doctor, operator, or admin mappings", () => {
		const args = [
			"--subject",
			"11111111-1111-4111-8111-111111111111",
			"--role",
			"DOCTOR",
			"--source",
			"MOCK_HOSPITAL_DEMO",
			"--display-name",
			"Synthetic Doctor",
		];
		assert.equal(parseLocalIdentityArguments(["--", ...args]).role, "DOCTOR");
		assert.equal(
			parseLocalIdentityArguments(args.with(3, "ADMIN")).role,
			"ADMIN",
		);
		for (const invalid of [
			args.with(3, "CLINICIAN"),
			args.with(1, "not-a-uuid"),
			args.with(7, "Real Person"),
			[...args, "--password", "secret"],
		]) {
			assert.throws(() => parseLocalIdentityArguments(invalid));
		}
	});
});
