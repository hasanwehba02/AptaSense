# Domain model and PostgreSQL design

Chunk 2 implements this design in the private `respiratory` schema. Names use `snake_case`; identifiers use UUIDs; timestamps use `timestamptz` in UTC. The version-controlled migrations are the final authority where this explanatory model omits a supporting column or index.

## Model corrections and justified additions

The supplied logical model is sound, but edge cases require five additions:

1. `user_role` supports more than one role without comma-separated values or a rigid single-role column.
2. `user_integration_access` scopes a human user to an integration source. A `DOCTOR` role alone cannot prove access to every source.
3. `device_credential` separates reader identity from rotatable authentication secrets. Only a slow hash or provider reference is stored.
4. `order_submission` provides HTTP idempotency with request-hash conflict detection. Patient ID alone cannot deduplicate legitimate repeat tests.
5. `processing_config_target` stores one deterministic threshold definition per target instead of hiding relational rules inside a JSON document.

No transactional outbox is added. Result delivery is not yet an implemented requirement. Add it only when reliable external delivery enters scope.

## Status dimensions remain independent

- Reading validity: whether a channel measurement can be interpreted.
- Attempt status: what happened during one execution.
- Order status: where the clinician-facing workflow stands.
- Result classification: what one processing rule concluded for one target.
- Processing-run use status: whether that immutable interpretation may be displayed.

These values must not be inferred from one overloaded status column.

## Entity relationship diagram

```mermaid
erDiagram
    INTEGRATION_SOURCE ||--o{ PATIENT_REFERENCE : identifies
    INTEGRATION_SOURCE ||--o{ TEST_ORDER : originates
    APP_USER ||--o{ USER_ROLE : has
    APP_USER ||--o{ USER_INTEGRATION_ACCESS : receives
    INTEGRATION_SOURCE ||--o{ USER_INTEGRATION_ACCESS : scopes
    PATIENT_REFERENCE ||--o{ TEST_ORDER : subject_of
    TEST_ORDER ||--o{ PATIENT_IDENTITY_VERIFICATION : verified_for
    PATIENT_REFERENCE ||--o{ PATIENT_IDENTITY_VERIFICATION : bound_to
    APP_USER ||--o{ PATIENT_IDENTITY_VERIFICATION : performs
    APP_USER ||--o{ TEST_ORDER : orders
    TEST_ORDER ||--o{ ORDER_SUBMISSION : deduplicated_by
    TEST_ORDER ||--o{ TEST_SAMPLE : contains
    TEST_ORDER ||--o{ TEST_ATTEMPT : retries_as
    TEST_SAMPLE ||--o{ TEST_ATTEMPT : used_by
    DEVICE ||--o{ DEVICE_CREDENTIAL : authenticates_with
    DEVICE ||--o{ TEST_ATTEMPT : assigned_to
    TEST_ATTEMPT ||--o{ READER_MESSAGE : receives
    PANEL_TARGET ||--o{ SENSOR_READING : normalizes
    TEST_ATTEMPT ||--|{ SENSOR_READING : records
    PROCESSING_CONFIG ||--|{ PROCESSING_CONFIG_TARGET : defines
    PANEL_TARGET ||--o{ PROCESSING_CONFIG_TARGET : thresholds
    TEST_ATTEMPT ||--o{ RESULT_PROCESSING_RUN : interpreted_by
    PROCESSING_CONFIG ||--o{ RESULT_PROCESSING_RUN : governs
    RESULT_PROCESSING_RUN ||--|{ VIRUS_RESULT : produces
    SENSOR_READING ||--o{ VIRUS_RESULT : interpreted_as
    PANEL_TARGET ||--o{ VIRUS_RESULT : classifies
    TEST_ORDER ||--o{ CLINICAL_NOTE : annotated_by
    APP_USER ||--o{ CLINICAL_NOTE : authors
    TEST_ORDER ||--o{ AUDIT_EVENT : concerns

    INTEGRATION_SOURCE {
      uuid id PK
      text name
      text source_type
      text status
      timestamptz created_at
      timestamptz updated_at
    }
    PATIENT_REFERENCE {
      uuid id PK
      uuid integration_source_id FK
      text external_patient_id
      timestamptz created_at
    }
    APP_USER {
      uuid id PK
      text identity_provider
      text external_subject
      text display_name
      text email
      text status
    }
    USER_ROLE {
      uuid user_id FK
      text role_code
    }
    USER_INTEGRATION_ACCESS {
      uuid user_id FK
      uuid integration_source_id FK
    }
    TEST_ORDER {
      uuid id PK
      uuid integration_source_id FK
      uuid patient_reference_id FK
      uuid ordered_by_user_id FK
      text external_order_id
      text panel_type
      text status
      text latest_outcome
      uuid display_processing_run_id FK
      bigint version
      timestamptz ordered_at
    }
    ORDER_SUBMISSION {
      uuid id PK
      uuid integration_source_id FK
      text idempotency_key
      text request_hash
      uuid test_order_id FK
    }
    PATIENT_IDENTITY_VERIFICATION {
      uuid id PK
      uuid test_order_id FK
      uuid patient_reference_id FK
      uuid integration_source_id FK
      uuid verified_by_user_id FK
      text outcome
      timestamptz verified_at
      timestamptz expires_at
    }
    TEST_SAMPLE {
      uuid id PK
      uuid test_order_id FK
      text sample_code
      text sample_type
      text status
      timestamptz collected_at
    }
    TEST_ATTEMPT {
      uuid id PK
      uuid test_order_id FK
      uuid sample_id FK
      uuid device_id FK
      integer attempt_number
      text status
      timestamptz deadline_at
      timestamptz completed_at
    }
    DEVICE {
      uuid id PK
      text device_code
      text device_type
      text status
    }
    DEVICE_CREDENTIAL {
      uuid id PK
      uuid device_id FK
      text key_prefix
      text secret_hash
      timestamptz expires_at
      timestamptz revoked_at
    }
    PANEL_TARGET {
      uuid id PK
      text panel_type
      text target_code
      text display_name
      smallint channel_number
      boolean is_active
    }
    READER_MESSAGE {
      uuid id PK
      uuid attempt_id FK
      uuid device_id FK
      text message_id
      text payload_hash
      jsonb raw_payload
      text processing_status
      timestamptz received_at
    }
    SENSOR_READING {
      uuid id PK
      uuid attempt_id FK
      uuid panel_target_id FK
      numeric signal_value
      text signal_unit
      text validity_status
      text invalid_reason
    }
    PROCESSING_CONFIG {
      uuid id PK
      text panel_type
      integer configuration_version
      text purpose
      timestamptz created_at
    }
    PROCESSING_CONFIG_TARGET {
      uuid processing_config_id FK
      uuid panel_target_id FK
      numeric negative_max
      numeric positive_min
    }
    RESULT_PROCESSING_RUN {
      uuid id PK
      uuid attempt_id FK
      uuid processing_config_id FK
      integer run_number
      text run_status
      text use_status
      timestamptz finalized_at
    }
    VIRUS_RESULT {
      uuid id PK
      uuid processing_run_id FK
      uuid panel_target_id FK
      uuid sensor_reading_id FK
      text classification
      numeric threshold_used
      text invalid_reason
    }
    CLINICAL_NOTE {
      uuid id PK
      uuid test_order_id FK
      uuid author_id FK
      text note_text
      timestamptz created_at
    }
    AUDIT_EVENT {
      uuid id PK
      uuid test_order_id FK
      text actor_type
      text actor_id
      text action
      jsonb details
      timestamptz created_at
    }
```

