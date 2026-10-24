# Architecture decisions, review, and open questions

Each accepted decision applies to V1 unless a later ADR replaces it.

## ADR-001: Modular monolith

Status: Accepted for V1.

Decision: Build one TypeScript backend with business modules and explicit ports. Deploy it as one process against one testing-platform PostgreSQL database.

Reason: The team and scope do not justify distributed transactions, service discovery, Kafka, Kubernetes, or separate service operations. Module boundaries still make future extraction possible if measured needs appear.

## ADR-002: Platform and hospital data ownership

Status: Accepted.

Decision: The hospital owns patients and demographics. The platform stores only an integration source plus external patient identifier and its own testing records.

Decision for the demo: implement a separate mock hospital HTTP service backed by a separate PostgreSQL database and database role. Local Compose may place both logical databases on one PostgreSQL server to reduce operations, but no cross-database query or shared table is allowed. The production backend does not require the mock service.

Implementation: Chunk 3 uses a dedicated PostgreSQL 17 container and runtime credential for the mock service. The platform integrates through `HospitalPatientDirectory` and an HTTP adapter only. Three visibly synthetic fixtures support the demo; no fixture is copied into the platform database.

Reason: An HTTP contract proves replaceability. Database-level integration would couple the product to the mock and obscure ownership.

## ADR-003: Supabase role

Status: Accepted and verified.

Decision: Supabase-hosted PostgreSQL is an available development platform, while destructive and concurrency verification uses an isolated disposable local PostgreSQL database. MCP is administration tooling only. Runtime uses a server-side least-privilege PostgreSQL role. Browser and reader clients never receive database or service-role credentials.

The project was read-only inspected before migration. It initially contained no application tables or migrations. Chunk 2 applied only the checked-in migrations to this verified project.

## ADR-004: Human authentication and backend authorization

Status: Accepted and implemented in Chunk 4.

Decision: Use Supabase Auth as the human identity provider if its configuration is available in the verified project. The backend verifies signed tokens and maps the immutable provider subject to `app_user`. Backend-owned role and integration-source tables make every authorization decision. Clients do not query protected tables directly.

Reader authentication remains independent: per-device high-entropy API keys, hashed at rest, scoped to ingestion, rotatable and revocable. Hospital integration credentials also use a separate client identity.

Reason: Supabase Auth reduces password-management work while preserving backend authorization and clean identity-provider replacement. Chunk 4 verified the project's ES256 JWKS endpoint and implemented locally testable issuer, audience, signature, expiry, and subject verification. Application roles and source access remain database-owned; user-editable JWT metadata is never authorization input.

## ADR-005: REST contracts and transport validation

Status: Accepted.

Decision: Use REST with OpenAPI generated from the registered Fastify routes. Fastify 5 provides strict schema validation and OpenAPI with modest structure. Validate reader byte size before parsing and schemas at every trust boundary.

Reason: REST fits hospital/reader integration, the team's preferred stack, and future frontends. Full FHIR server behavior is explicitly deferred.

## ADR-006: SQL-visible persistence

Status: Accepted and implemented.

Decision: Use `pg`, explicit repositories, and version-controlled SQL migrations. Apply identical reviewed SQL through an explicitly selected environment; use disposable local PostgreSQL for clean-apply and race verification. Use PostgreSQL constraints and transactions as invariant backstops. Avoid an ORM that hides locking or generates irreversible schema changes.

Reason: The model depends on composite keys, partial indexes, row locks, and constraint behavior that must remain reviewable and teachable.

## ADR-012: Private application schema and database authorization

Status: Accepted for V1; RLS remains an explicit review item.

Decision: Store platform tables in `respiratory`, not `public`. Keep that schema out of the Supabase Data API and revoke schema/table/function access from `PUBLIC`, `anon`, `authenticated`, and `service_role`. Grant a `NOLOGIN` group role only the operations the backend needs; grant no hard-delete privilege and no mutation privilege on immutable readings/results/audit history.

Reason: V1 uses a backend-only PostgreSQL connection, so database privileges plus backend authorization are the clear security boundary. A generic table inspector recommends RLS on every table, while the project security advisor reports no finding for this private, revoked schema. Enabling RLS without policies would break the runtime; permissive backend-role policies would not add row-level user isolation. Reassess and test RLS before any Data API exposure or direct client database access.

## ADR-007: Raw message, normalized reading, and interpretation separation

Status: Accepted.

Decision: Preserve the bounded reader message separately from exactly eight normalized channel outcomes. Processing creates immutable versioned runs and target results. A display pointer/use status chooses what may be shown; reprocessing never overwrites history.

Reason: This supports idempotency, error diagnosis, deterministic reprocessing, and auditability without pretending raw synthetic values are clinical facts.

## ADR-008: Concurrency control

Status: Accepted.

