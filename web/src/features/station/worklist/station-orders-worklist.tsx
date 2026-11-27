import { useQuery } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { Link } from "react-router-dom";
import { useApiClient } from "../../../api/api-provider";
import { isApiError } from "../../../api/client";
import type { paths } from "../../../api/generated/schema";
import { ErrorState } from "../../../components/feedback/error-state";
import { LoadingState } from "../../../components/feedback/loading-state";

type StationQuery = NonNullable<
	paths["/v1/station/orders"]["get"]["parameters"]["query"]
>;
type OrderStatus = NonNullable<StationQuery["status"]>;

const statuses: OrderStatus[] = [
	"REQUESTED",
	"IN_PROGRESS",
	"COMPLETED",
	"PARTIAL",
	"FAILED",
	"CANCELLED",
	"CLOSED",
];
const openStatuses = new Set(["REQUESTED", "IN_PROGRESS"]);
const label = (value: string) => value.replaceAll("_", " ");

function statusClass(status: string) {
	if (status === "FAILED" || status === "CANCELLED")
		return "badge badge-danger";
	if (status === "PARTIAL") return "badge badge-warning";
	if (status === "IN_PROGRESS") return "badge badge-accent";
	return "badge badge-neutral";
}

function nextStep(order: {
	status: string;
	sampleStatus: { verified: number };
	activeAttempt: { status: string } | null;
}) {
	if (!openStatuses.has(order.status)) return "No station action";
	if (order.activeAttempt?.status === "RUNNING") return "Monitor attempt";
	if (order.activeAttempt?.status === "CREATED") return "Start reader";
	if (order.sampleStatus.verified > 0) return "Create attempt";
	return "Verify identity & sample";
}

