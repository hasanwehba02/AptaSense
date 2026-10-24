import { useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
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
		<section aria-labelledby="identity-verification-title">
			<h2 id="identity-verification-title">Verify patient identity</h2>
			<p>
				Ask the patient to present both details. Order selection is not identity
				confirmation.
			</p>
			<form noValidate onSubmit={submit}>
				<label htmlFor="patient-identifier">Patient-presented identifier</label>
				<input
					autoComplete="off"
					id="patient-identifier"
					maxLength={64}
					onChange={(event) => setIdentifier(event.target.value)}
					value={identifier}
				/>
				<label htmlFor="patient-dob">Patient-presented date of birth</label>
				<input
					autoComplete="off"
					id="patient-dob"
					onChange={(event) => setDob(event.target.value)}
					placeholder="YYYY-MM-DD"
					value={dob}
				/>
				<button disabled={busy} type="submit">
					{busy ? "Verifying…" : "Verify identity"}
				</button>
			</form>
			{result ? (
				<p role="status">
					Identity verified until {new Date(result.expiresAt).toLocaleString()}.
				</p>
			) : null}
			{error ? (
				<p role="alert">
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
	clearVerification,
}: {
	order: StationOrder;
	verified: boolean;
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
		if (busy) return;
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
		if (busy || !verified) {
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
		<section aria-labelledby="sample-actions-title">
			<h2 id="sample-actions-title">Sample actions</h2>
			<form onSubmit={register}>
				<label htmlFor="sample-code">Sample code</label>
				<input
					id="sample-code"
					maxLength={128}
					onChange={(event) => setCode(event.target.value)}
					value={code}
				/>
				<button disabled={busy || !verified} type="submit">
					{busy ? "Working…" : "Register sample"}
				</button>
			</form>
			{!verified ? (
				<p>Verify patient identity before registering or verifying a sample.</p>
			) : null}
			<ul aria-label="Samples">
				{order.samples.map((sample) => (
					<li key={sample.id}>
						{sample.sampleCode}: {label(sample.status)}{" "}
						{sample.status === "REGISTERED" ? (
							<button
								disabled={busy || !verified}
								onClick={() => void verify(sample.id)}
								type="button"
							>
								Verify sample
							</button>
						) : null}
					</li>
				))}
			</ul>
			{notice ? <p role="status">{notice}</p> : null}
			{error ? (
				<p role="alert">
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
	clearVerification,
}: {
	order: StationOrder;
	verified: boolean;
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
		if (busy || !sample) return;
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
		<section aria-labelledby="attempt-actions-title">
			<h2 id="attempt-actions-title">Attempt operations</h2>
			{!current && sample ? (
				<button
					disabled={busy || !verified}
					onClick={() => void create()}
					type="button"
				>
					{busy ? "Working…" : "Create initial attempt"}
				</button>
			) : null}
			{!current && !sample ? (
				<p>A verified unused sample is required to create an attempt.</p>
			) : null}
			{current ? (
				<>
					<p>
						Attempt {current.attemptNumber}: {label(current.status)}.
					</p>
					{current.status === "CREATED" && deviceId ? (
						<button disabled={busy} onClick={() => void start()} type="button">
							Start attempt
						</button>
					) : null}
					{current.status === "CREATED" && !deviceId ? (
						<p>
							Device start is unavailable: set a valid local simulator device
							ID.
						</p>
					) : null}
					<button
						disabled={busy}
						onClick={() => void finish("fail")}
						type="button"
					>
						Fail attempt
					</button>
					<button
						disabled={busy}
						onClick={() => void finish("cancel")}
						type="button"
					>
						Cancel attempt
					</button>
				</>
			) : null}
			{detail.data ? (
				<p>
					Operational detail: sample {detail.data.sample.sampleCode} ·{" "}
					{label(detail.data.status)}.
				</p>
			) : null}
			<h3>Attempt history</h3>
			<ul>
				{order.attempts.map((attempt) => (
					<li key={attempt.id}>
						Attempt {attempt.attemptNumber}: {label(attempt.status)}
						{attempt.failureReason ? ` — ${attempt.failureReason}` : ""}
					</li>
				))}
			</ul>
			{notice ? <p role="status">{notice}</p> : null}
			{error ? (
				<p role="alert">{errorMessage(error, "update the attempt")}</p>
			) : null}
		</section>
	);
}

export function StationOrderDetailPage() {
	const { orderId } = useParams();
	const client = useApiClient();
	const resolvedId = orderId ?? "";
	const [verification, setVerification] = useState<Verification | null>(null);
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
			<ErrorState
				title={
					isApiError(query.error) && query.error.status === 403
						? "Access denied"
						: "Could not load operational order"
				}
				detail={isApiError(query.error) ? query.error.message : undefined}
			/>
		);
	const order = query.data;
	if (!order) return <ErrorState title="Operational order unavailable" />;
	const verified = Boolean(
		verification && new Date(verification.expiresAt).getTime() > Date.now(),
	);
	return (
		<main>
			<Link to="/station/orders">Back to operational queue</Link>
			<h1>Operational order {order.externalOrderId ?? order.id}</h1>
			<p>
				Source: {order.integrationSourceCode} · Status: {label(order.status)} ·
				Priority: {label(order.priority)}
			</p>
			<ol aria-label="Testing workflow">
				<li>Verify patient identity using patient-presented details.</li>
				<li>Register and verify a sample.</li>
				<li>Create and monitor an attempt.</li>
			</ol>
			<VerificationForm orderId={order.id} onVerified={setVerification} />
			<SampleActions
				clearVerification={() => setVerification(null)}
				order={order}
				verified={verified}
			/>
			<Attempts
				clearVerification={() => setVerification(null)}
				order={order}
				verified={verified}
			/>
		</main>
	);
}
