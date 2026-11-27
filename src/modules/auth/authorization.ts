import type { HumanPrincipal, HumanRole } from "./principal.js";

export const HUMAN_PERMISSIONS = [
	"CREATE_ORDER",
	"CANCEL_ORDER",
	"CLOSE_ORDER",
	"READ_ORDER_WORKLIST",
	"READ_STATION_WORKLIST",
	"READ_ORDER_RESULT",
	"MANAGE_SAMPLE",
	"VERIFY_PATIENT_IDENTITY",
	"MANAGE_ATTEMPT",
	"APPROVE_RETRY",
	"APPROVE_REPROCESSING",
	"READ_AUDIT",
	"MANAGE_USERS",
	"MANAGE_DEVICES",
	"MANAGE_PROCESSING_CONFIG",
] as const;

export type HumanPermission = (typeof HUMAN_PERMISSIONS)[number];

const ALLOWED_ROLES: Record<HumanPermission, ReadonlySet<HumanRole>> = {
	CREATE_ORDER: new Set(["DOCTOR", "ADMIN"]),
	CANCEL_ORDER: new Set(["DOCTOR", "ADMIN"]),
	CLOSE_ORDER: new Set(["DOCTOR", "ADMIN"]),
	READ_ORDER_WORKLIST: new Set(["DOCTOR", "ADMIN"]),
	READ_STATION_WORKLIST: new Set(["TEST_OPERATOR", "ADMIN"]),
	READ_ORDER_RESULT: new Set(["DOCTOR", "ADMIN"]),
	MANAGE_SAMPLE: new Set(["TEST_OPERATOR", "ADMIN"]),
	VERIFY_PATIENT_IDENTITY: new Set(["TEST_OPERATOR", "ADMIN"]),
	MANAGE_ATTEMPT: new Set(["TEST_OPERATOR", "ADMIN"]),
	APPROVE_RETRY: new Set(["DOCTOR", "ADMIN"]),
	APPROVE_REPROCESSING: new Set(["DOCTOR", "ADMIN"]),
	READ_AUDIT: new Set(["ADMIN"]),
	MANAGE_USERS: new Set(["ADMIN"]),
	MANAGE_DEVICES: new Set(["ADMIN"]),
	MANAGE_PROCESSING_CONFIG: new Set(["ADMIN"]),
};

const GLOBAL_PERMISSIONS = new Set<HumanPermission>([
	"MANAGE_USERS",
	"MANAGE_DEVICES",
	"MANAGE_PROCESSING_CONFIG",
]);

export function canHuman(
	principal: HumanPrincipal,
	permission: HumanPermission,
	integrationSourceId?: string,
): boolean {
	const hasRole = hasHumanPermission(principal, permission);
	if (!hasRole) return false;
	if (GLOBAL_PERMISSIONS.has(permission))
		return integrationSourceId === undefined;
	return (
		integrationSourceId !== undefined &&
		principal.integrationSourceIds.has(integrationSourceId)
	);
}

export function canAccessOrder(
	principal: HumanPrincipal,
	permission: HumanPermission,
	order: { integrationSourceId: string; orderedByUserId: string | null },
): boolean {
	if (!canHuman(principal, permission, order.integrationSourceId)) return false;
	if (principal.roles.has("ADMIN")) return true;
	if (principal.roles.has("DOCTOR"))
		return order.orderedByUserId === principal.userId;
	return true;
}

export function hidesUnauthorizedOrder(
	principal: HumanPrincipal,
	order: { integrationSourceId: string; orderedByUserId: string | null },
): boolean {
	return (
		principal.roles.has("DOCTOR") &&
		!principal.roles.has("ADMIN") &&
		(!principal.integrationSourceIds.has(order.integrationSourceId) ||
			order.orderedByUserId !== principal.userId)
	);
}

export function hasHumanPermission(
	principal: HumanPrincipal,
	permission: HumanPermission,
): boolean {
	return [...principal.roles].some((role) =>
		ALLOWED_ROLES[permission].has(role),
	);
}
