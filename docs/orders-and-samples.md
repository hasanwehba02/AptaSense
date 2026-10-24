# Orders and samples

Chunk 5 implements the first protected workflow APIs. All endpoints are backend routes; clients never access platform tables directly.

## Endpoints

- `POST /v1/orders` creates an order. It requires a human Bearer token and `Idempotency-Key` header.
- `GET /v1/orders` returns a source-authorized doctor worklist with status/date filters and opaque keyset pagination.
- `GET /v1/orders/{orderId}` returns an authorized order and its samples.
- `POST /v1/orders/{orderId}/samples` registers a nasal-swab sample.
- `POST /v1/orders/{orderId}/samples/{sampleId}/verify` verifies a registered sample.
- `POST /v1/orders/{orderId}/cancel` cancels an eligible order and any active attempt.
- `POST /v1/orders/{orderId}/close` closes a completed, partial, failed, or cancelled order.

Order creation accepts `sourceCode`, `externalPatientId`, optional `externalOrderId`, and optional `priority`. The only configured demo source is `MOCK_HOSPITAL_DEMO`.

```mermaid
sequenceDiagram
    actor Doctor
    participant API as Backend API
    participant Auth as Auth + source policy
    participant Hospital as Hospital patient directory
    participant DB as Platform PostgreSQL

    Doctor->>API: Create order + idempotency key
    API->>Auth: Verify JWT, role, and source
    API->>DB: Check committed submission key
    alt identical replay
        DB-->>API: Existing order
        API-->>Doctor: 200 original order
    else new request
        API->>Hospital: Verify external patient ID
        Hospital-->>API: Verified synthetic reference
        API->>DB: Lock key; create reference, order, submission, audit
        API-->>Doctor: 201 created order
    end
```

## Safety and consistency

The backend resolves the source, checks role and source access, and verifies the synthetic patient through `HospitalPatientDirectory` before writing an order. It stores only the source and external patient identifier. Mock demographics remain in the separate hospital service.

Idempotency is scoped to `(integration source, idempotency key)`. A canonical server-built request hash detects changed key reuse. PostgreSQL advisory transaction locks serialize concurrent requests for the same key. Identical replays return the original order and do not repeat patient verification after the first committed request.

Order, submission, patient reference, and creation audit writes commit in one transaction. Sample registration and verification also write their audit event in the same transaction. Sample codes are unique per integration source.

Cancellation locks the order before changing active attempts and the order. Closing preserves `latest_outcome`; it changes workflow status only. Repeated cancellation, closure, and sample verification return the existing state without duplicate audit events.

## Authorization

- `DOCTOR`: create, list, read, cancel, and close orders for assigned sources.
- `TEST_OPERATOR`: register and verify samples for assigned sources.
- `ADMIN`: read, cancel, close, register, and verify for assigned sources.

Unauthorized lookup returns `404` to avoid confirming another source's order. Other forbidden operations return `403` and write a safe security audit event.

The synthetic prototype worklist is source-wide: doctors and administrators can list all orders in their explicitly assigned integration sources, not only orders they created. The SQL query always constrains source IDs loaded from backend identity tables; `sourceCode` is only a narrowing filter. JWT metadata and client filters never grant access. Source membership alone is not a production hospital authorization model; care-team or organizational policy remains required before real-patient use.

Worklist pagination is deterministic by `(ordered_at DESC, id DESC)`. Its HMAC-signed opaque cursor is bound to the user, backend roles, source assignments, and applied filters. Invalid or incompatible cursors return `400 INVALID_CURSOR`. Responses use `Cache-Control: private, no-store`.

## Current limits

- No user-provisioning API exists. A Supabase Auth subject must be mapped to `app_user`, roles, and source access by an administrator before live API use.
- No integration-client order endpoint exists. External requesters remain deferred until a real hospital contract is approved.
- Attempt creation and retry policy are implemented in Chunk 6; see [Attempts and devices](attempts-and-devices.md).
- PostgreSQL race tests pass against disposable local PostgreSQL 16; see [Reliability testing](reliability-testing.md).
