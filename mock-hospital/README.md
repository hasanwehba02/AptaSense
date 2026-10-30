# Synthetic mock hospital

This demo service owns synthetic patient records separate from the respiratory testing platform. Never load real patient data.

## Docker-free setup

The default `MOCK_HOSPITAL_MODE=memory` serves the three deterministic synthetic fixtures from process memory. It does not connect to PostgreSQL or require Docker.

```bash
cp mock-hospital/.env.example mock-hospital/.env
```

Start the Docker-free service:

```bash
pnpm mock-hospital:dev
```

## Optional PostgreSQL mode

Set `MOCK_HOSPITAL_MODE=postgres`, replace both example passwords, and keep the runtime password consistent with `MOCK_HOSPITAL_RUNTIME_PASSWORD`. `MOCK_HOSPITAL_DATABASE_URL` may point to a separate local or cloud PostgreSQL database. Docker Compose is an optional local helper.

```bash
pnpm mock-db:start
pnpm mock-hospital:dev
```

The service listens on `127.0.0.1:3001` by default. The database listens on `127.0.0.1:55433`; it is not exposed on other network interfaces.

## Contract

```http
GET /v1/patients/{externalPatientId}/verification
```

- `200`: active synthetic patient record.
- `404 PATIENT_NOT_FOUND`: unknown or inactive ID.
- `503 HOSPITAL_UNAVAILABLE`: configured repository unavailable.
- `400`: invalid mock-patient ID format.

Seed IDs are `SYNTH-0001`, `SYNTH-0002`, and `SYNTH-0003`. Responses always include `"synthetic": true`.

The platform uses `HospitalPatientDirectory`, not mock database tables. `HttpMockHospitalAdapter` maps HTTP success, not-found, timeout, malformed response, and upstream failure into that port.

## Reset

```bash
pnpm mock-db:reset
```

**Warning:** This deletes the local Docker volume and all mock-hospital rows, then recreates only the three synthetic fixtures. Never point this command at a real or shared database.

Stop without deleting data:

```bash
pnpm mock-db:stop
```

## Database roles

- `postgres`: local container owner used only for initialization.
- `mock_hospital_runtime`: `NOLOGIN` group with schema usage and patient-table `SELECT` only.
- `mock_hospital_app`: runtime login created by the container initialization script and granted the group role.

Platform credentials receive no access to the mock schema. Mock credentials receive no access to the platform schema. No cross-database query exists.