export function StationOrdersWorklist() {
	const client = useApiClient();
	const [sourceCode, setSourceCode] = useState("");
	const [status, setStatus] = useState<OrderStatus | "">("ALL");
	const [orderedFrom, setOrderedFrom] = useState("");
	const [orderedBefore, setOrderedBefore] = useState("");
	const [filterError, setFilterError] = useState("");
	const [filters, setFilters] = useState<StationQuery>({
		limit: 25,
		status: "ALL",
	});
	const [cursors, setCursors] = useState<(string | undefined)[]>([undefined]);
	const [pollStartedAt, setPollStartedAt] = useState(Date.now());
	const cursor = cursors.at(-1);
	const query = useQuery({
		queryKey: ["station-orders", filters, cursor],
		queryFn: () =>
			client.request("get", "/v1/station/orders", {
				query: { ...filters, cursor },
			}),
		refetchInterval: (current) => {
			const items = current.state.data?.items ?? [];
			const hasOpenOrder = items.some((order) =>
				openStatuses.has(order.status),
			);
			return hasOpenOrder && Date.now() - pollStartedAt < 5 * 60_000
				? 15_000
				: false;
		},
		refetchIntervalInBackground: false,
	});

	function applyFilters(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		const normalizedSource = sourceCode.trim().toUpperCase();
		if (normalizedSource && !/^[A-Z][A-Z0-9_]{1,63}$/.test(normalizedSource)) {
			setFilterError(
				"Source code must start with a letter and use 2–64 letters, numbers, or underscores.",
			);
			return;
		}
		if (orderedFrom && orderedBefore && orderedFrom >= orderedBefore) {
			setFilterError("The start date must be before the end date.");
			return;
		}
		setFilterError("");
		setCursors([undefined]);
		setPollStartedAt(Date.now());
		setFilters({
			limit: 25,
			sourceCode: normalizedSource || undefined,
			status: status || undefined,
			orderedFrom: orderedFrom
				? new Date(orderedFrom).toISOString()
				: undefined,
			orderedBefore: orderedBefore
				? new Date(orderedBefore).toISOString()
				: undefined,
		});
	}

	return (
		<section aria-labelledby="station-orders-title">
			<h2 id="station-orders-title">Work queue</h2>
			<form onSubmit={applyFilters} className="worklist-filters" noValidate>
				<div className="filter-field">
					<label htmlFor="station-source">Source code</label>
					<input
						autoComplete="off"
						id="station-source"
						name="sourceCode"
						placeholder="e.g. CLINIC_A"
						spellCheck={false}
						value={sourceCode}
						onChange={(event) => setSourceCode(event.target.value)}
					/>
				</div>
				<div className="filter-field">
					<label htmlFor="station-status">Status</label>
					<select
						id="station-status"
						name="status"
						value={status}
						onChange={(event) =>
							setStatus(event.target.value as OrderStatus | "")
						}
					>
						<option value="ALL">All tests</option>
						<option value="">Active queue</option>
						{statuses.map((value) => (
							<option key={value} value={value}>
								{label(value)}
							</option>
						))}
					</select>
				</div>
				<div className="filter-field">
					<label htmlFor="station-ordered-from">Ordered from</label>
					<input
						id="station-ordered-from"
						name="orderedFrom"
						type="datetime-local"
						value={orderedFrom}
						onChange={(event) => setOrderedFrom(event.target.value)}
					/>
				</div>
				<div className="filter-field">
					<label htmlFor="station-ordered-before">Ordered before</label>
					<input
						id="station-ordered-before"
						name="orderedBefore"
						type="datetime-local"
						value={orderedBefore}
						onChange={(event) => setOrderedBefore(event.target.value)}
					/>
				</div>
				<div className="filter-actions">
					<button type="submit" className="btn btn-primary btn-sm">
						Apply filters
					</button>
					<button
						type="button"
						className="btn btn-secondary btn-sm"
						onClick={() => {
							setSourceCode("");
							setStatus("ALL");
							setOrderedFrom("");
							setOrderedBefore("");
							setFilterError("");
							setCursors([undefined]);
							setPollStartedAt(Date.now());
							setFilters({ limit: 25, status: "ALL" });
						}}
					>
						Reset
					</button>
				</div>
				{filterError ? <p role="alert">{filterError}</p> : null}
			</form>
			{query.isPending ? (
				<LoadingState label="Loading station orders…" />
			) : null}
			{query.isError ? (
				<>
					<ErrorState
						title={
							isApiError(query.error) && query.error.status === 403
								? "Access denied"
								: "Could not load station orders"
						}
						detail={
							isApiError(query.error)
								? query.error.message
								: "Please try again."
						}
					/>
					{!(isApiError(query.error) && query.error.status === 403) ? (
						<button type="button" onClick={() => void query.refetch()}>
							Try again
						</button>
					) : null}
				</>
			) : null}
			{query.data && !query.isError ? (
				<>
					{query.data.items.length === 0 ? (
						<div className="worklist-empty">
							<p className="worklist-empty-heading">
								No orders match these filters.
							</p>
							<p>Adjust the filters or check back when work is assigned.</p>
						</div>
					) : (
						<div className="table-wrapper">
							<table aria-label="Authorized testing station work queue">
								<caption>Authorized testing station work queue</caption>
								<thead>
									<tr>
										<th scope="col">Ordered</th>
										<th scope="col">Source</th>
										<th scope="col">Priority</th>
										<th scope="col">Status</th>
										<th scope="col">Next step</th>
										<th scope="col">Samples</th>
										<th scope="col">Active attempt</th>
										<th scope="col">Test ID</th>
									</tr>
								</thead>
								<tbody>
									{query.data.items.map((order) => (
										<tr key={order.id}>
											<td>{new Date(order.orderedAt).toLocaleString()}</td>
											<td>{order.integrationSourceCode}</td>
											<td>
												<span
													className={
														order.priority === "URGENT"
															? "badge badge-warning"
															: "badge badge-neutral"
													}
												>
													{label(order.priority)}
												</span>
											</td>
											<td>
												<span className={statusClass(order.status)}>
													{label(order.status)}
												</span>
											</td>
											<td className="station-next-step">{nextStep(order)}</td>
											<td>
												{order.sampleStatus.total} total ·{" "}
												{order.sampleStatus.verified} verified ·{" "}
												{order.sampleStatus.consumed} consumed
											</td>
											<td>
												{order.activeAttempt
													? `${label(order.activeAttempt.status)} · attempt ${order.activeAttempt.attemptNumber}`
													: "None"}
											</td>
											<td>
												<Link to={`/station/orders/${order.id}`}>
													{order.testId ?? "Open order"}
												</Link>
											</td>
										</tr>
									))}
								</tbody>
							</table>
						</div>
					)}
					<nav aria-label="Station order pages" className="worklist-pagination">
						<button
							type="button"
							className="btn btn-secondary btn-sm"
							disabled={cursors.length === 1}
							onClick={() => setCursors((current) => current.slice(0, -1))}
						>
							Previous
						</button>
						<span className="pagination-info">Page {cursors.length}</span>
						<button
							type="button"
							className="btn btn-secondary btn-sm"
							disabled={!query.data.nextCursor}
							onClick={() => {
								if (query.data.nextCursor)
									setCursors((current) => [
										...current,
										query.data.nextCursor as string,
									]);
							}}
						>
							Next
						</button>
					</nav>
				</>
			) : null}
		</section>
	);
}
