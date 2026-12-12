# Frontend API handoff

The generated [OpenAPI 3.1 contract](openapi.json) is authoritative for transport schemas. Generate it from registered Fastify routes with `pnpm openapi:export`; detect drift with `pnpm openapi:check`.

## Shared contract

- Human routes use `Authorization: Bearer <access-token>`. The backend verifies Supabase issuer, audience, signature, expiry, and subject, then loads database-owned roles and source access.
- Local demo identities are created in local Supabase Auth and mapped with the local-only `pnpm provision:local-identity` command. This is not an HTTP endpoint and does not ship credentials to a frontend.
- Reader ingestion uses `Authorization: Device <one-time-issued-key>`.
- Errors are `{ "code": string, "message": string }`. Expect `400` validation/parsing, `401` authentication, `403` authorization, `404` hidden/absent resource, `409` state/idempotency conflict, `422` source/patient semantics, `503` unavailable hospital verification, and `413` reader bodies over 65,536 bytes.
- No SSE, WebSocket, webhook, or Realtime subscription exists. Poll the GET endpoints with bounded backoff and stop at terminal state.
- IDs are opaque UUID strings; dates are ISO-8601. Result signals are decimal strings or `null`.

## Endpoint and role matrix

| Method and path | Authorized role | Request | Success |
|---|---|---|---|
| `GET /health`, `GET /ready` | Public | none | `{status}`; readiness may be 503 |
| `POST /v1/orders` | Doctor + source | `Idempotency-Key`; `{sourceCode, externalPatientId, externalOrderId?, priority?}` | `201 Order`; replay `200` |
| `GET /v1/orders` | Doctor/Admin + source | `sourceCode?`, `status?`, `orderedFrom?`, `orderedBefore?`, `limit?`, `cursor?` | `200 {items, nextCursor}` |
| `GET /v1/orders/{orderId}` | Doctor/Admin + source | path ID | `200 Order` with samples |
| `GET /v1/station/orders` | Operator/Admin + source | `sourceCode?`, `status?`, `orderedFrom?`, `orderedBefore?`, `limit?`, `cursor?` | `200 {items, nextCursor}` |
| `GET /v1/station/orders/{orderId}` | Operator/Admin + source | path ID | `200 StationOrderDetail` |
| `GET /v1/station/attempts/{attemptId}` | Operator/Admin + source | path ID | `200 StationAttemptDetail` |
| `POST /v1/orders/{orderId}/patient-identity-verifications` | Operator/Admin + source | `{patientIdentifier, dateOfBirth}` | `201 {status: "VERIFIED", verifiedAt, expiresAt}` |
| `POST /v1/orders/{orderId}/samples` | Operator/Admin + source | `{sampleCode, collectedAt?}` | `201 Sample` |
| `POST /v1/orders/{orderId}/samples/{sampleId}/verify` | Operator/Admin + source | no body | `200 Sample` |
| `POST /v1/orders/{orderId}/cancel` | Doctor/Admin + source | `{reason}` | `200 Order` |
| `POST /v1/orders/{orderId}/close` | Doctor/Admin + source | `{reason}` | `200 Order` |
| `POST /v1/orders/{orderId}/attempts` | Operator/Admin + source | `{sampleId}` | `201 Attempt` |
| `POST /v1/orders/{orderId}/retries` | Doctor/Admin + source | `{sampleId, reason}` | `201 Attempt` |
| `GET /v1/orders/{orderId}/attempts` | Doctor/Admin + source | path ID | `200 Attempt[]` |
| `POST /v1/attempts/{attemptId}/start` | Operator/Admin + source | `{deviceId}` | `200 Attempt` |
| `POST /v1/attempts/{attemptId}/fail` | Operator/Admin + source | `{failureCode, reason}` | `200 Attempt` |
| `POST /v1/attempts/{attemptId}/cancel` | Operator/Admin + source | `{reason}` | `200 Attempt` |
| `POST /v1/reader/messages` | Assigned active device | `{messageId, attemptId, channels}` | new `202`; replay `200` |
| `POST /v1/attempts/{attemptId}/reprocess` | Doctor/Admin + source | `{reason}` | `201 ProcessingRun` |
| `GET /v1/orders/{orderId}/results` | Doctor/Admin + source | path ID | `200 ResultView` |
| `POST /v1/orders/{orderId}/notes` | Doctor/Admin + source | `{text}` | `201 Note` |
| `GET /v1/orders/{orderId}/audit` | Admin + source | path ID | `200 AuditEvent[]` |
| `POST /v1/processing-runs/{runId}/void` | Doctor/Admin + source | `{reason}` | `204` |
| `POST /v1/devices` | Admin | `{deviceCode, deviceType, expiresAt?}` | `201 {device, credential}` |
| `PATCH /v1/devices/{deviceId}/status` | Admin | `{status}` | `200 Device` |

