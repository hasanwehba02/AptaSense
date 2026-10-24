# System architecture

## Scope and guiding rules

V1 is an API-first modular monolith. Modules share one deployable process and one testing-platform PostgreSQL database, but they interact through explicit application interfaces. External hospital and reader concerns sit behind replaceable adapters.

The platform is a research prototype, not a clinical diagnostic system. It accepts synthetic measurements and applies hypothetical simulation thresholds.

## 1. System context

```mermaid
flowchart LR
    Doctor[Doctor] -->|orders tests, reviews results| Platform[Respiratory Testing Platform]
    Operator[Testing operator] -->|registers sample, starts attempt| Platform
    Hospital[Hospital system] <-->|patient verification, orders, future result delivery| Platform
    Mock[Mock hospital service\nsynthetic patients only] <-->|same adapter contract in demo| Platform
    Reader[Wokwi/ESP32 or future reader] -->|authenticated measurement message| Bridge[Reader adapter / local bridge]
    Bridge -->|normalized transport request| Platform
    Admin[Platform administrator] -->|users, devices, configuration| Platform
    Platform --> TestDB[(Testing-platform PostgreSQL)]
    Mock --> MockDB[(Separate mock-hospital PostgreSQL)]
```

Trust boundary: browsers, hospital clients, and readers never receive a Supabase service-role key or database credential. They call backend APIs. The backend enforces authorization and owns all writes.

### Database deployment and access boundary

```mermaid
flowchart LR
    Clients[Browsers / readers / hospital clients] -->|HTTPS only| Backend[Backend API]
    Backend -->|server-side login\nmember of respiratory_runtime| PG[(Supabase PostgreSQL)]
    PG --> Private[respiratory schema\n20 platform tables]
    DataAPI[Supabase Data API\npublic + graphql_public] -. no schema exposure .-> Private
    Anon[anon / authenticated / service_role] -. privileges revoked .-> Private
    MockDB[(Separate mock-hospital database)] -. no cross-database access .-> Private
```

`respiratory_runtime` has explicit select/insert/update grants by table, no hard-delete privilege, and no update privilege on append-only readings, results, notes, or audit events. A separate login role and secret will be provisioned outside migrations before runtime domain access is enabled.

## 2. Container and component architecture

```mermaid
flowchart TB
    subgraph Clients
      DoctorUI[Future doctor UI]
      StationUI[Future station UI]
      HospitalClient[Hospital integration client]
      ReaderClient[Wokwi bridge / reader adapter]
    end

    subgraph ModularMonolith[TypeScript modular monolith]
      API[REST transport + OpenAPI]
      Auth[Authentication + authorization]
      Orders[Test orders]
      Samples[Samples]
      Attempts[Attempt lifecycle]
      Devices[Device registry + credentials]
      Ingestion[Reader ingestion]
      Validation[Sensor validation]
      Results[Result processing + publication]
      Notes[Clinical notes]
      Audit[Audit history]
      HospitalPort[Hospital integration port]
      Persistence[PostgreSQL repositories + unit of work]
      Timeout[Durable timeout recovery job]
    end

    DoctorUI --> API
    StationUI --> API
    HospitalClient --> API
    ReaderClient --> API
    API --> Auth
    API --> Orders
    API --> Samples
    API --> Attempts
    API --> Ingestion
    API --> Results
    API --> Notes
    Orders --> HospitalPort
    Ingestion --> Devices
    Ingestion --> Validation
    Ingestion --> Attempts
    Ingestion --> Results
    Orders --> Audit
    Samples --> Audit
    Attempts --> Audit
    Ingestion --> Audit
    Results --> Audit
    Timeout --> Attempts
    Orders --> Persistence
    Samples --> Persistence
    Attempts --> Persistence
    Devices --> Persistence
    Ingestion --> Persistence
    Results --> Persistence
    Notes --> Persistence
    Audit --> Persistence
    Persistence --> PlatformDB[(Platform PostgreSQL)]
    HospitalPort --> MockAdapter[Mock hospital HTTP adapter]
    HospitalPort -. future .-> FHIRAdapter[Future hospital/FHIR adapter]
    MockAdapter --> MockService[Separate mock hospital service]
    MockService --> MockDB[(Mock hospital database)]
```