## Table design and integrity rules

### `integration_source`

- `id uuid primary key`
- `name text not null`
- `source_type text not null check (...)` such as `MOCK_HOSPITAL`, `HOSPITAL_API`
- `status text not null check (...)` such as `ACTIVE`, `DISABLED`
- `created_at`, `updated_at timestamptz not null`
- Unique normalized source name or a separate stable `source_code`.

### `patient_reference`

- Unique `(integration_source_id, external_patient_id)`.
- Store the external identifier as text to preserve leading zeros and non-numeric formats.
- Do not copy demographics by default. If a short-lived display snapshot is later required, define its purpose and retention separately.
- A composite unique key `(id, integration_source_id)` enables a composite foreign key from an order, proving source consistency in the database.

### `app_user`, `user_role`, `user_integration_access`

- `app_user` maps the human identity provider and immutable external subject to an internal UUID.
- Unique `(identity_provider, external_subject)`; email is display/contact data, not the authorization key.
- `user_role` primary key `(user_id, role_code)` with roles `DOCTOR`, `TEST_OPERATOR`, `ADMIN`.
- `user_integration_access` primary key `(user_id, integration_source_id)`.
- Backend policies require both the needed role and source access where patient-linked data is involved.

### `test_order`

- Composite FK `(patient_reference_id, integration_source_id)` references `patient_reference(id, integration_source_id)`.
- Nullable `external_order_id`; unique `(integration_source_id, external_order_id)` where the external ID is not null.
- `panel_type` initially `RESPIRATORY_8`.
- `status` uses the required workflow states.
- `latest_outcome` is nullable and limited to `COMPLETE`, `PARTIAL`, `FAILED`; it survives transition to `CLOSED`.
- `display_processing_run_id` explicitly points to the currently approved run. A deferred constraint trigger verifies that the run belongs to an attempt on this order and has `use_status = 'APPROVED'`.
- `version bigint not null default 1` supports optimistic updates where a row lock is unnecessary.
- Cancellation columns are all-null or all-populated as appropriate. Closure has its own actor, time, and reason fields.
- Rows are not hard-deleted after workflow activity begins.