Decision: Use transactions, row locks on order then attempt, unique constraints, and a partial unique index for active attempts. Use an order version for client-visible optimistic conflict detection. Cancellation and finalization lock rows in the same order.

Reason: Application checks alone cannot prevent simultaneous starts, retries, cancellation, or duplicate messages.

## ADR-009: Durable timeouts without a queue

Status: Accepted.

Decision: Persist `deadline_at`. A small in-process worker periodically claims overdue active attempts with `FOR UPDATE SKIP LOCKED`. Startup runs the same scan. Multiple backend instances remain safe through row locks.

Reason: Timeouts survive restarts without introducing Redis, a message broker, or a separate scheduler. Upgrade only if measured load or operational needs require it.

## ADR-010: No event outbox yet

Status: Accepted deferral.

Decision: Do not add an outbox until reliable asynchronous delivery to hospital systems is approved. When delivery becomes scope, add it in the same transaction as result publication and test retry/deduplication.

Reason: There is no current external delivery consumer. An unused outbox is speculative complexity.

## ADR-011: Result wording and scientific limits

Status: Accepted.

Decision: Every user-facing contract identifies the system as a simulation/research prototype. Values are synthetic responses. Thresholds are simulation-only. An all-negative panel says “No targets detected in the eight-virus panel,” not “healthy” or “virus-free.” Invalid channels never become negative.

## ADR-013: Frontend status delivery

Status: Accepted for the prototype.

Decision: Frontends poll authorized GET resources. No Supabase Realtime, SSE, WebSocket, or webhook contract is implied. Add push delivery only after defining authorization, reconnect, ordering, and missed-event behavior.

## ADR-014: Correction without rewriting evidence

Status: Accepted and implemented.

Decision: Reprocessing appends an immutable processing run. Voiding changes run usability and display selection with a reason and audit event; it never edits or reassigns readings and classifications.

## ADR-015: Source-scoped doctor worklist and signed keyset cursors

Status: Accepted for the synthetic prototype.

Decision: Doctors and administrators may list every order in their backend-assigned integration sources, including orders created by another doctor. Queries always apply those source IDs and use deterministic `(ordered_at DESC, id DESC)` keyset pagination. Opaque HMAC-signed cursors bind the authenticated user, roles, source scope, and filters. Worklist responses are private and non-cacheable.

Reason: This matches existing source-scoped detail authorization without inventing care-team data. It is deliberately not a production hospital authorization claim. Add an approved organization/care-team relationship before real-patient use rather than trusting source membership or JWT metadata alone.

## ADR-016: Privacy-minimal testing-station reads

Status: Accepted for the synthetic prototype.

Decision: Testing operators and administrators may list and read operational orders and attempts only inside their backend-assigned integration sources. Station queues default to requested and in-progress orders and use deterministic `(ordered_at DESC, id DESC)` pagination with signed cursors bound to filters, identity, authorization scope, and a station-specific audience. Responses are private and non-cacheable. Queue/detail projections omit patient references, demographics, clinical results, notes, audit history, and actor IDs.

Reason: Operators need durable polling and association-safe order/sample/attempt context, not clinical or identity records. Source-scoped SQL prevents cross-source existence disclosure. Order UUID and optional external order ID are operational references, not proof of patient identity. ADR-018 defines the separate patient-presented verification step for this synthetic workflow.

## ADR-017: Local synthetic identity provisioning

Status: Accepted for the synthetic prototype.

Decision: Local development continues to use Supabase Auth. Non-production environments may use an HTTP issuer only on an explicit loopback hostname; production always requires HTTPS. A local-only CLI maps already-created Supabase Auth UUID subjects to one approved doctor or testing-operator role and one active mock source. It requires an explicit write confirmation, a loopback database, and idempotent inserts. It refuses disabled or conflicting identities and never creates Auth accounts.

Reason: This makes the demo reproducible without adding another identity provider, storing passwords, trusting JWT metadata, or exposing a provisioning HTTP surface.

## ADR-018: Current patient identity verification before testing

Status: Accepted for the synthetic prototype.

Decision: A source-scoped testing operator or administrator submits two patient-presented identifiers through a narrow, replaceable hospital adapter. The backend records only outcome, order, current patient reference, source, verifying operator, and timestamps in the append-only `patient_identity_verification` table. It never returns expected identifiers or demographics. Five unsuccessful checks per order in a rolling 15-minute window trigger rate limiting; adapter outages do not count as mismatches.

Sample registration, sample verification, initial attempt creation, and retry creation require a successful, unexpired verification for the order's current patient reference and source. Each operation checks this after locking the order inside its own transaction. Cancellation, closure, and patient reassociation make old verification ineligible. Missing or invalid verification returns the same privacy-safe `409 IDENTITY_VERIFICATION_REQUIRED`. Expiry never rewrites completed measurements or historical results.

Reason: An order ID proves only which workflow the operator selected. A short-lived, source-bound hospital check prevents attaching a specimen to that order based solely on a routing reference, while keeping identity data out of station reads and platform audit details.