## 3. Doctor-to-result sequence

Order creation, patient verification, idempotency, sample registration, cancellation, and closure are implemented through Chunk 5. Attempt and result steps remain planned.

```mermaid
sequenceDiagram
    actor D as Doctor
    participant API as Backend API
    participant H as Hospital adapter
    participant DB as Platform DB
    actor O as Test operator
    participant R as Reader adapter

    D->>API: Create order + idempotency key
    API->>API: Authenticate and authorize source access
    API->>H: Verify external patient reference
    H-->>API: Synthetic/remote patient exists
    API->>DB: Transaction: deduplicate + create patient reference/order/audit
    API-->>D: Order accepted
    O->>API: Register sample and start attempt
    API->>DB: Transaction: validate sample + create sole active attempt
    API-->>O: Attempt ID and deadline
    R->>API: Authenticated message ID + 8 channel payload
    API->>DB: Lock attempt and message key
    API->>API: Validate device, payload, range, duplicates, lifecycle
    API->>DB: Atomic message/readings/run/results/finalization/audit
    API-->>R: Accepted or idempotent replay response
    D->>API: Get order result
    API->>API: Authorize doctor and source access
    API->>DB: Load display run, 8 results, validity, history
    API-->>D: Result with limitations and warnings
```

## 4. Order state machine

`latest_outcome` remains separate from workflow `status`, so closing an order does not erase whether its latest accepted attempt was complete, partial, or failed.

```mermaid
stateDiagram-v2
    [*] --> REQUESTED
    REQUESTED --> IN_PROGRESS: active attempt created
    REQUESTED --> CANCELLED: cancel
    IN_PROGRESS --> COMPLETED: accepted attempt has 8 valid channels
    IN_PROGRESS --> PARTIAL: accepted attempt has 1-7 valid channels
    IN_PROGRESS --> FAILED: no usable result / attempt failure
    IN_PROGRESS --> CANCELLED: cancellation wins transaction
    PARTIAL --> IN_PROGRESS: authorized retry
    FAILED --> IN_PROGRESS: authorized retry
    COMPLETED --> CLOSED: close
    PARTIAL --> CLOSED: close with acknowledgement
    FAILED --> CLOSED: close with acknowledgement
    CANCELLED --> CLOSED: administrative close
    CLOSED --> [*]
```

The transition from a non-success result state back to `IN_PROGRESS` preserves prior attempts and processing runs. `COMPLETED` is not retryable through the Chunk 6 API. `CLOSED` is terminal.

## 5. Attempt state machine

```mermaid
stateDiagram-v2
    [*] --> CREATED
    CREATED --> RUNNING: operator starts + device assigned
    CREATED --> CANCELLED: order/attempt cancelled
    RUNNING --> COMPLETED: 8 valid normalized channels
    RUNNING --> PARTIAL: 1-7 valid normalized channels
    RUNNING --> FAILED: 0 valid channels or operational failure
    RUNNING --> TIMED_OUT: durable deadline claimed
    RUNNING --> CANCELLED: cancellation wins transaction
    COMPLETED --> [*]
    PARTIAL --> [*]
    FAILED --> [*]
    TIMED_OUT --> [*]
    CANCELLED --> [*]
```

All terminal states are immutable. Retry means a new row with the next attempt number.

## 6. Reader message processing