`Order`, `Sample`, `Attempt`, `ResultView`, all validation limits, enum values, and operation-specific responses are expanded in OpenAPI. Generate frontend types from it, while tolerating future unknown enum values.

## Doctor Dashboard

Doctors create source-scoped orders, retrieve known orders and attempts/results, approve retries with a new verified sample, append notes, reprocess attempts, void incorrect processing runs, cancel eligible orders, and close terminal orders. Order flow is `REQUESTED → IN_PROGRESS → COMPLETED|PARTIAL|FAILED|CANCELLED`, then optionally `CLOSED`. Retry is allowed after partial/failed/timed-out/cancelled attempt history, never after a completed attempt, and returns the order to `IN_PROGRESS`.

`GET /v1/orders` is the doctor worklist. It sorts by `orderedAt DESC, id DESC`, defaults to 25 items, permits 1–100, treats `orderedFrom` as inclusive and `orderedBefore` as exclusive, and returns an opaque `nextCursor`. Continue with exactly the same filters and authenticated identity. A malformed, modified, differently filtered, or differently scoped cursor returns `400 INVALID_CURSOR`. The response is `Cache-Control: private, no-store`.

Each summary contains `id`, `integrationSourceCode`, `externalPatientId`, `externalOrderId`, `priority`, `status`, `latestOutcome`, `resultAvailability`, `version`, `orderedAt`, and `updatedAt`. `resultAvailability` is `NONE`, `CURRENT`, or `HISTORICAL_ONLY`; fetch `/results` for clinical-detail history. The summary intentionally omits samples, source UUIDs, notes, target results, and demographics.

For this synthetic prototype, a doctor sees only orders they created in an integration source assigned to that backend user. Administrators retain source-scoped access to every order in their assigned sources. Orders without a resolvable creator are inaccessible to doctors. An unauthorized doctor receives `404` for known-order and related-resource routes. Future care-team sharing requires an approved, audited relationship; source assignment alone is not sufficient.

`GET /results` returns every attempt and immutable processing run, exactly eight targets per finalized run, `currentRunId`, notes, and warnings. A retry preserves old results as history but they are not current. Reprocessing creates a new immutable run and changes approval/display selection. Voiding changes run usability and clears an affected display pointer without rewriting evidence.

## Testing-Station interface

`GET /v1/station/orders` is the operator work queue. It defaults to `REQUESTED` and `IN_PROGRESS`; an explicit `status` may select any order status. The Station queue requests `status=ALL` to include completed and other terminal tests. It sorts by `orderedAt DESC, id DESC`, defaults to 25 items, permits 1–100, treats `orderedFrom` as inclusive and `orderedBefore` as exclusive, and returns an opaque `nextCursor`. Continue with the same filters and identity. Modified, differently filtered, or differently scoped cursors return `400 INVALID_CURSOR`. Polling responses are `Cache-Control: private, no-store`.

Queue rows contain only `id`, `integrationSourceCode`, `externalOrderId`, `priority`, workflow `status`, `version`, timestamps, sample-status counts, and an optional active-attempt summary. They intentionally omit the patient reference, demographics, results, notes, audit history, interpretation, and actor IDs. `GET /v1/station/orders/{orderId}` adds operational samples and attempt history. `GET /v1/station/attempts/{attemptId}` adds its exact sample/order association. Unknown and cross-source records both return 404; Doctor is denied with 403. All three GETs are side-effect-free and suitable for bounded polling.

Given a returned order ID, the operator submits two patient-presented identifiers for hospital verification, registers a unique sample code, verifies it, creates the initial attempt, and starts it on an active device. A retry also needs current patient identity verification before attempt creation. The database enforces that each sample belongs to that order. A sample/cartridge is single-use; retry needs a new verified sample. Only one `CREATED` or `RUNNING` attempt may exist per order. Terminal attempts (`COMPLETED`, `PARTIAL`, `FAILED`, `TIMED_OUT`, `CANCELLED`) cannot restart; retry creates the next attempt number.

The order UUID and optional hospital `externalOrderId` are operational references, never identity proof. The verification endpoint checks both patient-presented identifiers through the configured hospital adapter. It returns no expected identifiers or demographics. A successful verification is valid for 15 minutes by default and is bound to the order's current patient reference and integration source. Sample registration, sample verification, initial attempt creation, and retry creation each recheck it inside their database transaction. For an eligible order, missing, expired, failed, or invalidated verification returns `409 IDENTITY_VERIFICATION_REQUIRED`; the operator must verify again. Cancellation or closure blocks further testing, and a changed patient association makes prior verification ineligible. Expiry does not alter completed measurements or historical results.

