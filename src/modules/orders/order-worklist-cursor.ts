import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import type { HumanPrincipal } from "../auth/principal.js";
import type { OrderStatus } from "./order-service.js";

export interface WorklistCursorFilters {
	sourceCode: string | null;
	status: OrderStatus | "ALL" | null;
	orderedFrom: string | null;
	orderedBefore: string | null;
}

export interface WorklistCursorPosition {
	orderedAt: Date;
	id: string;
}

interface CursorPayload {
	v: 1;
	audience: string;
	after: { orderedAt: string; id: string };
	filters: WorklistCursorFilters;
	scope: string;
}

const UUID =
	/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const BASE64URL = /^[A-Za-z0-9_-]+$/;

function scopeFingerprint(principal: HumanPrincipal): string {
	return createHash("sha256")
		.update(
			JSON.stringify({
				userId: principal.userId,
				roles: [...principal.roles].sort(),
				sources: [...principal.integrationSourceIds].sort(),
			}),
		)
		.digest("base64url");
}

function isCanonicalDate(value: unknown): value is string {
	if (typeof value !== "string") return false;
	const date = new Date(value);
	return !Number.isNaN(date.valueOf()) && date.toISOString() === value;
}

function sameFilters(
	left: WorklistCursorFilters,
	right: WorklistCursorFilters,
): boolean {
	return (
		left.sourceCode === right.sourceCode &&
		left.status === right.status &&
		left.orderedFrom === right.orderedFrom &&
		left.orderedBefore === right.orderedBefore
	);
}

function isFilters(value: unknown): value is WorklistCursorFilters {
	if (typeof value !== "object" || value === null) return false;
	const candidate = value as Record<string, unknown>;
	return (
		Object.keys(candidate).length === 4 &&
		(candidate.sourceCode === null ||
			typeof candidate.sourceCode === "string") &&
		(candidate.status === null || typeof candidate.status === "string") &&
		(candidate.orderedFrom === null ||
			isCanonicalDate(candidate.orderedFrom)) &&
		(candidate.orderedBefore === null ||
			isCanonicalDate(candidate.orderedBefore))
	);
}

export class InvalidWorklistCursorError extends Error {
	override readonly name = "InvalidWorklistCursorError";
}

export class OrderWorklistCursor {
	private readonly secret: Buffer;

	constructor(
		secret: string,
		private readonly audience = "doctor-orders",
	) {
		this.secret = Buffer.from(secret, "utf8");
		if (this.secret.length < 32) {
			throw new Error("Order worklist cursor secret must be at least 32 bytes");
		}
	}

	encode(
		principal: HumanPrincipal,
		filters: WorklistCursorFilters,
		position: WorklistCursorPosition,
	): string {
		const body = Buffer.from(
			JSON.stringify({
				v: 1,
				audience: this.audience,
				after: { orderedAt: position.orderedAt.toISOString(), id: position.id },
				filters,
				scope: scopeFingerprint(principal),
			} satisfies CursorPayload),
		).toString("base64url");
		return `${body}.${this.sign(body)}`;
	}

	decode(
		cursor: string,
		principal: HumanPrincipal,
		filters: WorklistCursorFilters,
	): WorklistCursorPosition {
		try {
			if (cursor.length > 2048) throw new Error("oversized");
			const parts = cursor.split(".");
			if (
				parts.length !== 2 ||
				!parts[0] ||
				!parts[1] ||
				!BASE64URL.test(parts[0]) ||
				!BASE64URL.test(parts[1])
			) {
				throw new Error("shape");
			}
			const expected = Buffer.from(this.sign(parts[0]), "base64url");
			const actual = Buffer.from(parts[1], "base64url");
			if (
				expected.length !== actual.length ||
				!timingSafeEqual(expected, actual)
			) {
				throw new Error("signature");
			}
			const payload = JSON.parse(
				Buffer.from(parts[0], "base64url").toString("utf8"),
			) as Partial<CursorPayload>;
			if (
				payload.v !== 1 ||
				payload.audience !== this.audience ||
				typeof payload.after !== "object" ||
				payload.after === null ||
				!isCanonicalDate(payload.after.orderedAt) ||
				typeof payload.after.id !== "string" ||
				!UUID.test(payload.after.id) ||
				!isFilters(payload.filters) ||
				!sameFilters(payload.filters, filters) ||
				payload.scope !== scopeFingerprint(principal)
			) {
				throw new Error("claims");
			}
			return {
				orderedAt: new Date(payload.after.orderedAt),
				id: payload.after.id,
			};
		} catch {
			throw new InvalidWorklistCursorError("Cursor is invalid or incompatible");
		}
	}

	private sign(body: string): string {
		return createHmac("sha256", this.secret).update(body).digest("base64url");
	}
}
