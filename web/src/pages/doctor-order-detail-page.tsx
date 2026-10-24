import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useParams } from "react-router-dom";
import { useApiClient } from "../api/api-provider";
import { isApiError } from "../api/client";
import type { paths } from "../api/generated/schema";
import { ErrorState } from "../components/feedback/error-state";
import { LoadingState } from "../components/feedback/loading-state";
import { ClinicalNotes } from "../features/doctor/actions/clinical-notes";
import { DoctorOrderActions } from "../features/doctor/actions/doctor-order-actions";

type Order =
	paths["/v1/orders/{orderId}"]["get"]["responses"][200]["content"]["application/json"];
type Results =
	paths["/v1/orders/{orderId}/results"]["get"]["responses"][200]["content"]["application/json"];

const statusLabel = (value: string) => value.replaceAll("_", " ");
const isActive = (status: string | undefined) =>
	status === "REQUESTED" || status === "IN_PROGRESS";

function statusBadge(value: string) {
	switch (value) {
		case "POSITIVE":
			return "badge badge-positive badge-dot";
		case "NEGATIVE":
			return "badge badge-negative badge-dot";
		case "INDETERMINATE":
		case "PARTIAL":
			return "badge badge-warning badge-dot";
		case "FAILED":
		case "CANCELLED":
		case "INVALID":
		case "VOIDED":
			return "badge badge-danger";
		case "COMPLETED":
		case "CURRENT":
			return "badge badge-accent";
		default:
			return "badge badge-neutral";
	}
}

function TargetTable({
	targets,
}: {
	targets: Results["attempts"][number]["runs"][number]["targets"];
}) {
	return (
		<div className="table-wrapper">
			<table>
				<caption>Independent target results</caption>
				<thead>
					<tr>
						<th scope="col">Target</th>
						<th scope="col">Classification</th>
						<th scope="col">Validity</th>
						<th scope="col">Signal</th>
					</tr>
				</thead>
				<tbody>
					{targets.map((target) => (
						<tr key={target.targetCode}>
							<td>
								{target.displayName}{" "}
								<span className="text-meta">({target.targetCode})</span>
							</td>
							<td>
								<span className={statusBadge(target.classification)}>
									{statusLabel(target.classification)}
								</span>
							</td>
							<td>
								<span
									className={
										target.validity === "VALID"
											? "badge badge-neutral"
											: "badge badge-danger"
									}
								>
									{statusLabel(target.validity)}
								</span>
							</td>
							<td className="tabular-nums">
								{target.signalValue ?? "Unavailable"}
							</td>
						</tr>
					))}
				</tbody>
			</table>
		</div>
	);
}

function ResultsHistory({ results }: { results: Results }) {
	return (
		<section className="order-section" aria-labelledby="results-title">
			<h2 id="results-title" className="order-section-title">
				Respiratory panel results
			</h2>
			<div className="results-disclaimer" role="note">
				<span className="results-disclaimer-badge">RESEARCH ONLY</span>
				<span>
					This simulated research data is not clinically validated and must not
					be used for diagnostic decisions or patient care.
				</span>
			</div>
			<fieldset className="results-summary-strip">
				<legend className="results-summary-label">Panel result summary</legend>
				<span className="results-summary-value">
					Panel summary: {results.panelSummary ?? "No finalized panel summary"}
				</span>
			</fieldset>
			{results.warnings.length ? (
				<section className="results-warnings" aria-label="Result warnings">
					<h3 className="results-warnings-title">Warnings</h3>
					<ul className="results-warnings-list">
						{results.warnings.map((warning) => (
							<li key={warning}>{warning}</li>
						))}
					</ul>
				</section>
			) : null}
			{results.attempts.flatMap((attempt) => attempt.runs).length === 0 ? (
				<p className="results-empty">
					No finalized processing runs are available.
				</p>
			) : (
				results.attempts.map((attempt) => (
					<section className="attempt-section" key={attempt.id}>
						<h3 className="attempt-heading">
							Attempt {attempt.attemptNumber}: {statusLabel(attempt.status)}
						</h3>
						{attempt.runs.map((run) => (
							<section className="run-section" key={run.id}>
								<div className="run-header">
									<h4
										className={`run-label${run.id === results.currentRunId ? " run-label--current" : ""}`}
									>
										{run.id === results.currentRunId ? "Current" : "Historical"}{" "}
										run {run.runNumber}: {statusLabel(run.useStatus)}
									</h4>
								</div>
								{run.voidReason ? (
									<p className="run-void-notice">
										Void reason: {run.voidReason}
									</p>
								) : null}
								<TargetTable targets={run.targets} />
							</section>
						))}
					</section>
				))
			)}
		</section>
	);
}

