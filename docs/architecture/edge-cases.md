# Edge-case and verification matrix

Response codes describe implemented API behavior. Error bodies use stable machine-readable codes plus safe human messages. Automated cases check both the HTTP response and committed database state.

## Orders and authorization

| Scenario | Expected response | Database state afterward | Audit | Automated test |
|---|---|---|---|---|
| Duplicate HTTP order, same key and body | `200`/`201` replay of original order | One order and one submission key | First creation only; optional replay metric | Two concurrent identical requests return same order ID |
| Same idempotency key, different body | `409 IDEMPOTENCY_CONFLICT` | Original order unchanged | Yes | Change patient or priority under same key |
| Legitimate repeat test for same patient | `201` with a new key | Second order; same patient reference allowed | Yes | Two keys create two orders |
| Invalid patient reference | `422 PATIENT_NOT_FOUND` or `503` if source unavailable | No order | Yes, without demographics | Adapter returns not found |
| Patient/source mismatch | `422 SOURCE_MISMATCH` | No order | Yes | Composite FK/use-case rejection |
| Doctor lacks role or source access | `403` | No order/read disclosure | Security audit | Role and source matrix tests |
| Hospital unavailable | `503 INTEGRATION_UNAVAILABLE`, retryable | No partial order unless an explicit pending-verification design is approved | Yes | Adapter timeout/circuit failure |
| Cancel before testing | `200` | Order `CANCELLED`; no attempt | Yes | Requested-to-cancelled transition |
| Cancel during testing | `200` if cancellation wins | Order and attempt `CANCELLED`; later message rejected | Yes | Transaction plus late message |
| Concurrent cancellation and completion | One succeeds; loser gets `409` current state | Exactly one valid terminal outcome | Yes for winner and conflict | Barrier-controlled two-transaction integration test |
| Close partial/failed order | `200` with explicit acknowledgement | `CLOSED`; `latest_outcome` preserved | Yes | Assert display history remains visible |

## Samples and attempts

| Scenario | Expected response | Database state afterward | Audit | Automated test |
|---|---|---|---|---|
| Sample belongs to another order | `404 SAMPLE_NOT_FOUND` | No attempt or reassociation | No patient/source enumeration | Composite FK/use-case test |
| Duplicate sample code in chosen scope | `409 SAMPLE_CODE_EXISTS` | Original sample unchanged | Yes | Unique-index race test |
| Sample not registered | `404` | No attempt | Yes | Unknown UUID/code |
| Sample identity not verified | `422 SAMPLE_UNVERIFIED` | Attempt not started | Yes | Status precondition test |
| Retry needs replacement sample/cartridge | `409 SAMPLE_ALREADY_ASSIGNED` for reuse | Old sample/attempt preserved | Yes | Retry/sample policy test |
| Two operators start same order | One `201`, one `409 ACTIVE_ATTEMPT_EXISTS` | One active attempt | Yes | Concurrent insert against partial unique index |
| Two active attempts inserted accidentally | Constraint error mapped to `409` | One transaction rolls back | Yes at application boundary | Direct integration test of partial index |
| Failure followed by retry | `201` for authorized retry | Failed attempt immutable; new attempt number | Yes | Lifecycle integration test |
| Attempt deadline passes | Query or worker reports `TIMED_OUT` | Attempt terminal; order latest outcome failed unless retry begins | Yes, system actor | Restart-safe timeout worker test |
| Backend restarts while active | No user-visible corruption | Persisted deadline remains; worker resumes | Only if transition occurs | Stop/start worker integration test |
| Device disconnect | Attempt stays running until explicit fail or deadline | No invented readings | Operational audit when declared/expired | Simulated disconnect and timeout |
| Repeated failures | Doctor/admin reason and replacement sample required; no prototype maximum | Every attempt preserved | Yes | Retry numbering/policy test |

## Reader messages and channel validation

