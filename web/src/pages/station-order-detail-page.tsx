import { useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useApiClient } from "../api/api-provider";
import { isApiError } from "../api/client";
import type { paths } from "../api/generated/schema";
import { ErrorState } from "../components/feedback/error-state";
import { LoadingState } from "../components/feedback/loading-state";

type StationOrder =
	paths["/v1/station/orders/{orderId}"]["get"]["responses"][200]["content"]["application/json"];
type Verification =
	paths["/v1/orders/{orderId}/patient-identity-verifications"]["post"]["responses"][201]["content"]["application/json"];
type StationAttempt =
	paths["/v1/station/attempts/{attemptId}"]["get"]["responses"][200]["content"]["application/json"];
const label = (value: string) => value.replaceAll("_", " ");
const activeOrder = (value?: string) =>
	value === "REQUESTED" || value === "IN_PROGRESS";
const activeAttempt = (value?: string) =>
	value === "CREATED" || value === "RUNNING";
const configuredSimulatorDeviceId = () => {
	const value = import.meta.env.VITE_LOCAL_SIMULATOR_DEVICE_ID?.trim();
	return value &&
		/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
			value,
		)
		? value
		: null;
};

function errorMessage(error: unknown, action: string) {
	if (!isApiError(error)) return `Could not ${action}. Please try again.`;
	if (error.status === 401)
		return "Your session has expired. Please sign in again.";
	if (error.status === 403) return `You do not have access to ${action}.`;
	if (error.status === 404) return "This operational record is unavailable.";
	if (error.status === 409 && error.code === "IDENTITY_VERIFICATION_REQUIRED")
		return "Identity verification is missing or expired. Verify the patient again.";
	if (error.status === 409)
		return "The operational state changed. Refresh the order and try again.";
	return `Could not ${action}. Please review the current operational state and try again.`;
}

function verificationError(error: unknown) {
	if (!isApiError(error))
		return "Could not verify patient identity. Please try again.";
	if (error.status === 422)
		return "The presented identity details could not be verified.";
	if (error.status === 429)
		return "Too many unsuccessful verification attempts. Wait before trying again.";
	if (error.status === 503)
		return "Hospital verification is temporarily unavailable. Try again later.";
	if (error.status === 409)
		return "This order is no longer eligible for verification. Refresh the order and try again.";
	return errorMessage(error, "verify patient identity");
}

function VerificationForm({
	orderId,
	onVerified,
}: {
	orderId: string;
	onVerified: (value: Verification) => void;
}) {
	const client = useApiClient();
	const cache = useQueryClient();
	const [identifier, setIdentifier] = useState("");
	const [dob, setDob] = useState("");
	const [result, setResult] = useState<Verification | null>(null);
	const [error, setError] = useState<unknown>(null);
	const [busy, setBusy] = useState(false);
	async function submit(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		if (busy) return;
		if (!identifier || !dob) {
			setError(new Error("Enter both patient-presented identity details."));
			return;
		}
		const body = { patientIdentifier: identifier, dateOfBirth: dob };
		setIdentifier("");
		setDob("");
		setError(null);
		setResult(null);
		setBusy(true);
		try {
			const response = await client.requestPath(
				"post",
				"/v1/orders/{orderId}/patient-identity-verifications",
				{ orderId },
				{
					body: JSON.stringify(body),
					headers: { "content-type": "application/json" },
				},
			);
			setResult(response);
			onVerified(response);
			await cache.invalidateQueries({ queryKey: ["station-order", orderId] });
			await cache.invalidateQueries({ queryKey: ["station-orders"] });
		} catch (requestError) {
			setError(requestError);
		} finally {
			setBusy(false);
		}
	}
	return (
		<section
			className="station-workflow-step"
			aria-labelledby="identity-verification-title"
		>
			<div className="station-step-heading">
				<span className="station-step-number" aria-hidden="true">
					1
				</span>
				<div>
					<h2 id="identity-verification-title">Verify identity</h2>
					<p>
						Ask the patient to present both details. Order selection is not
						identity confirmation.
					</p>
				</div>
			</div>
			<form className="station-form" noValidate onSubmit={submit}>
				<div className="form-field">
					<label htmlFor="patient-identifier">
						Patient-presented identifier
					</label>
					<input
						autoComplete="off"
						id="patient-identifier"
						maxLength={64}
						name="patientIdentifier"
						spellCheck={false}
						onChange={(event) => setIdentifier(event.target.value)}
						value={identifier}
					/>
				</div>
				<div className="form-field">
					<label htmlFor="patient-dob">Patient-presented date of birth</label>
					<input
						autoComplete="off"
						id="patient-dob"
						name="dateOfBirth"
						onChange={(event) => setDob(event.target.value)}
						placeholder="YYYY-MM-DD"
						type="date"
						value={dob}
					/>
				</div>
				<button disabled={busy} type="submit">
					{busy ? "Verifying…" : "Verify identity"}
				</button>
			</form>
			{result ? (
				<p className="station-feedback station-feedback--success" role="status">
					Identity verified until {new Date(result.expiresAt).toLocaleString()}.
				</p>
			) : null}
			{error ? (
				<p className="form-error" role="alert">
					{error instanceof Error &&
					error.message === "Enter both patient-presented identity details."
						? error.message
						: verificationError(error)}
				</p>
			) : null}
		</section>
	);
}

