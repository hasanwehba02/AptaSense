import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useRef, useState } from "react";
import { useApiClient } from "../../../api/api-provider";
import { isApiError } from "../../../api/client";
import type { paths } from "../../../api/generated/schema";

type CreateOrder =
	paths["/v1/orders"]["post"]["requestBody"]["content"]["application/json"];
type FormValues = {
	sourceCode: string;
	externalPatientId: string;
	externalOrderId: string;
	priority: "ROUTINE" | "URGENT";
};

const initialValues: FormValues = {
	sourceCode: "",
	externalPatientId: "",
	externalOrderId: "",
	priority: "ROUTINE",
};

export function NewOrderPage({
	onCreated,
}: {
	onCreated?: (orderId: string) => void;
}) {
	const client = useApiClient();
	const queryClient = useQueryClient();
	const [values, setValues] = useState<FormValues>(initialValues);
	const [validationError, setValidationError] = useState<string | null>(null);
	const submission = useRef<{ fingerprint: string; key: string } | null>(null);
	const submitting = useRef(false);
	const mutation = useMutation({
		mutationFn: ({ body, key }: { body: CreateOrder; key: string }) =>
			client.request("post", "/v1/orders", {
				headers: { "Content-Type": "application/json", "Idempotency-Key": key },
				body: JSON.stringify(body),
			}),
		onSuccess: async (order) => {
			await queryClient.invalidateQueries({ queryKey: ["doctor-orders"] });
			onCreated?.(order.id);
		},
	});

	function update<Field extends keyof FormValues>(
		field: Field,
		value: FormValues[Field],
	) {
		setValues((current) => ({ ...current, [field]: value }));
		setValidationError(null);
		mutation.reset();
	}

	async function submit(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		if (submitting.current || mutation.isPending || mutation.isSuccess) return;

		const body: CreateOrder = {
			sourceCode: values.sourceCode.trim(),
			externalPatientId: values.externalPatientId.trim(),
			priority: values.priority,
			...(values.externalOrderId.trim()
				? { externalOrderId: values.externalOrderId.trim() }
				: {}),
		};
		if (!body.sourceCode || !body.externalPatientId) {
			setValidationError("Source code and patient identifier are required.");
			return;
		}

		const fingerprint = JSON.stringify(body);
		if (submission.current?.fingerprint !== fingerprint) {
			submission.current = { fingerprint, key: crypto.randomUUID() };
		}
		submitting.current = true;
		try {
			await mutation.mutateAsync({ body, key: submission.current.key });
		} catch {
			// The mutation error is shown below; the key remains stable for a safe retry.
		} finally {
			submitting.current = false;
		}
	}

	return (
		<section>
			<div className="page-title-band">
				<h1 className="page-title">New respiratory panel order</h1>
				<p className="page-context">
					Submit a new eight-channel respiratory virus panel request
				</p>
			</div>

			<div className="new-order-layout">
				<div className="new-order-form-wrap">
					<form
						id="new-order-form"
						onSubmit={submit}
						noValidate
						className="new-order-form"
					>
						<div className="form-section">
							<p className="form-section-title">Source &amp; identifiers</p>
							<div className="form-field">
								<label htmlFor="source-code">Integration source code</label>
								<input
									id="source-code"
									name="sourceCode"
									autoComplete="off"
									required
									aria-required="true"
									aria-describedby="source-code-hint"
									aria-invalid={
										validationError !== null && !values.sourceCode.trim()
											? "true"
											: undefined
									}
									value={values.sourceCode}
									onChange={(event) => update("sourceCode", event.target.value)}
								/>
								<span id="source-code-hint" className="form-hint">
									The integration source identifier (e.g. CLINIC_NORTH)
								</span>
							</div>
							<div className="form-field">
								<label htmlFor="patient-id">Patient identifier</label>
								<input
									id="patient-id"
									name="externalPatientId"
									autoComplete="off"
									required
									aria-required="true"
									aria-invalid={
										validationError !== null && !values.externalPatientId.trim()
											? "true"
											: undefined
									}
									value={values.externalPatientId}
									onChange={(event) =>
										update("externalPatientId", event.target.value)
									}
								/>
							</div>
							<div className="form-field">
								<label htmlFor="external-order-id">
									External order ID{" "}
									<span className="text-meta">(optional)</span>
								</label>
								<input
									id="external-order-id"
									name="externalOrderId"
									autoComplete="off"
									value={values.externalOrderId}
									onChange={(event) =>
										update("externalOrderId", event.target.value)
									}
								/>
								<span className="form-hint">
									Your internal reference for this order, if any
								</span>
							</div>
						</div>

						<div className="form-section">
							<fieldset className="priority-options">
								<legend className="form-section-title">Priority</legend>
								<label className="priority-option">
									<input
										type="radio"
										name="priority"
										value="ROUTINE"
										checked={values.priority === "ROUTINE"}
										onChange={() => update("priority", "ROUTINE")}
									/>
									<span className="priority-option-label">Routine</span>
									<span className="priority-option-desc">
										Standard processing queue
									</span>
								</label>
								<label className="priority-option">
									<input
										type="radio"
										name="priority"
										value="URGENT"
										checked={values.priority === "URGENT"}
										onChange={() => update("priority", "URGENT")}
									/>
									<span className="priority-option-label">Urgent</span>
									<span className="priority-option-desc">
										Expedited processing — for research workflows only
									</span>
								</label>
							</fieldset>
						</div>

						{validationError ? (
							<p
								role="alert"
								aria-live="assertive"
								className="form-error"
								id="form-validation-error"
							>
								{validationError}
							</p>
						) : null}
						{mutation.isError ? (
							<p role="alert" aria-live="assertive" className="form-error">
								{isApiError(mutation.error)
									? `${mutation.error.code}: ${mutation.error.message}`
									: "Could not create the order. Please try again."}
							</p>
						) : null}

						<div className="form-actions">
							<button
								type="submit"
								className="btn btn-primary"
								disabled={mutation.isPending || mutation.isSuccess}
								aria-disabled={mutation.isPending || mutation.isSuccess}
							>
								{mutation.isPending ? "Creating…" : "Create order"}
							</button>
						</div>
					</form>
				</div>

				<aside className="research-notice" aria-label="Research data notice">
					<span className="research-notice-title">Synthetic research data</span>
					Results generated by this platform are not clinically validated and
					must not be used for diagnostic decisions or patient care. All data is
					simulated.
				</aside>
			</div>
		</section>
	);
}
