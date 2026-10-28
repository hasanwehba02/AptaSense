import {
	canAccessOrder,
	hidesUnauthorizedOrder,
} from "../auth/authorization.js";
import type { HumanPrincipal } from "../auth/principal.js";
import { OrderWorkflowError } from "../orders/order-service.js";

export interface ProcessingRunRecord {
	id: string;
	attemptId: string;
	runNumber: number;
	runStatus: "FINALIZED";
	useStatus: "APPROVED";
}

export interface ProcessingRepository {
	findAttemptAccess(attemptId: string): Promise<{
		integrationSourceId: string;
		orderedByUserId: string | null;
	} | null>;
	reprocess(input: {
		attemptId: string;
		actorUserId: string;
		reason: string;
	}): Promise<ProcessingRunRecord>;
}

export class ProcessingService {
	constructor(private readonly repository: ProcessingRepository) {}

	async reprocess(
		principal: HumanPrincipal,
		attemptId: string,
		reason: string,
	): Promise<ProcessingRunRecord> {
		const attempt = await this.repository.findAttemptAccess(attemptId);
		if (!attempt)
			throw new OrderWorkflowError(
				404,
				"ATTEMPT_NOT_FOUND",
				"Attempt not found",
			);
		if (!canAccessOrder(principal, "APPROVE_REPROCESSING", attempt))
			throw new OrderWorkflowError(
				hidesUnauthorizedOrder(principal, attempt) ? 404 : 403,
				hidesUnauthorizedOrder(principal, attempt)
					? "ATTEMPT_NOT_FOUND"
					: "FORBIDDEN",
				hidesUnauthorizedOrder(principal, attempt)
					? "Attempt not found"
					: "Access denied",
			);
		return this.repository.reprocess({
			attemptId,
			actorUserId: principal.userId,
			reason,
		});
	}
}