```mermaid
flowchart TD
    Receive[Receive request] --> Size{Within byte limit?}
    Size -- no --> Reject413[Reject 413 + audit metadata]
    Size -- yes --> Auth{Device credential valid?}
    Auth -- no --> Reject401[Reject 401/403 + security audit]
    Auth -- yes --> Parse{Strict JSON/schema valid?}
    Parse -- no --> Reject400[Reject 400 + audit]
    Parse -- yes --> Hash[Canonicalize payload and compute hash]
    Hash --> Existing{Message ID exists for device?}
    Existing -- same hash --> Replay[Return stored outcome; no duplicate domain writes]
    Existing -- different hash --> Conflict[Reject 409 + audit]
    Existing -- no --> Tx[Begin transaction; lock attempt/order]
    Tx --> Lifecycle{Attempt running, order eligible, device assigned?}
    Lifecycle -- no --> Late[Store rejected message metadata + audit; no result change]
    Lifecycle -- yes --> Normalize[Create exactly 8 channel outcomes]
    Normalize --> Process[Create immutable processing run + 8 results]
    Process --> Finalize[Finalize attempt and order atomically]
    Finalize --> Commit[Commit + return accepted]
```

The service should stream or cap request bodies before JSON parsing. Raw payload retention is bounded and must exclude secrets.

## 7. Failure and retry flow

```mermaid
flowchart TD
    Run[Running attempt] --> Event{Outcome}
    Event -- 8 valid --> Complete[COMPLETED]
    Event -- 1-7 valid --> Partial[PARTIAL]
    Event -- 0 valid / operational fault --> Failed[FAILED]
    Event -- deadline --> Timeout[TIMED_OUT]
    Event -- cancellation wins --> Cancelled[CANCELLED]
    Complete --> CloseOrKeep[Close or retain outcome]
    Partial --> Review{Doctor/admin reason?}
    Failed --> Review
    Timeout --> Review
    Cancelled --> Stop[No normal publication]
    Review -- no --> CloseOrKeep[Close or retain outcome]
    Review -- yes --> Replacement[Register new verified sample/cartridge]
    Replacement --> NewAttempt
    NewAttempt --> Run
    Late[Late old-attempt message] --> Preserve[Record rejection; never update new attempt]
```

## 8. Module dependency graph

```mermaid
flowchart LR
    Transport[Transport] --> Application[Application use cases]
    Application --> Authz[Authorization policies]
    Application --> Orders[Orders domain]
    Application --> Samples[Samples domain]
    Application --> Attempts[Attempts domain]
    Application --> Ingestion[Ingestion domain]
    Application --> Processing[Processing domain]
    Application --> Audit[Audit port]
    Orders --> HospitalPort[Hospital port]
    Ingestion --> DevicePort[Device credential port]
    Ingestion --> Attempts
    Ingestion --> Processing
    Orders --> PersistencePorts[Repository + transaction ports]
    Samples --> PersistencePorts
    Attempts --> PersistencePorts
    Processing --> PersistencePorts
    Adapters[PostgreSQL / mock hospital / reader adapters] --> PersistencePorts
    Adapters --> HospitalPort
    Adapters --> DevicePort
```

Dependency rule: domain and application modules do not import HTTP, Supabase MCP, Wokwi, or mock-hospital database details. Adapter modules depend inward on ports.

## 8.1 Authentication boundaries

```mermaid
flowchart LR
    Human[Doctor / operator / admin] -->|Bearer Supabase JWT| HumanVerifier[Issuer + audience + signature + expiry]
    HumanVerifier --> UserMap[app_user subject mapping]
    UserMap --> HumanPolicy[Backend role + source policy]
    Device[Reader device] -->|Device key| DeviceVerifier[Prefix lookup + Argon2id verify]
    DeviceVerifier --> DevicePolicy[Active device + credential lifecycle]
    Integration[Hospital client] -->|Integration credential| IntegrationPort[Credential verifier port]
    IntegrationPort --> IntegrationPolicy[Source + scope policy]
    HumanPolicy --> ProtectedAPI[Protected APIs]
    DevicePolicy --> IngestionAPI[Future ingestion API]
    IntegrationPolicy --> IntegrationAPI[Future integration API]
```

Authentication schemes cannot substitute for each other. Human authorization data comes from platform tables, not user-editable JWT metadata. Device plaintext secrets are returned once and only Argon2id hashes are stored. See [Authentication and authorization](../authentication.md).

## 9. Hospital integration boundary

