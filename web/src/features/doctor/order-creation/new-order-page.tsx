import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useApiClient } from "../../../api/api-provider";
import { isApiError } from "../../../api/client";
import type { paths } from "../../../api/generated/schema";

type Intake =
	paths["/v1/patients/intake"]["post"]["requestBody"]["content"]["application/json"];
type Patient =
	paths["/v1/patients/intake"]["post"]["responses"][200]["content"]["application/json"];
type CreateOrder =
	paths["/v1/orders"]["post"]["requestBody"]["content"]["application/json"];

const jsonHeaders = { "Content-Type": "application/json" };

function intakeError(error: unknown) {
	if (!isApiError(error))
		return "The patient record could not be loaded. Try again.";
	if (error.code === "PATIENT_IDENTITY_MISMATCH")
		return "The TC number and date of birth do not match. Check both and try again.";
	if (error.code === "SOURCE_UNAVAILABLE" || error.code === "FORBIDDEN")
		return "This branch is unavailable for your account.";
	if (error.code === "VALIDATION_ERROR")
		return "Enter an 11-digit TC number and a valid date of birth.";
	return error.message;
}

function PatientHistory({ patient }: { patient: Patient }) {
	return (
		<section className="intake-history" aria-labelledby="intake-history-title">
			<header>
				<h2 id="intake-history-title">Previous tests</h2>
				<p>
					Patient <strong>{patient.patientId}</strong>
				</p>
			</header>
			{patient.history.length ? (
				<table>
					<thead>
						<tr>
							<th scope="col">Test ID</th>
							<th scope="col">Date</th>
							<th scope="col">Status</th>
						</tr>
					</thead>
					<tbody>
						{patient.history.map((test) => (
							<tr key={test.testId}>
								<th scope="row">
									{test.id ? (
										<Link to={`/doctor/orders/${test.id}`}>{test.testId}</Link>
									) : (
										test.testId
									)}
								</th>
								<td>
									<time dateTime={test.orderedAt}>
										{new Date(test.orderedAt).toLocaleDateString(undefined, {
											day: "numeric",
											month: "short",
											year: "numeric",
										})}
									</time>
								</td>
								<td>{test.status.toLowerCase().replaceAll("_", " ")}</td>
							</tr>
						))}
					</tbody>
				</table>
			) : (
				<p className="intake-empty">
					No previous tests available to your account at this branch.
				</p>
			)}
		</section>
	);
}

