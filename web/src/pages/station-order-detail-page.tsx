import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useApiClient } from "../api/api-provider";
import { isApiError } from "../api/client";
import type { paths } from "../api/generated/schema";
import { ErrorState } from "../components/feedback/error-state";
import { LoadingState } from "../components/feedback/loading-state";
import { ClinicalNotes } from "../features/doctor/actions/clinical-notes";

type StationOrder =
	paths["/v1/station/orders/{orderId}"]["get"]["responses"][200]["content"]["application/json"];
type Verification =
	paths["/v1/orders/{orderId}/patient-identity-verifications"]["post"]["responses"][201]["content"]["application/json"];
type StationAttempt =
	paths["/v1/station/attempts/{attemptId}"]["get"]["responses"][200]["content"]["application/json"];
const label = (value: string) =>
	value.charAt(0) + value.slice(1).toLowerCase().replaceAll("_", " ");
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
	registeredPatient,
	onVerificationStarted,
	onVerified,
}: {
	orderId: string;
	registeredPatient: boolean;
	onVerificationStarted: () => void;
	onVerified: (value: Verification) => void;
}) {
	const client = useApiClient();
	const cache = useQueryClient();
	const [identifier, setIdentifier] = useState("");
	const [tcNumber, setTcNumber] = useState("");
	const [dob, setDob] = useState("");
	const [result, setResult] = useState<Verification | null>(null);
	const [error, setError] = useState<unknown>(null);
	const [busy, setBusy] = useState(false);
	async function submit(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		if (busy) return;
		if (!identifier.trim() || !dob) {
			setError(new Error("Enter both patient-presented identity details."));
			return;
		}
		if (registeredPatient && !/^\d{11}$/.test(tcNumber)) {
			setError(new Error("Enter the 11-digit T.C. identity number."));
			return;
		}
		const body = {
			patientIdentifier: identifier.trim(),
			dateOfBirth: dob,
			...(registeredPatient ? { tcNumber } : {}),
		};
		onVerificationStarted();
		setIdentifier("");
		setTcNumber("");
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
						{registeredPatient
							? "Enter the TC number and date of birth, then confirm the patient identifier."
							: "Enter the ID and date of birth presented for this sample."}
					</p>
				</div>
			</div>
			<form className="station-form" noValidate onSubmit={submit}>
				{registeredPatient && (
					<div className="form-field">
						<label htmlFor="station-tc">T.C. identity number</label>
						<input
							id="station-tc"
							inputMode="numeric"
							autoComplete="off"
							maxLength={11}
							required
							value={tcNumber}
							onChange={(event) => {
								setTcNumber(event.target.value);
								setError(null);
							}}
						/>
					</div>
				)}
				<div className="form-field">
					<label htmlFor="patient-dob">Patient-presented date of birth</label>
					<input
						autoComplete="off"
						id="patient-dob"
						name="dateOfBirth"
						required
						onChange={(event) => {
							setDob(event.target.value);
							setError(null);
						}}
						type="date"
						value={dob}
					/>
				</div>
				<div className="form-field">
					<label htmlFor="patient-identifier">
						{registeredPatient
							? "AptaSense patient identifier"
							: "Patient-presented identifier"}
					</label>
					<input
						autoComplete="off"
						id="patient-identifier"
						maxLength={64}
						name="patientIdentifier"
						required
						spellCheck={false}
						onChange={(event) => {
							setIdentifier(event.target.value);
							setError(null);
						}}
						value={identifier}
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
					(error.message === "Enter both patient-presented identity details." ||
						error.message === "Enter the 11-digit T.C. identity number.")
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
					<h2 id="sample-actions-title">
						{operationalActive ? "Register & verify sample" : "Samples"}
					</h2>
					{operationalActive && (
						<p>
							Use a unique code for the collected sample, then verify it before
							creating an attempt.
						</p>
					)}
				</div>
			</div>
			{operationalActive && (
				<form className="station-form" onSubmit={register}>
					<div className="form-field">
						<label htmlFor="sample-code">Sample code</label>
						<input
							autoComplete="off"
							id="sample-code"
							disabled={busy || !verified || !operationalActive}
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
			)}
			{!verified && operationalActive ? (
				<p className="station-gate-notice">
					Available after identity verification.
				</p>
			) : null}
			{order.samples.length === 0 && (verified || !operationalActive) ? (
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
										{operationalActive && sample.status === "REGISTERED" ? (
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
					<h2 id="attempt-actions-title">
						{operationalActive ? "Run the reader" : "Attempt history"}
					</h2>
					{operationalActive && (
						<p>Start the reader after the sample has been verified.</p>
					)}
				</div>
			</div>
			{operationalActive && !current && sample ? (
				<button
					disabled={busy || !verified || !operationalActive}
					onClick={() => void create()}
					type="button"
				>
					{busy ? "Working…" : "Create initial attempt"}
				</button>
			) : null}
			{operationalActive && !current && !sample ? (
				<p className="station-gate-notice">
					Available once a sample is verified.
				</p>
			) : null}
			{operationalActive && current ? (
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
			{operationalActive && <h3>Attempt history</h3>}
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

function StationNotes({ orderId }: { orderId: string }) {
	const client = useApiClient();
	const queryClient = useQueryClient();
	const key = ["station-order-notes", orderId];
	const notes = useQuery({
		queryKey: key,
		refetchInterval: 15_000,
		queryFn: () =>
			client.requestPath("get", "/v1/station/orders/{orderId}/notes", {
				orderId,
			}),
	});
	const save = useMutation({
		mutationFn: (text: string) =>
			client.requestPath(
				"post",
				"/v1/station/orders/{orderId}/notes",
				{ orderId },
				{
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({ text }),
				},
			),
		onSuccess: async () => {
			await Promise.all([
				queryClient.invalidateQueries({ queryKey: key }),
				queryClient.invalidateQueries({
					queryKey: ["doctor-order-results", orderId],
				}),
			]);
		},
	});
	return (
		<ClinicalNotes
			station
			notes={Array.isArray(notes.data) ? notes.data : []}
			onAdd={async (text) => {
				await save.mutateAsync(text);
			}}
			disabled={save.isPending}
			loading={notes.isPending}
			error={
				save.error
					? "Could not save the note. Try again."
					: notes.error
						? "Could not load station notes."
						: undefined
			}
		/>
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
	const operationalActive = activeOrder(order.status);
	const activeStep = !verified
		? 1
		: order.samples.some((sample) => sample.status === "VERIFIED") ||
				order.activeAttempt
			? 3
			: 2;
	return (
		<section className="station-detail">
			<Link className="station-back-link" to="/station/orders">
				Back to station queue
			</Link>
			<div className="station-detail-header">
				<div>
					<h1>Testing order</h1>
					<p className="order-reference">
						Test ID <code>{order.testId ?? order.id}</code>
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
			{operationalActive && verificationExpired ? (
				<p className="station-expiry-notice" role="status">
					Identity verification expired at{" "}
					{new Date(verification?.expiresAt ?? "").toLocaleString()}. Verify
					again before continuing.
				</p>
			) : null}
			{operationalActive && (
				<ol className="station-workflow-overview" aria-label="Testing workflow">
					<li aria-current={activeStep === 1 ? "step" : undefined}>
						Verify identity
					</li>
					<li aria-current={activeStep === 2 ? "step" : undefined}>
						Prepare sample
					</li>
					<li aria-current={activeStep === 3 ? "step" : undefined}>
						Run the reader
					</li>
				</ol>
			)}
			<div className="station-detail-layout">
				<div className="station-steps">
					{operationalActive && (
						<VerificationForm
							orderId={order.id}
							registeredPatient={order.registeredPatient ?? false}
							onVerificationStarted={() => {
								setVerificationExpired(false);
								setVerification(null);
							}}
							onVerified={(value) => {
								setVerificationExpired(false);
								setVerification(value);
							}}
						/>
					)}
					<SampleActions
						clearVerification={() => {
							setVerificationExpired(false);
							setVerification(null);
						}}
						order={order}
						operationalActive={operationalActive}
						verified={verified && !verificationExpired}
					/>
					<Attempts
						clearVerification={() => {
							setVerificationExpired(false);
							setVerification(null);
						}}
						order={order}
						operationalActive={operationalActive}
						verified={verified && !verificationExpired}
					/>
				</div>
				<aside>
					<StationNotes key={order.id} orderId={order.id} />
				</aside>
			</div>
		</section>
	);
}
