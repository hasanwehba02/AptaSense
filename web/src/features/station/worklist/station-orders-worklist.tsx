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

export function StationOrdersWorklist() {
	const client = useApiClient();
	const [sourceCode, setSourceCode] = useState("");
	const [status, setStatus] = useState<OrderStatus | "">("");
	const [orderedFrom, setOrderedFrom] = useState("");
	const [orderedBefore, setOrderedBefore] = useState("");
	const [filterError, setFilterError] = useState("");
	const [filters, setFilters] = useState<StationQuery>({ limit: 25 });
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
			<form onSubmit={applyFilters}>
				<label htmlFor="station-source">Source code</label>
				<input
					id="station-source"
					value={sourceCode}
					onChange={(event) => setSourceCode(event.target.value)}
				/>
				<label htmlFor="station-status">Status</label>
				<select
					id="station-status"
					value={status}
					onChange={(event) =>
						setStatus(event.target.value as OrderStatus | "")
					}
				>
					<option value="">Default queue</option>
					{statuses.map((value) => (
						<option key={value} value={value}>
							{label(value)}
						</option>
					))}
				</select>
				<label htmlFor="station-ordered-from">Ordered from</label>
				<input
					id="station-ordered-from"
					type="datetime-local"
					value={orderedFrom}
					onChange={(event) => setOrderedFrom(event.target.value)}
				/>
				<label htmlFor="station-ordered-before">Ordered before</label>
				<input
					id="station-ordered-before"
					type="datetime-local"
					value={orderedBefore}
					onChange={(event) => setOrderedBefore(event.target.value)}
				/>
				<button type="submit">Apply filters</button>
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
						<p>No orders match these filters.</p>
					) : (
						<div style={{ overflowX: "auto" }}>
							<table>
								<caption>Authorized testing station work queue</caption>
								<thead>
									<tr>
										<th scope="col">Ordered</th>
										<th scope="col">Source</th>
										<th scope="col">Priority</th>
										<th scope="col">Status</th>
										<th scope="col">Samples</th>
										<th scope="col">Active attempt</th>
									</tr>
								</thead>
								<tbody>
									{query.data.items.map((order) => (
										<tr key={order.id}>
											<td>{new Date(order.orderedAt).toLocaleString()}</td>
											<td>{order.integrationSourceCode}</td>
											<td>{label(order.priority)}</td>
											<td>{label(order.status)}</td>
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
													Open order
												</Link>
											</td>
										</tr>
									))}
								</tbody>
							</table>
						</div>
					)}
					<nav aria-label="Station order pages">
						<button
							type="button"
							disabled={cursors.length === 1}
							onClick={() => setCursors((current) => current.slice(0, -1))}
						>
							Previous
						</button>
						<span>Page {cursors.length}</span>
						<button
							type="button"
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
