export const HUMAN_ROLES = ["DOCTOR", "TEST_OPERATOR", "ADMIN"] as const;

export type HumanRole = (typeof HUMAN_ROLES)[number];

export interface HumanPrincipal {
	type: "human";
	userId: string;
	externalSubject: string;
	roles: ReadonlySet<HumanRole>;
	integrationSourceIds: ReadonlySet<string>;
}

export interface DevicePrincipal {
	type: "device";
	deviceId: string;
	credentialId: string;
}

export interface IntegrationPrincipal {
	type: "integration";
	clientId: string;
	integrationSourceId: string;
	scopes: ReadonlySet<string>;
}
