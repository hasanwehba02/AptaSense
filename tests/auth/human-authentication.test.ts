import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from "jose";
import {
	AuthenticationError,
	createSupabaseTokenVerifier,
	HumanAuthenticator,
	type HumanIdentityRepository,
} from "../../src/modules/auth/human-authentication.js";

const issuer = "https://project-ref.supabase.co/auth/v1";
const audience = "authenticated";

async function tokenFixture(algorithm = "ES256") {
	const { privateKey, publicKey } = await generateKeyPair(algorithm);
	const jwk = await exportJWK(publicKey);
	jwk.kid = "test-key";
	jwk.alg = algorithm;
	const verifier = createSupabaseTokenVerifier({
		issuer,
		audience,
		keyResolver: createLocalJWKSet({ keys: [jwk] }),
	});

	async function sign(
		overrides: {
			audience?: string;
			expiresAt?: string | null;
			issuer?: string;
			subject?: string;
		} = {},
	) {
		const token = new SignJWT({ role: "authenticated" })
			.setProtectedHeader({ alg: algorithm, kid: "test-key" })
			.setIssuer(overrides.issuer ?? issuer)
			.setAudience(overrides.audience ?? audience)
			.setSubject(overrides.subject ?? "auth-user-1")
			.setIssuedAt();
		if (overrides.expiresAt !== null) {
			token.setExpirationTime(overrides.expiresAt ?? "5m");
		}
		return token.sign(privateKey);
	}

	return { verifier, sign };
}

describe("Supabase human authentication", () => {
	it("verifies signature, issuer, audience, expiry, and subject", async () => {
		const fixture = await tokenFixture();
		assert.deepEqual(await fixture.verifier.verify(await fixture.sign()), {
			subject: "auth-user-1",
		});
	});

	it("accepts RS256 and rejects algorithms outside the Supabase allowlist", async () => {
		const rsa = await tokenFixture("RS256");
		assert.deepEqual(await rsa.verifier.verify(await rsa.sign()), {
			subject: "auth-user-1",
		});
		const unsupported = await tokenFixture("ES384");
		await assert.rejects(
			unsupported.verifier.verify(await unsupported.sign()),
			AuthenticationError,
		);
	});

	it("requires an expiration claim", async () => {
		const fixture = await tokenFixture();
		await assert.rejects(
			fixture.verifier.verify(await fixture.sign({ expiresAt: null })),
			AuthenticationError,
		);
	});

	it("rejects expired, wrong-issuer, wrong-audience, and bad-signature tokens", async () => {
		const fixture = await tokenFixture();
		await assert.rejects(
			fixture.verifier.verify(await fixture.sign({ expiresAt: "-1s" })),
			AuthenticationError,
		);
		await assert.rejects(
			fixture.verifier.verify(
				await fixture.sign({ audience: "another-service" }),
			),
			AuthenticationError,
		);
		await assert.rejects(
			fixture.verifier.verify(
				await fixture.sign({ issuer: "https://attacker.example/auth/v1" }),
			),
			AuthenticationError,
		);
		const otherKey = await tokenFixture();
		await assert.rejects(
			fixture.verifier.verify(await otherKey.sign()),
			AuthenticationError,
		);
	});

	it("maps only active provider subjects to backend roles and sources", async () => {
		const fixture = await tokenFixture();
		const repository: HumanIdentityRepository = {
			async findByExternalIdentity(provider, subject) {
				assert.equal(provider, "supabase");
				assert.equal(subject, "auth-user-1");
				return {
					userId: "app-user-1",
					status: "ACTIVE",
					roles: ["DOCTOR"],
					integrationSourceIds: ["source-1"],
				};
			},
		};
		const authenticator = new HumanAuthenticator(fixture.verifier, repository);

		const principal = await authenticator.authenticate(await fixture.sign());

		assert.equal(principal.userId, "app-user-1");
		assert.deepEqual([...principal.roles], ["DOCTOR"]);
		assert.deepEqual([...principal.integrationSourceIds], ["source-1"]);
	});

	it("does not use JWT metadata as backend authorization", async () => {
		const fixture = await tokenFixture();
		const repository: HumanIdentityRepository = {
			async findByExternalIdentity() {
				return null;
			},
		};
		const authenticator = new HumanAuthenticator(fixture.verifier, repository);

		await assert.rejects(
			authenticator.authenticate(await fixture.sign()),
			AuthenticationError,
		);
	});

	it("rejects disabled backend identities", async () => {
		const fixture = await tokenFixture();
		const authenticator = new HumanAuthenticator(fixture.verifier, {
			async findByExternalIdentity() {
				return {
					userId: "disabled-user",
					status: "DISABLED",
					roles: ["DOCTOR"],
					integrationSourceIds: ["source-1"],
				};
			},
		});
		await assert.rejects(
			authenticator.authenticate(await fixture.sign()),
			AuthenticationError,
		);
	});
});
