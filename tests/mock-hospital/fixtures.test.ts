import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { describe, it } from "node:test";

describe("mock hospital fixtures", () => {
	it("contain only visibly synthetic identities and no reserved secrets", async () => {
		const seed = await readFile(
			new URL(
				"../../mock-hospital/seeds/synthetic_patients.sql",
				import.meta.url,
			),
			"utf8",
		);

		assert.match(seed, /SYNTH-0001/);
		assert.match(seed, /Synthetic Patient ALPHA/);
		assert.doesNotMatch(seed, /@[a-z0-9.-]+|service_role|sb_secret_/i);
		const names = [...seed.matchAll(/'([^']*Patient[^']*)'/g)].map(
			(match) => match[1],
		);
		assert.ok(names.length >= 3);
		assert.ok(names.every((name) => name?.startsWith("Synthetic Patient ")));
	});
});