function SampleActions({
	order,
	verified,
	operationalActive,
	clearVerification,
}: {
	order: StationOrder;
	verified: boolean;
	operationalActive: boolean;
	clearVerification: () => void;
}) {
	const client = useApiClient();
	const cache = useQueryClient();
	const [code, setCode] = useState("");
	const [busy, setBusy] = useState(false);
	const [notice, setNotice] = useState<string | null>(null);
	const [error, setError] = useState<unknown>(null);
	const refresh = async () => {
		await cache.invalidateQueries({ queryKey: ["station-order", order.id] });
		await cache.invalidateQueries({ queryKey: ["station-orders"] });
	};
	async function register(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		if (busy || !operationalActive) return;
		if (!verified) {
			clearVerification();
			return;
		}
		if (!code.trim()) {
			setError(new Error("Enter a sample code."));
			return;
		}
		setBusy(true);
		setError(null);
		setNotice(null);
		try {
			await client.requestPath(
				"post",
				"/v1/orders/{orderId}/samples",
				{ orderId: order.id },
				{
					body: JSON.stringify({ sampleCode: code.trim() }),
					headers: { "content-type": "application/json" },
				},
			);
			setCode("");
			setNotice("Sample registered.");
			await refresh();
		} catch (requestError) {
			if (
				isApiError(requestError) &&
				requestError.code === "IDENTITY_VERIFICATION_REQUIRED"
			)
				clearVerification();
			setError(requestError);
		} finally {
			setBusy(false);
		}
	}
	async function verify(sampleId: string) {
		if (busy || !verified || !operationalActive) {
			clearVerification();
			return;
		}
		setBusy(true);
		setError(null);
		setNotice(null);
		try {
			await client.requestPath(
				"post",
				"/v1/orders/{orderId}/samples/{sampleId}/verify",
				{ orderId: order.id, sampleId },
			);
			setNotice("Sample verified.");
			await refresh();
		} catch (requestError) {
			if (
				isApiError(requestError) &&
				requestError.code === "IDENTITY_VERIFICATION_REQUIRED"
			)
				clearVerification();
			setError(requestError);
		} finally {
			setBusy(false);
		}
	}
	return (
		<section
			className="station-workflow-step"
			aria-labelledby="sample-actions-title"
		>
			<div className="station-step-heading">
				<span className="station-step-number" aria-hidden="true">
					2
				</span>
				<div>
					<h2 id="sample-actions-title">Register & verify sample</h2>
					<p>
						Use a unique code for the collected sample, then verify it before
						creating an attempt.
					</p>
				</div>
			</div>
			<form className="station-form" onSubmit={register}>
				<div className="form-field">
					<label htmlFor="sample-code">Sample code</label>
					<input
						autoComplete="off"
						id="sample-code"
						maxLength={128}
						name="sampleCode"
						spellCheck={false}
						onChange={(event) => setCode(event.target.value)}
						value={code}
					/>
				</div>
				<button
					disabled={busy || !verified || !operationalActive}
					type="submit"
				>
					{busy ? "Working…" : "Register sample"}
				</button>
			</form>
			{!verified ? (
				<p className="station-gate-notice">
					Verify identity before registering or verifying a sample.
				</p>
			) : null}
			{!operationalActive ? (
				<p className="station-gate-notice">
					Sample actions are unavailable because this order is no longer active.
				</p>
			) : null}
			{order.samples.length === 0 ? (
				<p className="station-empty-ledger">
					No samples registered for this order.
				</p>
			) : (
				<div className="table-wrapper station-ledger">
					<table aria-label="Sample ledger">
						<thead>
							<tr>
								<th scope="col">Sample code</th>
								<th scope="col">Status</th>
								<th scope="col">Action</th>
							</tr>
						</thead>
						<tbody>
							{order.samples.map((sample) => (
								<tr key={sample.id}>
									<td>{sample.sampleCode}</td>
									<td>
										<span className="badge badge-neutral">
											{label(sample.status)}
										</span>
									</td>
									<td>
										{sample.status === "REGISTERED" ? (
											<button
												className="btn btn-secondary btn-sm"
												disabled={busy || !verified || !operationalActive}
												onClick={() => void verify(sample.id)}
												type="button"
											>
												Verify sample
											</button>
										) : (
											"—"
										)}
									</td>
								</tr>
							))}
						</tbody>
					</table>
				</div>
			)}
			{notice ? (
				<p className="station-feedback station-feedback--success" role="status">
					{notice}
				</p>
			) : null}
			{error ? (
				<p className="form-error" role="alert">
					{error instanceof Error && error.message === "Enter a sample code."
						? error.message
						: errorMessage(error, "update the sample")}
				</p>
			) : null}
		</section>
	);
}