| Scenario | Expected response | Database state afterward | Audit | Automated test |
|---|---|---|---|---|
| Eight valid measurements | `202`/`200 ACCEPTED` | Message, 8 readings, 8 results; attempt/order complete | Yes | Golden payload integration test |
| One invalid / seven valid | Accepted as partial | 8 readings; invalid channel not negative; attempt/order partial | Yes | Out-of-range single channel |
| Zero valid channels | Accepted message, failed attempt | 8 invalid/missing rows; no negative classifications | Yes | All-null/all-invalid payload |
| Missing channel | Accepted as partial/failed by count | Missing target row with null value and `MISSING_FROM_PAYLOAD` | Yes | Omit one target |
| Explicit null | Accepted but channel invalid | Null value and `SENSOR_NO_DATA` | Yes | Null differs from omitted |
| Value over 100 or below 0 | Accepted message with invalid channel, or `422` if whole-payload rejection policy chosen | Never stored as valid | Yes | Boundary values `-0.001`, `100.001` |
| Non-numeric value | `400` schema error; no normalization | Optional rejected message metadata only | Yes | String/object/NaN forms |
| Unknown target | `400 UNKNOWN_TARGET` | No accepted results | Yes | Ninth code |
| Duplicate target | `400 DUPLICATE_TARGET` | No accepted results | Yes | Same target twice |
| Malformed JSON | `400 MALFORMED_JSON` | No domain rows | Aggregate/safe audit, no raw secret | Parser test |
| Oversized payload | `413` before JSON parse | No raw payload/domain rows | Safe audit/metric | Byte-limit test |
| Identical repeated message | Original response replayed | No duplicate readings/results | Optional replay audit/metric | Same device, message ID, canonical hash |
| Same message ID, changed content | `409 MESSAGE_ID_CONFLICT` | Original message/results unchanged | Yes | Hash mismatch test |
| Wrong attempt ID | `404` or `403` without enumeration | No result change | Security audit | Random/other-source attempt |
| Invalid/rotated device key | `401` | No result change | Security audit with key prefix only | Expired and revoked credentials |
| Device not assigned | `403 DEVICE_NOT_ASSIGNED` | Rejected message metadata; no readings | Yes | Valid device on another attempt |
| Late previous-attempt result | `409 ATTEMPT_TERMINAL_OR_SUPERSEDED` | Old/new attempts and display run unchanged | Yes | Submit after retry starts |
| Submission after cancellation | `409 ORDER_CANCELLED` | No normal publication | Yes | Cancel then submit |

## Results, integrity, and reliability

| Scenario | Expected response | Database state afterward | Audit | Automated test |
|---|---|---|---|---|
| Multiple positive channels | Normal complete/partial result | Each target classified independently | Yes on publication | Golden threshold fixture |
| All negative valid channels | Report “No targets detected in the eight-virus panel” | 8 negative results, no “healthy” flag | Yes | Response wording and schema test |
| Borderline signal | `INDETERMINATE` only if configured | Reading remains valid; result indeterminate | Yes | Exact boundary tests |
| Threshold config changes | Existing display unchanged | New immutable config; old run/results intact | Yes | Snapshot old run before/after |
| Authorized reprocessing | New candidate then approved run | Prior run becomes superseded, never overwritten | Yes | Two configs, two runs, one display pointer |
| Patient misassociation discovered | Result access restricted/voided; no reassignment | Original reference preserved; run/order flagged through audited correction process | Yes, mandatory | Void workflow test |
| Voided result requested | API clearly returns restricted/void metadata, never normal result | Display pointer cleared or points only to approved usable run | Yes | Authorization/display query test |
| Database fails mid-finalization | `503`, safe to retry | Transaction rolls back; no partial readings/results/status | Error audit only if independently safe | Inject failure before commit |
| Database connection drops after commit | Client may retry | Idempotency returns committed outcome | Replay metric/audit optional | Commit-ambiguity fault test |

## Security and input handling

| Scenario | Expected response | Database state afterward | Audit | Automated test |
|---|---|---|---|---|
| Doctor accesses another source's result | `404` or `403` per anti-enumeration policy | No disclosure/change | Security audit | Cross-source access test |
| Operator calls clinical note/result approval endpoint | `403` | No change | Security audit | Role matrix test |
| Expired human token | `401` | No change | Auth telemetry; selective audit | Clock-controlled token test |
| Secret appears in request/log candidate | Secret is redacted | No secret in audit/log capture | Security event if appropriate | Captured logger assertion |
| SQL injection string | Treated as data or rejected by schema | No unintended query/change | Usually no special audit | Parameterized-query integration test |
| Malformed nested input | `400` with bounded errors | No partial write | No sensitive echo | Property/fuzz tests at API boundary |
| Concurrent state transitions | One legal transition commits | Constraints and locks preserve invariants | Yes | Repeated parallel integration test |

## Test layers

- Unit tests: pure state-transition rules, payload normalization, threshold boundary behavior, authorization policy decisions.
- Contract tests: hospital adapter and reader payload schemas, including error mapping and canonical hashing.
- PostgreSQL integration tests: constraints, locks, idempotency races, rollback, cardinality, immutability, and timeout claims.
- API integration tests: authentication, authorization, validation, status codes, and response wording.
- End-to-end tests: synthetic doctor-to-result workflow only; never real patient data.

