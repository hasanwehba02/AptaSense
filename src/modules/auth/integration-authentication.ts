import type { IntegrationPrincipal } from "./principal.js";

export interface IntegrationCredentialVerifier {
	verify(credential: string): Promise<IntegrationPrincipal>;
}

export const INTEGRATION_SCOPES = ["orders:write", "orders:read"] as const;

export type IntegrationScope = (typeof INTEGRATION_SCOPES)[number];

export function canIntegration(
	principal: IntegrationPrincipal,
	scope: IntegrationScope,
	integrationSourceId: string,
): boolean {
	return (
		principal.integrationSourceId === integrationSourceId &&
		principal.scopes.has(scope)
	);
}
