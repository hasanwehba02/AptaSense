export type AuthenticationScheme = "human" | "device" | "integration";

export class AuthenticationSchemeError extends Error {
	override readonly name = "AuthenticationSchemeError";
}

const SCHEMES: Record<AuthenticationScheme, string> = {
	human: "bearer",
	device: "device",
	integration: "integration",
};

export function readCredential(
	authorizationHeader: string | undefined,
	expected: AuthenticationScheme,
): string {
	if (!authorizationHeader) {
		throw new AuthenticationSchemeError("Authorization header is required");
	}

	const separator = authorizationHeader.indexOf(" ");
	const scheme = authorizationHeader.slice(0, separator).toLowerCase();
	const credential = authorizationHeader.slice(separator + 1).trim();
	if (separator < 1 || scheme !== SCHEMES[expected] || !credential) {
		throw new AuthenticationSchemeError(
			`Expected ${SCHEMES[expected]} authentication scheme`,
		);
	}
	return credential;
}
