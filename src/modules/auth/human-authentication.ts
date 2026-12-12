import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from "jose";
import type { HumanPrincipal, HumanRole } from "./principal.js";

export class AuthenticationError extends Error {
	override readonly name = "AuthenticationError";
}

export interface VerifiedHumanToken {
	subject: string;
}

export interface HumanTokenVerifier {
	verify(token: string): Promise<VerifiedHumanToken>;
}

export interface HumanAuthentication {
	authenticate(token: string): Promise<HumanPrincipal>;
}

export interface HumanIdentityRecord {
	userId: string;
	status: "ACTIVE" | "DISABLED";
	roles: HumanRole[];
	integrationSourceIds: string[];
}

export interface HumanIdentityRepository {
	findByExternalIdentity(
		identityProvider: "supabase",
		externalSubject: string,
	): Promise<HumanIdentityRecord | null>;
}

export interface SupabaseTokenVerifierOptions {
	issuer: string;
	audience: string;
	keyResolver?: JWTVerifyGetKey;
}

export function createSupabaseTokenVerifier(
	options: SupabaseTokenVerifierOptions,
): HumanTokenVerifier {
	const issuer = options.issuer.replace(/\/$/, "");
	const keyResolver =
		options.keyResolver ??
		createRemoteJWKSet(new URL(`${issuer}/.well-known/jwks.json`), {
			cacheMaxAge: 10 * 60 * 1000,
			cooldownDuration: 30_000,
		});

	return {
		async verify(token: string): Promise<VerifiedHumanToken> {
			if (!token.trim())
				throw new AuthenticationError("Bearer token is required");

			try {
				const { payload } = await jwtVerify(token, keyResolver, {
					issuer,
					audience: options.audience,
					algorithms: ["ES256", "RS256"],
					requiredClaims: ["exp"],
				});
				if (!payload.sub)
					throw new AuthenticationError("Token subject is required");
				return { subject: payload.sub };
			} catch (error) {
				if (error instanceof AuthenticationError) throw error;
				throw new AuthenticationError("Bearer token is invalid");
			}
		},
	};
}

export class HumanAuthenticator implements HumanAuthentication {
	constructor(
		private readonly verifier: HumanTokenVerifier,
		private readonly identities: HumanIdentityRepository,
	) {}

	async authenticate(token: string): Promise<HumanPrincipal> {
		const verified = await this.verifier.verify(token);
		const identity = await this.identities.findByExternalIdentity(
			"supabase",
			verified.subject,
		);

		if (identity?.status !== "ACTIVE") {
			throw new AuthenticationError("User is not active");
		}

		return {
			type: "human",
			userId: identity.userId,
			externalSubject: verified.subject,
			roles: new Set(identity.roles),
			integrationSourceIds: new Set(identity.integrationSourceIds),
		};
	}
}
