import { useQuery } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { Link } from "react-router-dom";
import { useApiClient } from "../../../api/api-provider";
import { isApiError } from "../../../api/client";
import type { paths } from "../../../api/generated/schema";
import { ErrorState } from "../../../components/feedback/error-state";
import { LoadingState } from "../../../components/feedback/loading-state";

type OrderQuery = NonNullable<
	paths["/v1/orders"]["get"]["parameters"]["query"]
>;
type OrderStatus = NonNullable<OrderQuery["status"]>;

const statuses: OrderStatus[] = [
	"REQUESTED",
	"IN_PROGRESS",
	"COMPLETED",
	"PARTIAL",
	"FAILED",
	"CANCELLED",
	"CLOSED",
];

const statusLabel = (status: string) => status.replaceAll("_", " ");

function classifyStatus(status: string): string {
	switch (status) {
		case "COMPLETED":
			return "badge badge-accent";
		case "FAILED":
		case "CANCELLED":
			return "badge badge-danger";
		case "IN_PROGRESS":
		case "REQUESTED":
			return "badge badge-neutral";
		case "PARTIAL":
			return "badge badge-warning";
		default:
			return "badge badge-neutral";
	}
}

function classifyPriority(priority: string): string {
	return priority === "URGENT" ? "badge badge-warning" : "badge badge-neutral";
}

function classifyResult(availability: string): string {
	switch (availability) {
		case "AVAILABLE":
			return "badge badge-accent";
		case "NOT_AVAILABLE":
			return "badge badge-neutral";
		default:
			return "badge badge-neutral";
	}
}

export function DoctorOrdersWorklist() {
	const client = useApiClient();
	const [sourceCode, setSourceCode] = useState("");
	const [status, setStatus] = useState<OrderStatus | "">("");
	const [orderedFrom, setOrderedFrom] = useState("");
	const [orderedBefore, setOrderedBefore] = useState("");
	const [filterError, setFilterError] = useState("");
	const [filters, setFilters] = useState<OrderQuery>({ limit: 25 });
	const [cursors, setCursors] = useState<(string | undefined)[]>([undefined]);
	const cursor = cursors.at(-1);
	const query = useQuery({
		queryKey: ["doctor-orders", filters, cursor],
		queryFn: async () =>
			await client.request("get", "/v1/orders", {
				query: { ...filters, cursor },
			}),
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
		<section aria-labelledby="doctor-orders-title">
			<div className="page-title-band">
				<div className="page-title-row">
					<h1 id="doctor-orders-title" className="page-title">
						Orders worklist
					</h1>
					<div className="page-actions">
						<Link to="/doctor/orders/new" className="btn btn-primary">
							New order
						</Link>
					</div>
				</div>
				<p className="page-context">
					Authorized respiratory panel orders · 25 per page
				</p>
			</div>

			<form onSubmit={applyFilters} className="worklist-filters" noValidate>
				<div className="filter-field">
					<label htmlFor="order-source">Source code</label>
					<input
						id="order-source"
						value={sourceCode}
						placeholder="e.g. CLINIC_A"
						onChange={(event) => setSourceCode(event.target.value)}
					/>
				</div>
				<div className="filter-field">
					<label htmlFor="order-status">Status</label>
					<select
						id="order-status"
						value={status}
						onChange={(event) =>
							setStatus(event.target.value as OrderStatus | "")
						}
					>
						<option value="">All statuses</option>
						{statuses.map((value) => (
							<option key={value} value={value}>
								{statusLabel(value)}
							</option>
						))}
					</select>
				</div>
				<div className="filter-field">
					<label htmlFor="ordered-from">Ordered from</label>
					<input
						id="ordered-from"
						type="datetime-local"
						value={orderedFrom}
						onChange={(event) => setOrderedFrom(event.target.value)}
					/>
				</div>
				<div className="filter-field">
					<label htmlFor="ordered-before">Ordered before</label>
					<input
						id="ordered-before"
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
							setStatus("");
							setOrderedFrom("");
							setOrderedBefore("");
							setFilterError("");
							setCursors([undefined]);
							setFilters({ limit: 25 });
						}}
					>
						Reset
					</button>
				</div>
				{filterError ? (
					<p role="alert" className="worklist-filter-error">
						{filterError}
					</p>
				) : null}
			</form>

			{query.isPending ? <LoadingState label="Loading orders…" /> : null}
			{query.isError ? (
				<>
					<ErrorState
						title={
							isApiError(query.error) && query.error.status === 403
								? "Access denied"
								: "Could not load orders"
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
							<p>Try adjusting the filters above.</p>
						</div>
					) : (
						<div className="table-wrapper">
							<table aria-label="Authorized respiratory test orders">
								<thead>
									<tr>
										<th scope="col">Ordered</th>
										<th scope="col">Source</th>
										<th scope="col">Patient ref</th>
										<th scope="col">Test ID</th>
										<th scope="col">Priority</th>
										<th scope="col">Status</th>
										<th scope="col">Result</th>
									</tr>
								</thead>
								<tbody>
									{query.data.items.map((order) => (
										<tr key={order.id}>
											<td>
												<time dateTime={order.orderedAt}>
													{new Date(order.orderedAt).toLocaleString()}
												</time>
											</td>
											<td>{order.integrationSourceCode}</td>
											<td className="text-meta">{order.externalPatientId}</td>
											<td>
												<Link
													to={`/doctor/orders/${order.id}`}
													className="order-ref-link"
												>
													{order.testId ??
														order.externalOrderId ??
														"View order"}
												</Link>
											</td>
											<td>
												<span className={classifyPriority(order.priority)}>
													{statusLabel(order.priority)}
												</span>
											</td>
											<td>
												<span className={classifyStatus(order.status)}>
													{statusLabel(order.status)}
												</span>
											</td>
											<td>
												<span
													className={classifyResult(order.resultAvailability)}
												>
													{statusLabel(order.resultAvailability)}
												</span>
												{order.latestOutcome ? (
													<span className="text-meta">
														{" "}
														· {statusLabel(order.latestOutcome)}
													</span>
												) : null}
											</td>
										</tr>
									))}
								</tbody>
							</table>
						</div>
					)}
					<nav aria-label="Orders pages" className="worklist-pagination">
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
