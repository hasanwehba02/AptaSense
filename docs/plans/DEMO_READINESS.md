# AptaSense final readiness checklist

The final academic demo uses the existing authenticated synthetic JSON reader API. Live Wokwi networking, ESP32, and physical sensor integration are outside the delivery scope.

| Step | Evidence to collect |
| --- | --- |
| Establish the delivery baseline | Record the exact commit, Git status, runtime versions, and both dependency lockfiles. Review the quality scan outputs before enforcing new thresholds. |
| Run automated checks | Save backend and frontend check logs. Run the integration suites against disposable PostgreSQL instances and record which suites ran, failed, or were skipped. |
| Rehearse the browser workflow | Sign in as a Doctor, register or find a synthetic patient, and create an order. Sign in as a Test Operator, verify the patient, register and verify a sample, and start an attempt. Submit synthetic JSON and review the eight-target result as the Doctor. |
| Verify access and linkage | Confirm that the displayed result links to the expected order, sample, and attempt. Exercise replay, blocked cross-account access, and delayed responses during account changes. |
| Capture screenshots | Capture the Doctor dashboard, returning patient history, Testing Station verification, and result view. Record the tested viewport widths and omit credentials from captures. |

Follow the [demo workflow](../demo.md) and [reader API contract](../reader-ingestion.md). Record the results from the delivery candidate and identify any cases that remain unverified.