function Attempts({
	order,
	verified,
	operationalActive,
	clearVerification,
}: {
	order: StationOrder;
	verified: boolean;
	operationalActive: boolean;
	clearVerification: () => void;
}) {
	const client = useApiClient();
	const cache = useQueryClient();
	const deviceId = configuredSimulatorDeviceId();
	const [busy, setBusy] = useState(false);
	const [notice, setNotice] = useState<string | null>(null);
	const [error, setError] = useState<unknown>(null);
	const current = order.attempts.find((attempt) =>
		activeAttempt(attempt.status),
	);
	const detail = useQuery({
		queryKey: ["station-attempt", current?.id],
		enabled: Boolean(current),
		queryFn: () =>
			client.requestPath("get", "/v1/station/attempts/{attemptId}", {
				attemptId: current?.id ?? "",
			}),
		refetchInterval: (query) =>
			activeAttempt((query.state.data as StationAttempt | undefined)?.status)
				? 5000
				: false,
	});
	const refresh = async () => {
		await cache.invalidateQueries({ queryKey: ["station-order", order.id] });
		await cache.invalidateQueries({ queryKey: ["station-orders"] });
		if (current)
			await cache.invalidateQueries({
				queryKey: ["station-attempt", current.id],
			});
	};
	async function create() {
		const sample = order.samples.find((item) => item.status === "VERIFIED");
		if (busy || !sample || !operationalActive) return;
		if (!verified) {
			clearVerification();
			return;
		}
		setBusy(true);
		setError(null);
		setNotice(null);
		try {
			await client.requestPath(
				"post",
				"/v1/orders/{orderId}/attempts",
				{ orderId: order.id },
				{
					body: JSON.stringify({ sampleId: sample.id }),
					headers: { "content-type": "application/json" },
				},
			);
			setNotice("Initial attempt created.");
			await refresh();
		} catch (requestError) {
			if (
				isApiError(requestError) &&
				requestError.code === "IDENTITY_VERIFICATION_REQUIRED"
			)
				clearVerification();
			setError(requestError);
		} finally {
			setBusy(false);
		}
	}
	async function finish(action: "fail" | "cancel") {
		if (!current || busy) return;
		setBusy(true);
		setError(null);
		setNotice(null);
		try {
			const body =
				action === "fail"
					? { failureCode: "OPERATOR_STOP", reason: "Stopped by operator" }
					: { reason: "Cancelled by operator" };
			await client.requestPath(
				"post",
				action === "fail"
					? "/v1/attempts/{attemptId}/fail"
					: "/v1/attempts/{attemptId}/cancel",
				{ attemptId: current.id },
				{
					body: JSON.stringify(body),
					headers: { "content-type": "application/json" },
				},
			);
			setNotice(`Attempt ${action === "fail" ? "failed" : "cancelled"}.`);
			await refresh();
		} catch (requestError) {
			setError(requestError);
		} finally {
			setBusy(false);
		}
	}
	async function start() {
		if (!current || !deviceId || busy) return;
		setBusy(true);
		setError(null);
		setNotice(null);
		try {
			await client.requestPath(
				"post",
				"/v1/attempts/{attemptId}/start",
				{ attemptId: current.id },
				{
					body: JSON.stringify({ deviceId }),
					headers: { "content-type": "application/json" },
				},
			);
			setNotice("Attempt started.");
			await refresh();
		} catch (requestError) {
			setError(requestError);
		} finally {
			setBusy(false);
		}
	}
	const sample = order.samples.find((item) => item.status === "VERIFIED");
	return (
		<section
			className="station-workflow-step"
			aria-labelledby="attempt-actions-title"
		>
			<div className="station-step-heading">
				<span className="station-step-number" aria-hidden="true">
					3
				</span>
				<div>
					<h2 id="attempt-actions-title">Create & run attempt</h2>
					<p>
						Reader operations are simulated locally and do not provide clinical
						interpretation.
					</p>
				</div>
			</div>
			<p className="research-notice">
				<strong>Simulation only.</strong> Local reader activity is for research
				workflow training.
			</p>
			{!current && sample ? (
				<button
					disabled={busy || !verified || !operationalActive}
					onClick={() => void create()}
					type="button"
				>
					{busy ? "Working…" : "Create initial attempt"}
				</button>
			) : null}
			{!current && !sample ? (
				<p className="station-gate-notice">
					A verified, unused sample is required to create an attempt.
				</p>
			) : null}
			{current ? (
				<>
					<p className="station-attempt-state">
						Attempt {current.attemptNumber}: {label(current.status)}.
					</p>
					{current.status === "CREATED" && deviceId ? (
						<button
							className="btn btn-primary"
							disabled={busy}
							onClick={() => void start()}
							type="button"
						>
							Start attempt
						</button>
					) : null}
					{current.status === "CREATED" && !deviceId ? (
						<p className="station-gate-notice">
							Device start is unavailable: set a valid local simulator device
							ID.
						</p>
					) : null}
					<button
						className="btn btn-danger"
						disabled={busy}
						onClick={() => void finish("fail")}
						type="button"
					>
						Fail attempt
					</button>
					<button
						className="btn btn-danger"
						disabled={busy}
						onClick={() => void finish("cancel")}
						type="button"
					>
						Cancel attempt
					</button>
				</>
			) : null}
			{detail.data ? (
				<p className="station-attempt-detail">
					Operational detail: sample {detail.data.sample.sampleCode} ·{" "}
					{label(detail.data.status)}.
				</p>
			) : null}
			<h3>Attempt history</h3>
			{order.attempts.length === 0 ? (
				<p className="station-empty-ledger">No attempts have been created.</p>
			) : (
				<div className="table-wrapper station-ledger">
					<table aria-label="Attempt history">
						<thead>
							<tr>
								<th scope="col">Attempt</th>
								<th scope="col">Status</th>
								<th scope="col">Detail</th>
							</tr>
						</thead>
						<tbody>
							{order.attempts.map((attempt) => (
								<tr key={attempt.id}>
									<td>Attempt {attempt.attemptNumber}</td>
									<td>
										<span className="badge badge-neutral">
											{label(attempt.status)}
										</span>
									</td>
									<td>{attempt.failureReason ?? "—"}</td>
								</tr>
							))}
						</tbody>
					</table>
				</div>
			)}
			{notice ? (
				<p className="station-feedback station-feedback--success" role="status">
					{notice}
				</p>
			) : null}
			{error ? (
				<p className="form-error" role="alert">
					{errorMessage(error, "update the attempt")}
				</p>
			) : null}
		</section>
	);
}

