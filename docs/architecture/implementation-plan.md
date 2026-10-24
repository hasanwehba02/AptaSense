# Approval-gated implementation plan

Each chunk is a separate approval boundary. At the end of every chunk: explain completed work, list changed files, report exact test commands/results, list unresolved risks, update architecture diagrams, and stop. Do not infer approval from silence.

## Dependency order

```mermaid
flowchart LR
    C0[0 Architecture] --> C1[1 Foundation]
    C1 --> C2[2 Platform schema]
    C1 --> C3[3 Mock hospital]
    C2 --> C4[4 Authentication]
    C3 --> C5[5 Orders + samples]
    C4 --> C5
    C5 --> C6[6 Attempts + devices]
    C6 --> C7[7 Reader ingestion]
    C7 --> C8[8 Processing]
    C8 --> C9[9 Retrieval + audit]
    C9 --> C10[10 Reliability tests]
    C10 --> C11[11 Documentation + frontend readiness]
```

Chunks 2 and 3 may be prepared independently after Chunk 1, but execute one approved chunk at a time.

## Chunk 0 — Architecture and planning

Scope: repository/tool inspection, beginner guide, portable diagrams, domain and physical database design, architecture review, decisions, risks, and this plan. Graphify was discovered and its corpus detection ran, then graph generation was deferred at the user's request.

Acceptance criteria:

- No backend code, dependency install, migration, seed, deployment, commit, push, or database mutation.
- All ten requested diagrams exist in portable Mermaid.
- Schema proposal covers constraints, concurrency, idempotency, immutable history, and source separation.
- Every required failure scenario has response, database effect, audit expectation, and automated-test intent.
- Supabase connection/project status is reported honestly.
- Graphify outputs are present or the exact reason for deferral is documented.

Verification:

- Workspace file inventory and Git diff/status review.
- Automated Markdown/Mermaid structural checks where local tools allow.
- Graphify corpus detection; graph health/output checks are deferred with graph generation.

## Chunk 1 — Backend foundation

Status: Complete locally on 2026-10-13.

Scope: initialize the minimal TypeScript/Fastify project, choose exact migration runner after package review, validate environment at startup, add health/readiness endpoints, test harness, formatting/linting, `.gitignore`, and local instructions. No domain tables.

Acceptance criteria:

- Server starts from documented commands and shuts down cleanly.
- `/health` proves process liveness; `/ready` fails safely when PostgreSQL is unavailable.
- Missing/invalid environment values stop startup with secret-safe messages.
- OpenAPI exposes only foundation endpoints.
- Secrets and local environment files are ignored.

Automated tests:

- Unit tests for environment parsing.
- API tests for health/readiness success and database-unavailable behavior.
- Typecheck, lint, and build gates.

## Chunk 2 — Platform PostgreSQL schema

Status: Complete locally and on the verified Supabase development project on 2026-10-13.

Precondition: Supabase MCP connection is visible; user confirms exact development project before any remote action. Begin with read-only project/schema inspection. Local migrations remain the source of truth.

Scope: create version-controlled SQL migrations for platform-owned entities and constraints; add the eight target rows and one clearly labeled simulation processing configuration only if its threshold policy is approved; add local PostgreSQL test infrastructure and least-privilege roles.

Acceptance criteria:

- Fresh database migrates up reproducibly and rollback procedure is documented/tested where safe.
- UUID/FK/composite uniqueness/check/partial-index rules match the data model.
- Exactly eight unique target/channel mappings exist for `RESPIRATORY_8`.
- Platform runtime role cannot mutate protected schemas outside its grants.
- No mock patient table exists in the platform database.

Automated tests:

- Migration up/down/up on disposable local database.
- Constraint tests for source mismatch, active attempts, sample association, duplicate targets, validity/value consistency, and approved runs.
- Role/grant tests and schema snapshot review.

## Chunk 3 — Isolated mock hospital

Status: Complete locally on 2026-10-13. No Supabase changes were required.

Scope: create a minimal separate HTTP service and separate logical PostgreSQL database/role with synthetic patients; define the hospital port and mock adapter contract. No real demographics or cross-database queries.

Acceptance criteria:

- Mock service can verify known synthetic patient IDs and return not-found/unavailable outcomes.
- Core platform depends only on the port, not mock tables or framework types.
- Platform credentials cannot read the mock database and mock credentials cannot read platform tables.
- Reset/seed command clearly states synthetic-only data.