### `order_submission`

- Unique `(integration_source_id, idempotency_key)`.
- Stores `request_hash`, `test_order_id`, timestamps, and a bounded retention marker.
- Same key and same hash returns the original order response.
- Same key and different hash returns conflict without creating a second order.
- A different key may create a legitimate later test for the same patient.

### `patient_identity_verification`

- Append-only outcome records bind an order, its current patient reference and source, the verifying operator, and timestamps. They contain no submitted identifiers or demographics.
- Composite foreign keys preserve order/source and patient/source consistency. Only a `VERIFIED` outcome has an expiry; mismatches and adapter outages do not.
- The order/time index supports current-success and rolling mismatch checks. The database rejects updates and deletes.

### `test_sample`

- Composite unique `(integration_source_id, sample_code)` is recommended if sample codes originate per hospital/source. If the platform prints globally unique codes, use unique `sample_code` instead. This is unresolved.
- Include `integration_source_id` only to enforce the chosen uniqueness scope and source consistency; ownership still follows the order.
- Composite unique `(id, test_order_id)` plus a composite FK from `test_attempt(sample_id, test_order_id)` proves that an attempt cannot use another order's sample.
- Status examples: `REGISTERED`, `VERIFIED`, `REJECTED`, `CONSUMED`, `DISCARDED`.
- A sample may be assigned to only one attempt. Retry requires a replacement verified sample/cartridge.

### `test_attempt`

- Unique `(test_order_id, attempt_number)`; check `attempt_number > 0`.
- Partial unique index on `test_order_id` where status is `CREATED` or `RUNNING` enforces at most one active attempt.
- Composite FK `(sample_id, test_order_id)` references `test_sample(id, test_order_id)`.
- `deadline_at` is persisted. A restart-safe worker claims overdue active rows with `FOR UPDATE SKIP LOCKED` and transitions them transactionally.
- Lifecycle timestamps have checks consistent with state.
- Terminal rows and their sample/device association are immutable, enforced by application rules and the `test_attempt_terminal_immutable` database trigger.

### `device` and `device_credential`

- Unique `device_code`; statuses include `ACTIVE`, `DISABLED`, `RETIRED`.
- Credentials are separate so rotation does not change device identity or history.
- Store a `key_prefix` for lookup and an Argon2id hash of a high-entropy secret, never the plaintext secret.
- Allow overlap during rotation with `expires_at` and `revoked_at`.
- Human tokens and device credentials use different authentication code paths and scopes.

### `panel_target`

- Exactly eight reference rows for `RESPIRATORY_8`:

| Channel | Target code | Display name |
|---:|---|---|
| 1 | `INFLUENZA_A` | Influenza A |
| 2 | `INFLUENZA_B` | Influenza B |
| 3 | `RSV` | Respiratory Syncytial Virus |
| 4 | `SARS_COV_2` | SARS-CoV-2 |
| 5 | `RHINOVIRUS_ENTEROVIRUS` | Rhinovirus/Enterovirus |
| 6 | `HMPV` | Human Metapneumovirus |
| 7 | `ADENOVIRUS` | Adenovirus |
| 8 | `PARAINFLUENZA` | Parainfluenza |

- Unique `(panel_type, target_code)` and `(panel_type, channel_number)`.
- Check `channel_number between 1 and 8` for this panel.
- Seed through a version-controlled migration only after Chunk 2 approval.

### `reader_message`

- Unique `(device_id, message_id)`. The device namespace avoids collisions between readers.
- `payload_hash` uses a canonical representation defined by the API contract.
- Store bounded `raw_payload jsonb` only for the retention period. It contains synthetic sensor data and technical identifiers, not secrets or demographics.
- `processing_status` distinguishes `ACCEPTED`, `REJECTED`, and `DUPLICATE_REPLAY`; rejection reason is separate.
- An application byte limit is enforced before parse; a defensive database size check may cap `octet_length(raw_payload::text)`.
- Accepted normalization, results, statuses, and audit rows commit in one database transaction.

### `sensor_reading`