## Architecture review findings

### Resolved gaps

- A single `USER.role` could not represent multiple roles or source-scoped access. Normalized role/access tables resolve this.
- A `DEVICE` row could not safely model credential rotation. `device_credential` resolves identity/authentication separation.
- `TEST_ORDER` alone did not define request-hash conflict semantics. `order_submission` resolves safe idempotency.
- JSON-only threshold definitions could not guarantee one rule per target. `processing_config_target` makes this relational and testable.
- Changing order status to `CLOSED` could erase the latest outcome. `latest_outcome` plus the explicit display-run pointer preserves it.
- Missing channels could disappear from storage. Finalization creates exactly eight `sensor_reading` and eight `virus_result` rows.
- “Terminal attempts are immutable” conflicted with later void/correction needs. Measurements and classifications stay immutable; separate use status and audit records control display.
- A simple timer would lose timeouts on restart. Persisted deadlines and a lock-safe recovery worker resolve this.

### Important semantic distinctions

- `PARTIAL` attempt means 1–7 valid measurements, regardless of how many valid results are positive.
- `COMPLETED` attempt means eight valid measurements, not “all negative” and not clinical success.
- `INDETERMINATE` is a result classification for a valid measurement in a configured uncertainty band. It is not an invalid sensor reading.
- `VOID` is result usability, not an attempt execution status.
- During an authorized retry, the order is `IN_PROGRESS`. Prior approved results remain historical and must be labeled as belonging to a previous attempt, not presented as the current final outcome.

## Unresolved decisions and recommended defaults

These do not block documentation, but the named chunk must resolve each item before implementation depends on it.

| ID | Question | Recommended default | Resolve by |
|---|---|---|---|
| OQ-01 | What exact Supabase project is intended? | Resolved: `respiratory-virus-platform` (`flpnmawomtpyvzjjmxoq`). | Resolved in Chunk 2 |
| OQ-02 | Should Supabase Auth be the human IdP? | Resolved: yes for the prototype, with backend-owned roles and no direct client table access. | Resolved in Chunk 4 |
| OQ-03 | How is sample-code uniqueness scoped? | Resolved: unique per integration source. | Resolved in Chunk 2 |
| OQ-04 | Can a completed order be retried, and who approves it? | Resolved: completed attempts are not retryable; partial/failed/timed-out/cancelled attempts require doctor/admin approval and a reason. | Resolved in Chunk 6 |
| OQ-05 | May a sample or cartridge be reused? | Resolved: no. Every retry requires a new verified sample/cartridge; assignment makes it permanently unavailable for another attempt. | Resolved in Chunk 6 |
| OQ-06 | What are attempt timeout and maximum retry policies? | Resolved: timeout defaults to 15 minutes and is configurable; no hard retry maximum in the prototype. | Resolved in Chunk 6 |
| OQ-07 | Should an invalid channel make ingestion HTTP-fail or produce a partial attempt? | Resolved: structurally valid invalid values are stored explicitly; malformed/unknown/duplicate inputs reject. | Resolved in Chunk 7 |
| OQ-08 | Are borderline rules needed? | Resolved: simulation-only 40.000/60.000 boundaries produce an `INDETERMINATE` band. | Resolved in Chunk 8 |
| OQ-09 | Who approves a processing run for display? | Resolved: initial run is system-approved; doctor/admin authorizes reprocessing. | Resolved in Chunk 8 |
| OQ-10 | What is the raw message size and retention limit? | Resolved for prototype: 64 KiB; configurable 30-day default; retain minimal hash/metadata. | Resolved in Chunk 7 |
| OQ-11 | How long are audit, notes, and test history retained? | No deletion in prototype; document a formal policy before real deployment. | Before production claim |
| OQ-12 | Should external requesters exist without platform users? | Resolved: no for current APIs. Add a typed integration requester only with an approved hospital contract. | Resolved in Chunk 5 |
| OQ-13 | What does the doctor see while a retry runs? | Resolved: `IN_PROGRESS`; prior results remain history, never current. | Resolved in Chunk 9 |
| OQ-14 | What canonical JSON algorithm defines payload hashes? | Resolved: SHA-256 over a server-built object with channels sorted by target code; message-ID uniqueness is independent. | Resolved in Chunk 7 |
| OQ-15 | How are misattributed results corrected? | Resolved: void with reason; never reassign evidence. Create a new order if needed. | Resolved in Chunk 9 |

## Explicit non-goals for V1

- Clinical validation or diagnostic claims
- Frontend implementation during backend chunks
- Full EHR, scheduling, billing, nurse management, or patient registration
- Full HL7 FHIR server
- Shared multi-hospital SaaS tenancy
- Microservices, Kubernetes, Kafka, Redis, or distributed sagas
- Direct Wokwi networking as a hard dependency
- Real patient data
- Automatic sample/cartridge reuse policy