export function NewOrderPage({
	onCreated,
	sources,
}: {
	onCreated?: (orderId: string) => void;
	sources: readonly { code: string; name: string }[];
}) {
	const client = useApiClient();
	const cache = useQueryClient();
	const [selectedBranch, setSelectedBranch] = useState("");
	const [tcNumber, setTcNumber] = useState("");
	const [dateOfBirth, setDateOfBirth] = useState("");
	const [priority, setPriority] = useState<CreateOrder["priority"]>("ROUTINE");
	const [validation, setValidation] = useState<string | null>(null);
	const sourceCode = selectedBranch
		? (sources.find((source) => source.code === selectedBranch)?.code ?? "")
		: (sources[0]?.code ?? "");
	const submission = useRef<{ fingerprint: string; key: string } | null>(null);
	const creating = useRef(false);
	const intake = useMutation({
		gcTime: 0,
		mutationFn: (body: Intake) =>
			client.request("post", "/v1/patients/intake", {
				headers: jsonHeaders,
				body: JSON.stringify(body),
			}),
	});
	const patient = intake.data;
	const create = useMutation({
		gcTime: 0,
		mutationFn: ({ body, key }: { body: CreateOrder; key: string }) =>
			client.request("post", "/v1/orders", {
				headers: { ...jsonHeaders, "Idempotency-Key": key },
				body: JSON.stringify(body),
			}),
		onSuccess: async (order) => {
			await cache.invalidateQueries({ queryKey: ["doctor-orders"] });
			onCreated?.(order.id);
		},
	});

	const identity = { sourceCode, tcNumber: tcNumber.trim(), dateOfBirth };

	function lookup(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		if (!sourceCode || intake.isPending || patient) return;
		if (!/^\d{11}$/.test(identity.tcNumber) || !dateOfBirth) {
			setValidation("Enter an 11-digit TC number and a date of birth.");
			return;
		}
		setValidation(null);
		intake.mutate(identity);
	}

	function changePatient() {
		intake.reset();
		create.reset();
		setTcNumber("");
		setDateOfBirth("");
		setPriority("ROUTINE");
		setValidation(null);
		submission.current = null;
	}

	async function submitOrder(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		if (!patient || !sourceCode || creating.current || create.isSuccess) return;
		const fingerprint = JSON.stringify([
			sourceCode,
			patient.patientId,
			priority,
		]);
		if (submission.current?.fingerprint !== fingerprint) {
			submission.current = { fingerprint, key: crypto.randomUUID() };
		}
		creating.current = true;
		try {
			await create.mutateAsync({
				body: { ...identity, externalPatientId: patient.patientId, priority },
				key: submission.current.key,
			});
		} catch {
			// Keep the idempotency key for retries of the same test.
		} finally {
			creating.current = false;
		}
	}

	return (
		<section className="patient-intake">
			<div className="page-title-band intake-heading">
				<h1 className="page-title">New test</h1>
				<p className="page-context">
					Look up the patient before ordering a respiratory panel.
				</p>
			</div>

			<div className="intake-layout">
				<div className="intake-main">
					<section
						className="intake-panel"
						aria-labelledby="patient-intake-title"
					>
						<header className="intake-panel-heading">
							<h2 id="patient-intake-title">Patient details</h2>
							{patient && (
								<button
									type="button"
									className="btn btn-secondary btn-sm"
									disabled={create.isPending}
									onClick={changePatient}
								>
									Change patient
								</button>
							)}
						</header>
						{patient ? (
							<dl className="intake-record">
								<div>
									<dt>Patient identifier</dt>
									<dd>{patient.patientId}</dd>
								</div>
								<div>
									<dt>Branch</dt>
									<dd>
										{sources.find((source) => source.code === sourceCode)?.name}
									</dd>
								</div>
							</dl>
						) : (
							<form onSubmit={lookup} noValidate className="intake-form">
								<div className="form-field">
									<label htmlFor="intake-branch">Hospital branch</label>
									<select
										id="intake-branch"
										value={sourceCode}
										onChange={(e) => setSelectedBranch(e.target.value)}
										disabled={intake.isPending || !sources.length}
										required
									>
										{!sourceCode && (
											<option value="">
												{sources.length
													? "Choose a branch"
													: "No assigned branches"}
											</option>
										)}
										{sources.map((source) => (
											<option key={source.code} value={source.code}>
												{source.name}
											</option>
										))}
									</select>
								</div>
								<div className="intake-field-row">
									<div className="form-field">
										<label htmlFor="intake-tc">T.C. identity number</label>
										<input
											id="intake-tc"
											inputMode="numeric"
											autoComplete="off"
											maxLength={11}
											value={tcNumber}
											onChange={(e) => setTcNumber(e.target.value)}
											required
											disabled={intake.isPending}
										/>
									</div>
									<div className="form-field">
										<label htmlFor="intake-dob">Date of birth</label>
										<input
											id="intake-dob"
											type="date"
											autoComplete="off"
											value={dateOfBirth}
											onChange={(e) => setDateOfBirth(e.target.value)}
											required
											disabled={intake.isPending}
										/>
									</div>
								</div>
								{(validation || intake.error) && (
									<p role="alert" className="form-error">
										{validation ?? intakeError(intake.error)}
									</p>
								)}
								<div className="intake-submit">
									<button
										type="submit"
										className="btn btn-primary"
										disabled={!sourceCode || intake.isPending}
									>
										{intake.isPending
											? "Checking…"
											: "Find or register patient"}
									</button>
									<span>
										First visits receive a patient identifier automatically.
									</span>
								</div>
							</form>
						)}
					</section>
					{patient && (
						<section
							className="intake-panel"
							aria-labelledby="test-details-title"
						>
							<h2 id="test-details-title">Test details</h2>
							<form onSubmit={submitOrder} className="intake-form">
								<p className="intake-test-name">Respiratory panel</p>
								<fieldset className="priority-options">
									<legend className="form-section-title">Priority</legend>
									<label className="priority-option">
										<input
											type="radio"
											name="priority"
											checked={priority === "ROUTINE"}
											onChange={() => setPriority("ROUTINE")}
										/>{" "}
										Routine
									</label>
									<label className="priority-option">
										<input
											type="radio"
											name="priority"
											checked={priority === "URGENT"}
											onChange={() => setPriority("URGENT")}
										/>{" "}
										Urgent
									</label>
								</fieldset>
								{create.error && (
									<p role="alert" className="form-error">
										{intakeError(create.error)}
									</p>
								)}
								<div className="intake-submit">
									<button
										type="submit"
										className="btn btn-primary"
										disabled={
											!sourceCode || create.isPending || create.isSuccess
										}
									>
										{create.isPending ? "Creating…" : "Create test"}
									</button>
									<span>The test ID is assigned when you save.</span>
								</div>
							</form>
						</section>
					)}
				</div>
				{patient ? (
					<PatientHistory patient={patient} />
				) : (
					<aside
						className="intake-history"
						aria-labelledby="intake-history-title"
					>
						<header>
							<h2 id="intake-history-title">Previous tests</h2>
						</header>
						<p className="intake-empty">
							Look up a patient to see their tests.
						</p>
					</aside>
				)}
			</div>
		</section>
	);
}