The endpoint returns generic `422 IDENTITY_VERIFICATION_FAILED` for a mismatch, `429 IDENTITY_VERIFICATION_RATE_LIMITED` after five mismatches per order in a rolling 15-minute window, and `503 INTEGRATION_UNAVAILABLE` for an adapter outage. An outage does not consume the mismatch budget. Unknown or cross-source orders return `404`. Do not display or log submitted identifiers, DOBs, or request bodies; collect both values from the patient for each verification. The station must never infer verification from queue selection or an order ID.

The platform never exposes patient demographics. During order creation it verifies the external patient reference through the hospital adapter and stores only that reference. There is no demographic lookup endpoint.

## Readings and outcomes

Unknown or duplicate target codes reject the whole request. Omitted targets become `MISSING_FROM_PAYLOAD`; `null` becomes `SENSOR_NO_DATA`; values outside 0–100 become `OUT_OF_RANGE`. These structurally valid invalid outcomes are stored. Each accepted message normalizes exactly eight readings/results; invalid readings classify `INVALID`, never `NEGATIVE`.

Channel order is: `INFLUENZA_A`, `INFLUENZA_B`, `RSV`, `SARS_COV_2`, `RHINOVIRUS_ENTEROVIRUS`, `HMPV`, `ADENOVIRUS`, `PARAINFLUENZA`. Synthetic values `<= 40.000` are negative, `>= 60.000` positive, and the gap indeterminate. These values and rules have no clinical validity.

Stable useful codes include `UNAUTHENTICATED`, `FORBIDDEN`, `ORDER_NOT_FOUND`, `ATTEMPT_NOT_FOUND`, `RUN_NOT_FOUND`, `IDEMPOTENCY_CONFLICT`, `MESSAGE_ID_CONFLICT`, `VALIDATION_ERROR`, `MALFORMED_JSON`, `UNKNOWN_TARGET`, `DUPLICATE_TARGET`, and `PAYLOAD_TOO_LARGE`. Do not branch on human-readable messages.

## Complete synthetic walkthrough

Place credentials only in ignored local configuration. Angle-bracket values below are placeholders.

```http
POST /v1/orders
Authorization: Bearer <doctor-token>
Idempotency-Key: demo-order-001
Content-Type: application/json

{"sourceCode":"MOCK_HOSPITAL_DEMO","externalPatientId":"SYNTH-0001","externalOrderId":"SYNTH-ORDER-001","priority":"ROUTINE"}
```

Save `order.id`, then the operator performs:

```http
POST /v1/orders/<order-id>/patient-identity-verifications
Authorization: Bearer <operator-token>
Content-Type: application/json

{"patientIdentifier":"SYNTH-0001","dateOfBirth":"1990-01-01"}

POST /v1/orders/<order-id>/samples
Authorization: Bearer <operator-token>
Content-Type: application/json

{"sampleCode":"SYNTH-SAMPLE-001"}

POST /v1/orders/<order-id>/samples/<sample-id>/verify
Authorization: Bearer <operator-token>

POST /v1/orders/<order-id>/attempts
Authorization: Bearer <operator-token>
Content-Type: application/json

{"sampleId":"<sample-id>"}

POST /v1/attempts/<attempt-id>/start
Authorization: Bearer <operator-token>
Content-Type: application/json

{"deviceId":"<active-simulator-device-id>"}
```

The simulator submits one authenticated JSON import:

```http
POST /v1/reader/messages
Authorization: Device <device-key>
Content-Type: application/json

{"messageId":"synthetic-run-001","attemptId":"<attempt-id>","channels":[{"targetCode":"INFLUENZA_A","value":75},{"targetCode":"INFLUENZA_B","value":20},{"targetCode":"RSV","value":20},{"targetCode":"SARS_COV_2","value":20},{"targetCode":"RHINOVIRUS_ENTEROVIRUS","value":20},{"targetCode":"HMPV","value":20},{"targetCode":"ADENOVIRUS","value":20},{"targetCode":"PARAINFLUENZA","value":20}]}
```

The backend atomically stores the message, eight readings, an approved finalized run, eight results, and terminal workflow state. The doctor retrieves it:

```http
GET /v1/orders/<order-id>/results
Authorization: Bearer <doctor-token>
```

The response contains the selected run, target validity and classification, timestamps, history, notes, summary, and result-specific warnings.

## Implemented versus future

Implemented: doctor order worklist, privacy-minimal station queue and operational lookups, known-ID mutations, device administration, JSON reader bridge, idempotency, partial/invalid normalization, deterministic processing, history, notes, audit, voiding, durable timeouts, and polling.

The authenticated Doctor and Testing Station pages and the operator patient verification step are implemented. Outside the final delivery scope are network user-provisioning APIs, live Wokwi networking, ESP32 and physical sensor integration, a credential rotation API, push updates, outbound hospital delivery, production care-team authorization, FHIR, production operations, clinical validation, and real-patient use. The local synthetic identity command is implemented but is not a production account-management capability.