- Unique `(attempt_id, panel_target_id)`.
- A finalized attempt has exactly eight rows, including missing or invalid channels. Exact cardinality is checked during finalization in the locked transaction because a simple row check cannot enforce a count.
- `signal_value numeric(7,3)` supports deterministic comparisons for the simulated 0–100 range.
- `signal_unit = 'SIMULATED_PERCENT_RESPONSE'` for the current simulator.
- Validity states include `VALID`, `SENSOR_NO_DATA`, `MISSING_FROM_PAYLOAD`, `OUT_OF_RANGE`, and `MALFORMED_VALUE`.
- Check: `VALID` requires a non-null value from 0 through 100 and no invalid reason. Non-valid rows require an invalid reason; missing/no-data rows allow null.
- Original rows are append-only after attempt finalization.

### `processing_config` and `processing_config_target`

- Unique `(panel_type, configuration_version)`.
- `purpose` must clearly say `SIMULATION_ONLY` for current thresholds.
- Configs become immutable once referenced by a run.
- Child primary key `(processing_config_id, panel_target_id)` and checks enforce threshold ordering.
- Eight target rows are required before activation, validated transactionally.
- Optional borderline rules are represented by two boundaries. If no borderline region is approved, one threshold can be sufficient; decide before Chunk 8.

### `result_processing_run`

- Unique `(attempt_id, run_number)`.
- `run_status`: `PROCESSING`, `FINALIZED`, `FAILED`.
- `use_status`: `CANDIDATE`, `APPROVED`, `SUPERSEDED`, `VOID`.
- Partial unique index on `attempt_id` where `use_status = 'APPROVED'` prevents two approved runs for one attempt.
- Approval and void actions store actor, time, and reason. These status transitions are audited; measurements and result rows remain unchanged.
- Reprocessing creates a new run. It never updates prior `virus_result` rows.

### `virus_result`

- Unique `(processing_run_id, panel_target_id)`.
- Classification: `POSITIVE`, `NEGATIVE`, `INDETERMINATE`, `INVALID`.
- An invalid reading must map to `INVALID`, never `NEGATIVE`.
- `sensor_reading_id` identifies the exact evidence; a composite consistency rule or trigger ensures the reading and run belong to the same attempt and target.
- Store the effective comparison values used, not only a pointer to mutable rules. Referenced configs are immutable, providing both traceability and reproducibility.
- A finalized run contains exactly eight rows, enforced during finalization.

### `clinical_note`

- Append-only text with author and timestamp.
- Editing is represented by a new correcting note or a separately designed version mechanism; it never changes readings or results.
- Set a documented length limit and reject control/binary content.

### `audit_event`

- Append-only event with nullable order, `actor_type`, textual `actor_id`, action, state fields, and bounded JSON details.
- `actor_type` supports `USER`, `DEVICE`, `INTEGRATION`, and `SYSTEM`.
- Textual actor ID avoids invalid foreign keys across actor types; known internal UUIDs may also have nullable typed columns if querying requires them.
- Audit details must exclude access tokens, credential material, full raw requests, and unnecessary patient identifiers.
- Database permissions deny update/delete to the runtime role.

## Transaction boundaries

### Patient identity verification and testing gates

The hospital adapter compares two submitted identifiers outside any platform database transaction. A short transaction then locks the order, rechecks its source, patient reference, and status, and appends privacy-safe verification metadata and audit outcome. Sample registration, sample verification, and initial/retry attempt creation lock the order and check for a successful, unexpired verification bound to that order, current patient reference, and source before writing. They return `409 IDENTITY_VERIFICATION_REQUIRED` if the check fails. Expiry affects future operations only; existing readings and results remain unchanged.

### Order creation

One transaction locks/inserts the idempotency record, validates source-consistent patient reference, creates the order, and appends the audit event. A unique-key race resolves by reading the winning submission and comparing hashes.

### Attempt start

One transaction locks the order, checks its state and version, validates the sample association and device status, inserts the next attempt number, and moves the order to `IN_PROGRESS`. The partial unique index is the final concurrent-start guard.

### Reader finalization

One transaction inserts or resolves the message key, locks the attempt and order, checks lifecycle/device assignment, creates eight reading rows, creates a processing run and eight results, transitions attempt/order, selects the approved display run, and writes audit events. Any failure rolls back all domain changes; a rejected-message record may be stored in a separate short transaction when safe.

### Cancellation race

Cancellation and finalization lock the same order then active attempt in the same order. The first transaction to commit establishes the valid transition. The loser reloads state and returns conflict; it never overwrites the winner.

## Deletion and retention

- No cascade delete from orders to finalized attempts, readings, runs, results, notes, or audit events.
- Reference/test data can be disabled, not removed, once used.
- Reader raw payload retention should be short and configurable; retain hash and processing metadata longer for idempotency/audit.
- Synthetic mock patients can be reset only in the isolated mock database with an explicit demo reset procedure.
- Retention durations are unresolved and require university/privacy guidance before implementation.