export function StationOrderDetailPage() {
	const { orderId } = useParams();
	const client = useApiClient();
	const resolvedId = orderId ?? "";
	const [verification, setVerification] = useState<Verification | null>(null);
	const [verificationExpired, setVerificationExpired] = useState(false);
	useEffect(() => {
		if (!verification) return;
		const delay = new Date(verification.expiresAt).getTime() - Date.now();
		if (delay <= 0) {
			setVerificationExpired(true);
			return;
		}
		const timer = window.setTimeout(() => setVerificationExpired(true), delay);
		return () => window.clearTimeout(timer);
	}, [verification]);
	const query = useQuery({
		queryKey: ["station-order", resolvedId],
		enabled: Boolean(orderId),
		queryFn: () =>
			client.requestPath("get", "/v1/station/orders/{orderId}", {
				orderId: resolvedId,
			}),
		refetchInterval: (state) =>
			activeOrder((state.state.data as StationOrder | undefined)?.status)
				? 5000
				: false,
	});
	if (!orderId) return <ErrorState title="Operational order unavailable" />;
	if (query.isPending)
		return <LoadingState label="Loading operational order…" />;
	if (query.error)
		return (
			<main className="station-detail">
				<ErrorState
					title={
						isApiError(query.error) && query.error.status === 403
							? "Access denied"
							: "Could not load operational order"
					}
					detail={isApiError(query.error) ? query.error.message : undefined}
				/>
				{!(isApiError(query.error) && query.error.status === 403) ? (
					<button type="button" onClick={() => void query.refetch()}>
						Try again
					</button>
				) : null}
			</main>
		);
	const order = query.data;
	if (!order) return <ErrorState title="Operational order unavailable" />;
	const verified = Boolean(
		verification && new Date(verification.expiresAt).getTime() > Date.now(),
	);
	return (
		<main className="station-detail">
			<Link className="station-back-link" to="/station/orders">
				Back to operational queue
			</Link>
			<div className="station-detail-header">
				<div>
					<h1>Operational order {order.externalOrderId ?? order.id}</h1>
					<p className="page-context">
						Source: {order.integrationSourceCode} · Priority:{" "}
						{label(order.priority)}
					</p>
				</div>
				<span
					className={
						order.status === "IN_PROGRESS"
							? "badge badge-accent"
							: "badge badge-neutral"
					}
				>
					{label(order.status)}
				</span>
			</div>
			{verificationExpired ? (
				<p className="station-expiry-notice" role="status">
					Identity verification expired at{" "}
					{new Date(verification?.expiresAt ?? "").toLocaleString()}. Verify
					again before continuing.
				</p>
			) : null}
			<ol className="station-workflow-overview" aria-label="Testing workflow">
				<li>Verify identity</li>
				<li>Prepare sample</li>
				<li>Run reader attempt</li>
			</ol>
			<VerificationForm
				orderId={order.id}
				onVerified={(value) => {
					setVerificationExpired(false);
					setVerification(value);
				}}
			/>
			<SampleActions
				clearVerification={() => {
					setVerificationExpired(false);
					setVerification(null);
				}}
				order={order}
				operationalActive={activeOrder(order.status)}
				verified={verified && !verificationExpired}
			/>
			<Attempts
				clearVerification={() => {
					setVerificationExpired(false);
					setVerification(null);
				}}
				order={order}
				operationalActive={activeOrder(order.status)}
				verified={verified && !verificationExpired}
			/>
		</main>
	);
}
