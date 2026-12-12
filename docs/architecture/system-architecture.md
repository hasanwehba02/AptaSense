# Implemented system architecture

The system is an API-first TypeScript modular monolith backed by a private PostgreSQL schema. It processes synthetic data only and is not clinically validated.

## Context and trust boundaries

```mermaid
flowchart LR
    Doctor[Doctor Dashboard] -->|Bearer JWT| API[Fastify API]
    Operator[Testing Station] -->|Bearer JWT| API
    Admin[Administrator] -->|Bearer JWT| API
    Reader[Synthetic JSON client] -->|Device key| API
    API -->|patient verification| Mock[Separate synthetic mock hospital]
    API -->|least-privilege login| DB[(Private respiratory PostgreSQL schema)]
    Mock --> MockDB[(Separate mock-hospital PostgreSQL)]
    Auth[Local or hosted Supabase Auth JWKS] -->|signed human identity| API
    Cloud[Supabase MCP / Data API] -. not runtime data path .-> DB
```

Browsers and readers never receive database/service-role credentials. Backend role plus integration-source policy authorizes each human request. Device credentials authorize ingestion only. The mock hospital owns demographics; the platform stores an external patient reference.

## Implemented components

```mermaid
flowchart TB
    HTTP[Routes, JSON Schema, OpenAPI] --> Auth[Human/device authentication]
    HTTP --> Orders[Orders + samples]
    HTTP --> Station[Station queue + operational lookups]
    HTTP --> Attempts[Devices + attempts + retries]
    HTTP --> Ingest[Reader ingestion + normalization]
    HTTP --> Processing[Deterministic processing]
    HTTP --> Results[Results + notes + audit + voiding]
    Timeout[Durable timeout worker] --> Attempts
    Orders --> HospitalPort[HospitalPatientDirectory port]
    HospitalPort --> MockAdapter[Mock-hospital HTTP adapter]
    Orders --> Repos[PostgreSQL repositories]
    Station --> Repos
    Attempts --> Repos
    Ingest --> Repos
    Processing --> Repos
    Results --> Repos
    Repos --> DB[(Platform PostgreSQL)]
    MockAdapter --> MockAPI[Mock hospital API]
```

## End-to-end API flow

```mermaid
sequenceDiagram
    actor D as Doctor
    actor O as Operator
    participant A as Backend API
    participant H as Hospital adapter
    participant P as PostgreSQL
    participant R as Reader bridge
    D->>A: POST /v1/orders + idempotency key
    A->>H: Verify external patient reference
    A->>P: Create reference, order, audit atomically
    O->>A: Poll station queue, then load operational order
    A->>P: Source-scoped read without audit mutation
    O->>A: Submit two patient-presented identifiers for order
    A->>H: Verify both identifiers against current patient reference
    A->>P: Recheck order binding, append safe verification metadata
    A-->>O: Verified until expiry, or generic failure
    O->>A: Register and verify sample
    A->>P: Lock order, require current verification, save sample
    O->>A: Create attempt, then start with device
    A->>P: Lock order, require current verification, create attempt
    R->>A: POST /v1/reader/messages
    A->>P: Lock, normalize 8 readings, create run/results, finalize
    A-->>R: 202 accepted (or 200 identical replay)
    D->>A: GET /v1/orders/{id}/results
    A->>P: Load selected run plus immutable history
    A-->>D: Eight targets, warnings, notes, history
```

The Doctor Dashboard can first poll `GET /v1/orders`. The backend applies database-owned role/source authorization, signed filter-bound keyset cursors, and a private no-store response before a doctor follows a returned order ID into the detailed flow above.

The Testing Station polls `GET /v1/station/orders`, then may read its operational order and attempt resources. These read models use the same signed keyset mechanism but a distinct cursor audience, enforce operator/admin role plus source scope, and omit patient references, demographics, clinical results, notes, audit data, and actor IDs. Patient identity verification is a separate operator-authorized write through the hospital adapter. A current success gates sample registration/verification and initial/retry attempt creation; a missing or invalidated success returns `409 IDENTITY_VERIFICATION_REQUIRED`.

## Data relationships

The detailed ER diagram is maintained in [Domain model and PostgreSQL design](data-model.md). Its implemented core is:

```mermaid
erDiagram
    INTEGRATION_SOURCE ||--o{ PATIENT_REFERENCE : owns_reference
    PATIENT_REFERENCE ||--o{ TEST_ORDER : subject_of
    TEST_ORDER ||--o{ PATIENT_IDENTITY_VERIFICATION : verified_for
    PATIENT_REFERENCE ||--o{ PATIENT_IDENTITY_VERIFICATION : bound_to
    TEST_ORDER ||--o{ TEST_SAMPLE : contains
    TEST_ORDER ||--o{ TEST_ATTEMPT : retries_as
    TEST_SAMPLE ||--o{ TEST_ATTEMPT : consumed_by
    DEVICE ||--o{ TEST_ATTEMPT : runs
    DEVICE ||--o{ READER_MESSAGE : sends
    TEST_ATTEMPT ||--o{ READER_MESSAGE : receives
    TEST_ATTEMPT ||--|{ SENSOR_READING : normalizes
    PANEL_TARGET ||--o{ SENSOR_READING : identifies
    TEST_ATTEMPT ||--o{ RESULT_PROCESSING_RUN : interpreted_by
    RESULT_PROCESSING_RUN ||--|{ VIRUS_RESULT : produces
    PANEL_TARGET ||--o{ VIRUS_RESULT : identifies
    TEST_ORDER ||--o{ CLINICAL_NOTE : has
    TEST_ORDER ||--o{ AUDIT_EVENT : records
```

## State machines

```mermaid
stateDiagram-v2
    [*] --> REQUESTED
    REQUESTED --> IN_PROGRESS: create attempt
    REQUESTED --> CANCELLED: cancel
    IN_PROGRESS --> COMPLETED: 8 valid readings
    IN_PROGRESS --> PARTIAL: 1-7 valid readings
    IN_PROGRESS --> FAILED: 0 valid / explicit failure
    IN_PROGRESS --> CANCELLED: cancel wins
    PARTIAL --> IN_PROGRESS: authorized retry
    FAILED --> IN_PROGRESS: authorized retry
    COMPLETED --> CLOSED: close
    PARTIAL --> CLOSED: close
    FAILED --> CLOSED: close
    CANCELLED --> CLOSED: close
```

`latest_outcome` is separate from order `status`, so closure does not erase outcome history.

```mermaid
stateDiagram-v2
    [*] --> CREATED
    CREATED --> RUNNING: assign active device
    CREATED --> CANCELLED: cancel
    RUNNING --> COMPLETED: 8 valid
    RUNNING --> PARTIAL: 1-7 valid
    RUNNING --> FAILED: 0 valid / operator failure
    RUNNING --> TIMED_OUT: durable claim
    RUNNING --> CANCELLED: cancel wins
    COMPLETED --> [*]
    PARTIAL --> [*]
    FAILED --> [*]
    TIMED_OUT --> [*]
    CANCELLED --> [*]
```

Terminal attempts are immutable. Retry creates a new attempt with a new verified sample and next number.

## Reader processing and correction

```mermaid
flowchart TD
    Request[Reader request] --> Limit{At most 64 KiB?}
    Limit -- no --> E413[413]
    Limit -- yes --> Device{Valid active assigned device?}
    Device -- no --> Reject[401/403/409]
    Device -- yes --> Shape{Strict envelope; known unique targets?}
    Shape -- no --> E400[400]
    Shape -- yes --> Hash[Canonical object + SHA-256]
    Hash --> Seen{Device message ID seen?}
    Seen -- same content --> Replay[200 replay]
    Seen -- changed content --> Conflict[409 conflict]
    Seen -- new --> Tx[Transaction + row locks]
    Tx --> Eight[Exactly 8 normalized readings]
    Eight --> Run[Immutable processing run + 8 results]
    Run --> Final[Finalize attempt/order + audit]
    Final --> Accepted[202 accepted]
```

Omitted/null/out-of-range readings remain explicit invalid outcomes. Reprocessing creates a new immutable run. Voiding changes use/display status, not original readings, results, or associations.

## Deployment and current gaps

Runtime needs the backend, a platform PostgreSQL database, and the configured hospital adapter; the timeout worker runs in the backend process. Supabase MCP is administration tooling only. Local reliability verification uses disposable PostgreSQL 16 in Docker; production hosting is not defined here.

The React Doctor and Testing Station frontends, including role-aware worklists and patient-verification workflow, are implemented. Push status delivery, outbound hospital result delivery, a FHIR interface, and direct Wokwi network integration are outside the final delivery scope. The supported demonstration path is authenticated synthetic JSON ingestion.