```mermaid
flowchart LR
    Core[Order application service] --> Port[HospitalPatientDirectory port]
    Port --> Verify[verifyPatient externalPatientId]
    MockAdapter[HttpMockHospitalAdapter] -. implements .-> Port
    FutureAdapter[FHIR/custom adapter] -. implements .-> Port
    MockAdapter --> MockAPI[Mock hospital HTTP API\nGET patient verification]
    FutureAdapter --> HospitalAPI[Hospital-controlled API]
    MockAPI --> MockDB[(Synthetic patient database)]
    Core --> PlatformDB[(Patient reference only)]
```

No foreign key, cross-database query, shared table, or patient-record ownership crosses this boundary.

Implemented Chunk 3 contract:

- `HospitalPatientDirectory.verifyPatient(externalPatientId)` returns `verified`, `not_found`, or `unavailable`.
- The HTTP adapter maps timeout separately from other upstream failures.
- The mock endpoint is `GET /v1/patients/{externalPatientId}/verification`.
- The mock runtime role can only read `mock_hospital.patient`.
- Platform and mock roles cannot use each other's schemas.

## 10. Deployment view

```mermaid
flowchart TB
    Browser[Future role-based browser clients] -->|HTTPS human token| API[Backend service]
    Hospital[Hospital client] -->|HTTPS integration credential| API
    Reader[Reader bridge] -->|HTTPS device credential| API
    API -->|least-privilege TLS connection| Supabase[(Supabase PostgreSQL)]
    API -->|HTTPS through adapter| Mock[Demo-only mock hospital service]
    Mock -->|separate role/database| MockDB[(Mock PostgreSQL database)]
    AuthProvider[Supabase Auth proposed for humans] -->|signed token/JWKS| API
    Scheduler[Single durable timeout worker in backend deployment] --> API
```

MCP is absent from runtime. During development, Supabase MCP may inspect or administer the explicitly verified development project, but migrations remain version-controlled SQL.

## Proposed source layout

Chunk 1 created only `src/api` equivalents at the root (`app.ts`), `src/config`, and `src/platform`. Domain module folders remain deferred until their owning chunks.

```text
src/
  api/                    REST routes, schemas, error mapping, OpenAPI
  auth/                   identity verification and authorization policies
  modules/
    integrations/         integration sources and hospital port
    orders/               order use cases and lifecycle
    samples/              specimen registration and verification
    attempts/             attempt lifecycle and durable deadlines
    devices/              device registry and credentials
    ingestion/            reader messages and normalization
    processing/           configs, runs, interpretations, publication
    notes/                clinical notes
    audit/                append-only audit events
  adapters/
    persistence/          PostgreSQL repositories and transactions
    hospital/mock/        mock hospital HTTP adapter
    reader/               transport-specific bridge helpers
  jobs/                   restart-safe timeout recovery
  config/                 validated server-side environment
tests/
  unit/
  integration/
  contract/
migrations/               version-controlled SQL, added in Chunk 2
mock-hospital/             separate demo service, added in Chunk 3
docs/
```

Folders group business ownership first. No generic `utils`, shared dumping ground, CQRS layer, message bus, or microservice split is proposed.

## Proposed technology choices

- Node.js 22.12 or newer with TypeScript: requested language and supported runtime baseline.
- pnpm with an exact lockfile: deterministic installation and explicit dependency build policy.
- Fastify 5: small HTTP core, schema-based validation, and OpenAPI support without a large application framework.
- PostgreSQL through `pg`: direct access keeps transactions and database constraints visible.
- Version-controlled SQL migrations through the official Supabase CLI for the platform and plain `psql` for the isolated mock database.
- Node's built-in test runner through `tsx`: avoids a separate test framework while retaining TypeScript tests. Real-PostgreSQL integration tests begin in Chunk 2.
- Docker Compose: local platform and mock-hospital databases only; production remains Supabase-hosted PostgreSQL.

Chunk 1 pins exact package versions. Review upgrades deliberately; do not accept same-day releases merely because they are latest.