function OrderPage({ resultsOnly }: { resultsOnly: boolean }) {
	const { orderId } = useParams();
	const client = useApiClient();
	const queryClient = useQueryClient();
	const resolvedOrderId = orderId ?? "";
	const orderQuery = useQuery({
		queryKey: ["doctor-order", resolvedOrderId],
		enabled: Boolean(orderId),
		queryFn: () =>
			client.requestPath("get", "/v1/orders/{orderId}", {
				orderId: resolvedOrderId,
			}),
		refetchInterval: (query) =>
			isActive((query.state.data as Order | undefined)?.status) ? 5000 : false,
	});
	const resultsQuery = useQuery({
		queryKey: ["doctor-order-results", resolvedOrderId],
		enabled: Boolean(orderId),
		queryFn: () =>
			client.requestPath("get", "/v1/orders/{orderId}/results", {
				orderId: resolvedOrderId,
			}),
		refetchInterval: isActive(orderQuery.data?.status) ? 5000 : false,
	});
	const attemptsQuery = useQuery({
		queryKey: ["doctor-order-attempts", resolvedOrderId],
		enabled: Boolean(orderId),
		queryFn: () =>
			client.requestPath("get", "/v1/orders/{orderId}/attempts", {
				orderId: resolvedOrderId,
			}),
		refetchInterval: isActive(orderQuery.data?.status) ? 5000 : false,
	});
	const actionMutation = useMutation({
		mutationFn: ({
			path,
			body,
		}: {
			path:
				| "/v1/orders/{orderId}/retries"
				| "/v1/orders/{orderId}/cancel"
				| "/v1/orders/{orderId}/close";
			body: object;
		}) =>
			client.requestPath(
				"post",
				path,
				{ orderId: resolvedOrderId },
				{
					body: JSON.stringify(body),
					headers: { "content-type": "application/json" },
				},
			),
		onSuccess: async () => {
			await queryClient.invalidateQueries({ queryKey: ["doctor-orders"] });
			await queryClient.invalidateQueries({
				queryKey: ["doctor-order", resolvedOrderId],
			});
			await queryClient.invalidateQueries({
				queryKey: ["doctor-order-results", resolvedOrderId],
			});
			await queryClient.invalidateQueries({
				queryKey: ["doctor-order-attempts", resolvedOrderId],
			});
		},
	});
	const noteMutation = useMutation({
		mutationFn: (text: string) =>
			client.requestPath(
				"post",
				"/v1/orders/{orderId}/notes",
				{ orderId: resolvedOrderId },
				{
					body: JSON.stringify({ text }),
					headers: { "content-type": "application/json" },
				},
			),
		onSuccess: () =>
			queryClient.invalidateQueries({
				queryKey: ["doctor-order-results", resolvedOrderId],
			}),
	});

	if (!orderId) return <ErrorState title="Order unavailable" />;
	if (orderQuery.isPending || resultsQuery.isPending || attemptsQuery.isPending)
		return <LoadingState label="Loading order…" />;
	const error = orderQuery.error ?? resultsQuery.error ?? attemptsQuery.error;
	if (error)
		return (
			<ErrorState
				title={
					isApiError(error) && error.status === 403
						? "Access denied"
						: "Could not load order"
				}
				detail={isApiError(error) ? error.message : undefined}
			/>
		);
	const order = orderQuery.data;
	const results = resultsQuery.data;
	if (!order || !results) return <ErrorState title="Order unavailable" />;
	const loadingAction = actionMutation.isPending
		? actionMutation.variables?.path.endsWith("retries")
			? "retry"
			: actionMutation.variables?.path.endsWith("cancel")
				? "cancel"
				: "close"
		: undefined;

	return (
		<section aria-labelledby="order-detail-title">
			<nav aria-label="Breadcrumb" className="order-detail-breadcrumb">
				<Link to="/doctor/orders">Orders worklist</Link>
			</nav>
			<header className="order-detail-header">
				<h1 id="order-detail-title" className="order-detail-title">
					Order {order.externalOrderId ?? order.id}
				</h1>
				<div className="order-detail-meta">
					<span className={statusBadge(order.status)}>
						{statusLabel(order.status)}
					</span>
					<span
						className={
							order.priority === "URGENT"
								? "badge badge-warning"
								: "badge badge-neutral"
						}
					>
						{statusLabel(order.priority)} priority
					</span>
				</div>
			</header>
			<div className="order-detail-layout">
				<div className="order-detail-main">
					{!resultsOnly ? (
						<>
							<section
								className="order-section"
								aria-labelledby="samples-title"
							>
								<h2 id="samples-title" className="order-section-title">
									Samples
								</h2>
								<ul className="samples-list">
									{order.samples.map((sample) => (
										<li className="sample-item" key={sample.id}>
											<span className="sample-code">{sample.sampleCode}</span>
											<span className={statusBadge(sample.status)}>
												{statusLabel(sample.status)}
											</span>
										</li>
									))}
								</ul>
							</section>
							<section
								className="order-section"
								aria-labelledby="attempts-title"
							>
								<h2 id="attempts-title" className="order-section-title">
									Attempt history
								</h2>
								<ul className="attempts-list">
									{attemptsQuery.data?.map((attempt) => (
										<li className="attempt-item" key={attempt.id}>
											<span>Attempt {attempt.attemptNumber}</span>
											<span className={statusBadge(attempt.status)}>
												{statusLabel(attempt.status)}
											</span>
										</li>
									))}
								</ul>
							</section>
						</>
					) : null}
					<ResultsHistory results={results} />
				</div>
				{!resultsOnly ? (
					<aside className="order-detail-sidebar">
						<ClinicalNotes
							notes={results.notes}
							onAdd={async (text) => {
								await noteMutation.mutateAsync(text);
							}}
							disabled={noteMutation.isPending}
							loading={noteMutation.isPending}
							error={
								noteMutation.error instanceof Error
									? noteMutation.error.message
									: undefined
							}
						/>
						<DoctorOrderActions
							onRetry={async (sampleId, reason) => {
								await actionMutation.mutateAsync({
									path: "/v1/orders/{orderId}/retries",
									body: { sampleId, reason },
								});
							}}
							onCancel={async (reason) => {
								await actionMutation.mutateAsync({
									path: "/v1/orders/{orderId}/cancel",
									body: { reason },
								});
							}}
							onClose={async (reason) => {
								await actionMutation.mutateAsync({
									path: "/v1/orders/{orderId}/close",
									body: { reason },
								});
							}}
							disabled={actionMutation.isPending}
							loadingAction={loadingAction}
							error={
								actionMutation.error instanceof Error
									? actionMutation.error.message
									: undefined
							}
						/>
					</aside>
				) : null}
			</div>
		</section>
	);
}

export function DoctorOrderDetailPage() {
	return <OrderPage resultsOnly={false} />;
}
export function DoctorOrderResultsPage() {
	return <OrderPage resultsOnly />;
}
