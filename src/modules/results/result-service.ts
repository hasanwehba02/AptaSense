import {
	canAccessOrder,
	hidesUnauthorizedOrder,
} from "../auth/authorization.js";
import type { HumanPrincipal } from "../auth/principal.js";
import { OrderWorkflowError } from "../orders/order-service.js";

export interface TargetResult {
	targetCode: string;
	displayName: string;
	validity: string;
	signalValue: string | null;
	classification: string;
	createdAt: Date;
}

export interface RunResult {
	id: string;
	runNumber: number;
	useStatus: string;
	configurationVersion: number;
	createdAt: Date;
	finalizedAt: Date;
	voidReason: string | null;
	targets: TargetResult[];
}

export interface AttemptResult {
	id: string;
	attemptNumber: number;
	status: string;
	completedAt: Date | null;
	runs: RunResult[];
}

export interface NoteRecord {
	id: string;
	authorId: string;
	text: string;
	createdAt: Date;
	kind?: "DOCTOR" | "STATION";
	sharedWithStation?: boolean;
}

export interface OrderResult {
	orderId: string;
	status: string;
	latestOutcome: string | null;
	currentRunId: string | null;
	panelSummary: string | null;
	warnings: string[];
	attempts: AttemptResult[];
	notes: NoteRecord[];
}

export interface AuditRecord {
	id: string;
	action: string;
	actorType: string;
	actorId: string | null;
	previousState: string | null;
	newState: string | null;
	details: Record<string, unknown>;
	createdAt: Date;
}

export interface ResultRepository {
	findOrderAccess(orderId: string): Promise<{
		integrationSourceId: string;
		orderedByUserId: string | null;
	} | null>;
	findRunAccess(runId: string): Promise<{
		integrationSourceId: string;
		orderedByUserId: string | null;
	} | null>;
	getOrderResult(orderId: string): Promise<OrderResult>;
	listStationNotes(orderId: string): Promise<NoteRecord[]>;
	addNote(input: {
		orderId: string;
		actorUserId: string;
		text: string;
		kind?: NoteRecord["kind"];
		sharedWithStation?: boolean;
	}): Promise<NoteRecord>;
	listAudit(orderId: string): Promise<AuditRecord[]>;
	voidRun(input: {
		runId: string;
		actorUserId: string;
		reason: string;
	}): Promise<void>;
}

export class ResultService {
	constructor(private readonly repository: ResultRepository) {}

	async get(principal: HumanPrincipal, orderId: string): Promise<OrderResult> {
		await this.authorizeOrder(principal, orderId, "READ_ORDER_RESULT");
		return this.repository.getOrderResult(orderId);
	}

	async addNote(
		principal: HumanPrincipal,
		orderId: string,
		text: string,
		sharedWithStation = false,
	): Promise<NoteRecord> {
		await this.authorizeOrder(principal, orderId, "READ_ORDER_RESULT");
		return this.repository.addNote({
			orderId,
			actorUserId: principal.userId,
			text,
			sharedWithStation,
		});
	}

	async listStationNotes(
		principal: HumanPrincipal,
		orderId: string,
	): Promise<NoteRecord[]> {
		await this.authorizeOrder(principal, orderId, "READ_STATION_WORKLIST");
		return this.repository.listStationNotes(orderId);
	}

	async addStationNote(
		principal: HumanPrincipal,
		orderId: string,
		text: string,
	): Promise<NoteRecord> {
		await this.authorizeOrder(principal, orderId, "READ_STATION_WORKLIST");
		return this.repository.addNote({
			orderId,
			actorUserId: principal.userId,
			text,
			kind: "STATION",
		});
	}

	async audit(
		principal: HumanPrincipal,
		orderId: string,
	): Promise<AuditRecord[]> {
		await this.authorizeOrder(principal, orderId, "READ_AUDIT");
		return this.repository.listAudit(orderId);
	}

	async voidRun(
		principal: HumanPrincipal,
		runId: string,
		reason: string,
	): Promise<void> {
		const run = await this.repository.findRunAccess(runId);
		if (!run)
			throw new OrderWorkflowError(
				404,
				"RUN_NOT_FOUND",
				"Processing run not found",
			);
		if (!canAccessOrder(principal, "APPROVE_REPROCESSING", run))
			throw new OrderWorkflowError(
				hidesUnauthorizedOrder(principal, run) ? 404 : 403,
				hidesUnauthorizedOrder(principal, run) ? "RUN_NOT_FOUND" : "FORBIDDEN",
				hidesUnauthorizedOrder(principal, run)
					? "Processing run not found"
					: "Access denied",
			);
		await this.repository.voidRun({
			runId,
			actorUserId: principal.userId,
			reason,
		});
	}

	private async authorizeOrder(
		principal: HumanPrincipal,
		orderId: string,
		permission: "READ_ORDER_RESULT" | "READ_STATION_WORKLIST" | "READ_AUDIT",
	): Promise<void> {
		const order = await this.repository.findOrderAccess(orderId);
		if (!order || !canAccessOrder(principal, permission, order))
			throw new OrderWorkflowError(404, "ORDER_NOT_FOUND", "Order not found");
	}
}