Automated tests:

- Adapter unit and contract tests.
- Network/error/timeout mapping tests.
- Database isolation/grant tests.
- Scan fixtures for accidental real-looking personal data and reserved secrets.

## Chunk 4 — Human, device, and integration authentication

Status: Complete locally on 2026-10-17. Supabase Auth was accepted after verifying the dedicated project's ES256 JWKS endpoint. No database migration was needed because Chunk 2 already created the identity, role, source-access, device, and credential tables.

Scope: verify or reject the proposed Supabase Auth approach; map human subjects to app users; implement backend role/source authorization; implement independent device credential issue/hash/rotate/revoke primitives; define integration-client authentication boundary.

Acceptance criteria:

- Human token verification checks issuer, audience, signature, expiry, and subject.
- Role plus integration-source policy protects every scoped use case.
- Device credentials cannot call human endpoints; human tokens cannot impersonate devices.
- Plaintext device secret is shown only once and never logged/stored.

Automated tests:

- Token success/expiry/wrong-audience cases.
- Full role/source permission matrix.
- Device key hash, rotation overlap, expiry, and revocation.
- Log-capture redaction tests.

## Chunk 5 — Orders and samples

Status: Implemented and verified. API, authorization, idempotency, and PostgreSQL race tests pass. The migration adds only the synthetic `MOCK_HOSPITAL_DEMO` integration source; no patient, order, or sample rows are seeded.

Scope: order creation and lookup, patient verification through the port, request idempotency, sample registration/verification, cancellation, closing, and audit writes.

Acceptance criteria:

- Same idempotency key/hash returns one order; changed hash conflicts.
- A different key can create a legitimate repeat order for the same patient.
- Patient and sample source/order mismatches cannot persist.
- Cancellation/closure obey the state machine and preserve latest outcome/history.
- Authorized actions create safe audit events.

Automated tests:

- Unit state-machine/property tests.
- API contract tests for normal and failure paths.
- Concurrent idempotency and duplicate sample-code PostgreSQL tests.
- Authorization and adapter-unavailable tests.

## Chunk 6 — Attempts, devices, retries, and durable deadlines

Status: Implemented and verified against disposable PostgreSQL 16. Unit/API, real concurrent transaction, timeout-claim, race, constraint, and trigger tests pass.

Scope: device registry, attempt creation/start/fail/cancel, device assignment, retry numbering, and restart-safe timeout worker. Resolve sample/cartridge reuse and retry policies before accepting the chunk.

Acceptance criteria:

- One active attempt maximum per order under concurrency.
- Attempt sample belongs to its order and assigned device is active.
- Terminal attempts cannot restart or mutate.
- Retry creates the next number and preserves history.
- Overdue attempts transition once after worker restart or multi-instance claims.

Automated tests:

- Transition table unit tests.
- Concurrent-start database test.
- Retry/sample policy tests.
- Fake-clock timeout tests plus stop/restart integration test.

## Chunk 7 — Reader contract and ingestion

Scope: strict payload schema, authenticated endpoint, local JSON import/bridge path, message hash/idempotency, bounded raw storage, lifecycle/device checks, and eight-row normalization. No threshold interpretation beyond fixtures needed to prove transaction boundaries.

Acceptance criteria:

- Direct Wokwi networking is optional; documented JSON import works.
- Message replay is idempotent; conflicting reuse returns `409`.
- Missing, null, out-of-range, unknown, duplicate, malformed, and oversized inputs follow the edge-case matrix.
- Accepted payload creates exactly eight normalized reading outcomes.
- Late, cancelled, or wrong-device submissions cannot change results/status.

Automated tests:

- Payload schema and canonical-hash unit/property tests.
- API tests for every reader/data edge case.
- Concurrent duplicate/conflict integration tests.
- Transaction rollback fault injection.

## Chunk 8 — Deterministic signal interpretation

Status: Implemented and verified locally against disposable PostgreSQL 16. The
simulation-only v1 policy uses exact `numeric(7,3)` boundaries: values at or below
40.000 are negative, values at or above 60.000 are positive, and the gap is
indeterminate. Initial runs are system-approved; source-authorized doctors/admins may
approve an atomic reprocessing run. No Supabase cloud resources were changed.

Scope: immutable processing configuration/target rules, processing runs, per-target results, initial approval, authorized reprocessing, and current display selection. Resolve borderline and approval policies first.

Acceptance criteria:

- Every finalized run has eight results tied to eight readings and one config version.
- Invalid readings produce `INVALID`, never `NEGATIVE`.
- Valid boundary values classify deterministically using `numeric`, not binary floating point.
- Multiple positives and all-negative panels are represented correctly.
- Reprocessing creates a new run; old results remain byte-for-byte unchanged.
- Only one approved run per attempt and one valid display run per order.

Automated tests:

- Table-driven threshold/boundary tests for all classifications.
- Config immutability and exact-eight cardinality tests.
- Reprocessing/approval concurrency tests.
- Golden all-negative and multi-positive responses.

## Chunk 9 — Result retrieval, notes, audit, and corrections

Status: Implemented and verified locally. Source-scoped result/history and note APIs,
administrator audit retrieval, and auditable run voiding preserve immutable evidence.
No frontend or Supabase cloud resource changed.

Scope: doctor-facing order/result/history APIs, clinical notes, audit queries for administrators, and auditable void/restriction workflow for misattribution. No frontend.

Acceptance criteria:

- Response shows eight targets, validity, classification, timestamps, config version, attempt history, and partial/void warnings.
- All-negative wording is limited to the panel and makes no health claim.
- Cross-source and cross-role access is blocked.
- Notes never modify measurements/results.
- Voided/restricted runs cannot appear as normal current results; original associations remain unchanged.

Automated tests:

- Response schema/snapshot tests.
- Role/source authorization matrix.
- Note append-only tests.
- Void/display-pointer and misassociation workflow tests.
- Audit completeness and secret-exclusion assertions.

## Chunk 10 — Integration and reliability proof

Status: Implemented and verified locally against disposable PostgreSQL 16. The full
synthetic HTTP workflow, connection failure/recovery, OpenAPI response declarations,
transaction rollback, and locking races pass. Five consecutive database-suite runs
completed without failure. No Supabase MCP or cloud resource was used.

Scope: exercise the full synthetic workflow and failure matrix against real PostgreSQL; address only defects required by agreed acceptance criteria.

Acceptance criteria:

- Doctor-order-to-reader-result flow passes with synthetic data.
- Required concurrency, cancellation, retry, late-message, timeout, and rollback cases pass repeatedly.
- Database disconnect/reconnect behavior is bounded and retry-safe.
- OpenAPI matches observed API responses.
- Test suite has deterministic setup/teardown and no dependency on Supabase MCP.

Automated tests:

- Full end-to-end suite.
- Parallel race suite repeated enough to expose locking errors.
- Fault-injection tests for transaction and connection failures.
- OpenAPI contract validation.

## Chunk 11 — Documentation and frontend readiness

Status: Implemented locally. OpenAPI is generated from actual routes; documentation, diagrams, ADRs, frontend handoff, synthetic demo, and Graphify outputs are verified without cloud changes.

Scope: update diagrams/ADRs, export final OpenAPI, document demo setup and synthetic examples, provide frontend handoff notes, and regenerate Graphify. Do not build a frontend.

Acceptance criteria:

- A new developer can run the demo from documented steps.
- Examples contain synthetic data and no secrets.
- Mermaid diagrams and Graphify graph match implemented module/data relationships.
- OpenAPI and state/error tables match tests.
- Known clinical, scientific, security, and operational limits are prominent.

Verification:

- Documentation link/command checks.
- Clean-environment demo rehearsal.
- Graphify health check and architecture-to-code review.
- Secret and generated-artifact scan.

## Chunk 12A — Doctor worklist

Status: Implemented locally. No frontend, station queue, demo-identity provisioning, or cloud resource changed.

Scope: source-authorized doctor/admin order summaries, status/date filters, signed keyset pagination, two additive indexes, and synchronized contracts.

Acceptance criteria:

- Deterministic `(ordered_at DESC, id DESC)` pagination remains safe across identical timestamps and status changes.
- Cursors reject tampering, filter changes, and authorization-scope changes.
- Every query is constrained to backend-assigned integration sources; operators and readers cannot list orders.
- Result availability distinguishes none, current, and historical-only results without returning clinical detail.
- Migration clean-applies on disposable PostgreSQL and all existing checks remain green.

## Deferred work requiring separate approval

- Doctor and station frontends
- Real hardware transport and electrochemical calibration
- Reliable outbound hospital result delivery and transactional outbox
- FHIR resources/server conformance
- Production deployment, monitoring, backup/restore, privacy retention, and clinical governance

