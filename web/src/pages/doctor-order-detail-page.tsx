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

type ResultAttempt = Results["attempts"][number];
type ResultRun = ResultAttempt["runs"][number];
type TestAttempt =
	paths["/v1/orders/{orderId}/attempts"]["get"]["responses"][200]["content"]["application/json"][number];

function ResultWarnings({ warnings }: { warnings: Results["warnings"] }) {
	if (!warnings.length) return null;
	return (
		<section className="results-warnings" aria-label="Result warnings">
			<h3 className="results-warnings-title">Result warnings</h3>
			<ul className="results-warnings-list">
				{warnings.map((warning) => (
					<li key={warning}>{warning}</li>
				))}
			</ul>
		</section>
	);
}

function ResultTable({ run, current }: { run: ResultRun; current?: boolean }) {
	return (
		<section className="run-section">
			<h3 className={current ? "run-label run-label--current" : "run-label"}>
				{current ? "Current" : "Historical"} run {run.runNumber}:{" "}
				{statusLabel(run.useStatus)}
			</h3>
			{run.voidReason && (
				<p className="run-void-notice">Void reason: {run.voidReason}</p>
			)}
			<TargetTable targets={run.targets} />
		</section>
	);
}

function ResultOverview({
	results,
	status,
	current,
}: {
	results: Results;
	status: Order["status"];
	current: ResultRun | undefined;
}) {
	if (current)
		return (
			<section className="test-overview" aria-labelledby="results-title">
				<h2 id="results-title">Respiratory panel results</h2>
				{results.panelSummary && (
					<p className="test-result-summary">
						Panel summary: {results.panelSummary}
					</p>
				)}
				<ResultWarnings warnings={results.warnings} />
				<ResultTable run={current} current />
			</section>
		);

	const explanation =
		status === "CANCELLED"
			? "No result was issued for this cancelled test."
			: status === "REQUESTED"
				? "The Testing Station has not started this test."
				: status === "IN_PROGRESS"
					? "The test is in progress. The result will appear here when it’s ready."
					: status === "FAILED"
						? "The test ended without a current result."
						: "No current result is available for this test.";

	return (
		<section
			className="test-overview test-overview--status"
			aria-labelledby="results-title"
		>
			<h2 id="results-title">
				{isActive(status) ? "Awaiting results" : "No current result"}
			</h2>
			<p>{explanation}</p>
			<ResultWarnings warnings={results.warnings} />
		</section>
	);
}

function PreviousRuns({
	attempts,
	expanded,
}: {
	attempts: ResultAttempt[];
	expanded: boolean;
}) {
	if (!attempts.length) return null;
	return (
		<details
			className="test-overview test-previous-runs"
			open={expanded || undefined}
		>
			<summary>Previous runs</summary>
			{attempts.map((attempt) => (
				<section className="attempt-section" key={attempt.id}>
					<h3 className="attempt-heading">
						Attempt {attempt.attemptNumber}: {statusLabel(attempt.status)}
					</h3>
					{attempt.runs.map((run) => (
						<ResultTable key={run.id} run={run} />
					))}
				</section>
			))}
		</details>
	);
}

function TestActivity({
	samples,
	attempts,
}: {
	samples: Order["samples"];
	attempts: TestAttempt[];
}) {
	return (
		<section
			className="sidebar-panel test-activity"
			aria-labelledby="test-activity-title"
		>
			<h2 id="test-activity-title" className="sidebar-panel-title">
				Test activity
			</h2>
			<h3>Samples</h3>
			{samples.length ? (
				<ul className="samples-list">
					{samples.map((sample) => (
						<li className="sample-item" key={sample.id}>
							<span className="sample-code">{sample.sampleCode}</span>
							<span className={statusBadge(sample.status)}>
								{statusLabel(sample.status)}
							</span>
						</li>
					))}
				</ul>
			) : (
				<p>No samples registered.</p>
			)}
			<h3>Attempt history</h3>
			{attempts.length ? (
				<ul className="attempts-list">
					{attempts.map((attempt) => (
						<li className="attempt-item" key={attempt.id}>
							<span>Attempt {attempt.attemptNumber}</span>
							<span className={statusBadge(attempt.status)}>
								{statusLabel(attempt.status)}
							</span>
						</li>
					))}
				</ul>
			) : (
				<p>No attempts started.</p>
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
		refetchInterval: (query) =>
			isActive(orderQuery.data?.status) || isActive(query.state.data?.status)
				? 5000
				: false,
	});
	const attemptsQuery = useQuery({
		queryKey: ["doctor-order-attempts", resolvedOrderId],
		enabled: Boolean(orderId) && !resultsOnly,
		queryFn: () =>
			client.requestPath("get", "/v1/orders/{orderId}/attempts", {
				orderId: resolvedOrderId,
			}),
		refetchInterval:
			isActive(orderQuery.data?.status) || isActive(resultsQuery.data?.status)
				? 5000
				: false,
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
		mutationFn: ({
			text,
			shareWithStation,
		}: {
			text: string;
			shareWithStation: boolean;
		}) =>
			client.requestPath(
				"post",
				"/v1/orders/{orderId}/notes",
				{ orderId: resolvedOrderId },
				{
					body: JSON.stringify({
						text,
						...(shareWithStation ? { shareWithStation } : {}),
					}),
					headers: { "content-type": "application/json" },
				},
			),
		onSuccess: () =>
			Promise.all([
				queryClient.invalidateQueries({
					queryKey: ["doctor-order-results", resolvedOrderId],
				}),
				queryClient.invalidateQueries({
					queryKey: ["station-order-notes", resolvedOrderId],
				}),
			]),
	});

	if (!orderId) return <ErrorState title="Order unavailable" />;
	if (
		orderQuery.isPending ||
		resultsQuery.isPending ||
		(!resultsOnly && attemptsQuery.isPending)
	)
		return <LoadingState label="Loading order…" />;
	const error =
		orderQuery.error ??
		resultsQuery.error ??
		(resultsOnly ? null : attemptsQuery.error);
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

	const current = results.attempts
		.flatMap((attempt) => attempt.runs)
		.find((run) => run.id === results.currentRunId);
	const history = results.attempts
		.map((attempt) => ({
			...attempt,
			runs: attempt.runs.filter((run) => run.id !== current?.id),
		}))
		.filter((attempt) => attempt.runs.length);
	const attempts = attemptsQuery.data ?? [];
	const latestAttempt = attempts.reduce<TestAttempt | undefined>(
		(latest, attempt) =>
			!latest || attempt.attemptNumber > latest.attemptNumber
				? attempt
				: latest,
		undefined,
	);
	const canCancel = isActive(order.status);
	const canClose = ["COMPLETED", "PARTIAL", "FAILED", "CANCELLED"].includes(
		order.status,
	);
	const retrySamples =
		latestAttempt &&
		["FAILED", "TIMED_OUT", "PARTIAL", "CANCELLED"].includes(
			latestAttempt.status,
		) &&
		!["CANCELLED", "CLOSED", "COMPLETED"].includes(order.status)
			? order.samples.filter(
					(sample) =>
						sample.status === "VERIFIED" &&
						!attempts.some((attempt) => attempt.sampleId === sample.id),
				)
			: [];

	return (
		<section aria-labelledby="order-detail-title">
			<nav aria-label="Breadcrumb" className="order-detail-breadcrumb">
				<Link
					to={resultsOnly ? `/doctor/orders/${order.id}` : "/doctor/orders"}
				>
					{resultsOnly ? "Test details" : "Orders worklist"}
				</Link>
			</nav>
			<header className="order-detail-header">
				<h1 id="order-detail-title" className="order-detail-title">
					{order.testId ? `Test ${order.testId}` : "Test details"}
				</h1>
				<div className="order-detail-meta">
					<span className={statusBadge(order.status)}>
						{statusLabel(order.status).toLowerCase()}
					</span>
					<span>
						{order.priority === "URGENT" ? "Urgent" : "Routine"} priority
					</span>
				</div>
			</header>
			<ResultOverview
				results={results}
				status={order.status}
				current={current}
			/>
			{!resultsOnly && (
				<div className="test-followup">
					<ClinicalNotes
						key={order.id}
						notes={results.notes}
						onAdd={async (text, shareWithStation) => {
							await noteMutation.mutateAsync({ text, shareWithStation });
						}}
						disabled={noteMutation.isPending}
						loading={noteMutation.isPending}
						error={
							noteMutation.error instanceof Error
								? noteMutation.error.message
								: undefined
						}
					/>
					<div className="test-followup-side">
						<TestActivity samples={order.samples} attempts={attempts} />
						{(canCancel || canClose || retrySamples.length > 0) && (
							<DoctorOrderActions
								key={order.id}
								retrySamples={retrySamples}
								onRetry={
									retrySamples.length
										? async (sampleId, reason) => {
												await actionMutation.mutateAsync({
													path: "/v1/orders/{orderId}/retries",
													body: { sampleId, reason },
												});
											}
										: undefined
								}
								onCancel={
									canCancel
										? async (reason) => {
												await actionMutation.mutateAsync({
													path: "/v1/orders/{orderId}/cancel",
													body: { reason },
												});
											}
										: undefined
								}
								onClose={
									canClose
										? async (reason) => {
												await actionMutation.mutateAsync({
													path: "/v1/orders/{orderId}/close",
													body: { reason },
												});
											}
										: undefined
								}
								disabled={actionMutation.isPending}
								loadingAction={loadingAction}
								error={
									actionMutation.error instanceof Error
										? actionMutation.error.message
										: undefined
								}
							/>
						)}
					</div>
				</div>
			)}
			<PreviousRuns attempts={history} expanded={resultsOnly && !current} />
		</section>
	);
}

export function DoctorOrderDetailPage() {
	return <OrderPage resultsOnly={false} />;
}

export function DoctorOrderResultsPage() {
	return <OrderPage resultsOnly />;
}
