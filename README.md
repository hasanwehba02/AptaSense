# AptaSense

A research and teaching prototype for a synthetic eight-target respiratory-virus testing workflow. It provides role-aware order management, a source-scoped testing station, synthetic JSON reader ingestion, deterministic result processing, and an authenticated web interface.

The platform models operational software around a testing workflow; it does **not** perform biological detection. All patients, signals, targets, thresholds, and outcomes are synthetic.

## Why this project exists

Laboratory-style workflows need clear handoffs between clinicians, operators, devices, and result review. This project explores those software boundaries: authenticated orders, sample and attempt state, device-scoped ingestion, immutable result history, and auditability—without handling real patient data or making diagnostic claims.

## Features by role

| Role | Implemented capabilities |
| --- | --- |
| Admin | Create and review orders within assigned sources; access Testing Station; audit access; device management; processing approval, reprocessing, and result voiding where authorized. |
| Doctor | Register or find a patient; see test history within the selected branch; open details and results for their own tests; share handoff notes with Testing Station; cancel, close, retry, reprocess, or void only their own authorized orders. |
| Test Operator | View and process all eligible orders in assigned sources; verify synthetic patient identity; register and verify samples; create, start, fail, or cancel attempts. |

Reader devices authenticate separately and submit simulated channel readings. They do not have human-user permissions.

## Architecture and stack

```mermaid
flowchart LR
  Web[React + Vite web client] -->|Supabase access token| API[Fastify API]
  Auth[Supabase Auth] -->|JWKS verification| API
  API --> DB[(Private PostgreSQL respiratory schema)]
  API --> Hospital[Mock hospital service<br/>synthetic patients only]
  Reader[Synthetic JSON client] -->|Device credential| API
  API --> Results[Deterministic synthetic processing<br/>and result history]
```

- **Backend:** TypeScript, Fastify, PostgreSQL (`pg`), JOSE token verification
- **Frontend:** React, React Router, TanStack Query, Vite, Supabase JS
- **Local services:** optional Supabase CLI/PostgreSQL 17; the mock hospital defaults to in-memory synthetic fixtures
- **Quality tools:** Node test runner, Vitest, Biome, TypeScript, OpenAPI export

The API is the authorization boundary. Application tables live in the private `respiratory` schema; browser clients do not connect to them directly.

## End-to-end workflow

1. In the Doctor workspace, choose **New test** and select **Synthetic Mock Hospital**. For the demo, use TC `00000000001` and birth date `1990-01-01`.
2. Select **Find or register patient**. AptaSense assigns an identifier on the first visit and displays the existing identifier and branch test history on return visits. **Create test** assigns the next test ID, such as `T-0004`.
3. Open the test from **Station queue**. Verify the TC number, birth date, and AptaSense patient identifier, then register and verify the sample. The queue shows completed tests by default and offers an **Active queue** filter.
4. Create and start an attempt on the configured demo reader. Submit synthetic JSON through the existing reader API. Follow the [demo runbook](docs/demo.md) for the submission and result review.
5. Open the result in the Doctor workspace. The latest panel appears first, with notes and test activity below. To send a note to the operator, select **Share with Testing Station** before saving it.

An Admin can use **Switch workspace** to demonstrate both workflows. Doctors can open test details and results for their own authorized orders. Admins can open them across their assigned sources.

## Getting started

For an already configured Supabase Cloud demo, run the following from the repository root and open [AptaSense](http://localhost:5173).

```bash
corepack pnpm install --frozen-lockfile
corepack pnpm --dir web install --ignore-workspace --frozen-lockfile
corepack pnpm dev:cloud
```

First-time setup is covered below. Press `Ctrl+C` in the launcher terminal to stop all three services.

### Prerequisites

- Node.js 22.12+ and Corepack
- The pnpm version pinned in `package.json`, selected by Corepack
- Docker Desktop only for optional local Supabase and mock-hospital database workflows
- PostgreSQL 16+ only when using an external local test database for integration tests

### Install and configure

On a fresh checkout, create the local configuration files from the templates.

```bash
corepack pnpm install --frozen-lockfile
cp .env.example .env
cp web/.env.example web/.env
cp mock-hospital/.env.example mock-hospital/.env
```

Replace template placeholders only in ignored local `.env` files. Never commit credentials, device keys, database URLs, access tokens, or patient data.

| File | Important settings |
| --- | --- |
| `.env` | `DATABASE_URL`, `DATABASE_SSL_MODE`, `DATABASE_POOL_MAX`, `SUPABASE_AUTH_ISSUER`, `PAGINATION_CURSOR_SECRET`, mock-hospital URL/source, CORS origins |
| `web/.env` | `VITE_API_BASE_URL`, `VITE_SUPABASE_URL`, publishable Supabase key, optional local simulator device ID |
| `web/.env.cloud.local` | Ignored Cloud Auth URL and publishable key; loaded only by Vite `--mode cloud` |
| `mock-hospital/.env` | Memory/PostgreSQL mode, optional isolated database URL, host, and port |

`PAGINATION_CURSOR_SECRET` must be at least 32 bytes. Keep it stable for the database because it also keys patient-registry matching.

`DATABASE_SSL_MODE` accepts `disable`, `require`, or `verify-full`. Non-loopback database hosts require `verify-full`; `disable` and `require` are rejected for them. Loopback Docker profiles keep the non-TLS default. TLS modes verify the certificate chain and database hostname using the URL host as the SNI server name. `DATABASE_URL` must not contain SSL query parameters such as `sslmode`; application configuration is authoritative. `DATABASE_POOL_MAX` accepts 1–5 and defaults to 5.

For Supabase Cloud, copy the session-pooler connection string from the Cloud dashboard and use a dedicated backend login that inherits only `respiratory_runtime`; never use `postgres`, a service-role key, or a frontend key at runtime. Set `DATABASE_SSL_MODE=verify-full` and `DATABASE_POOL_MAX=1` for the session pooler, keep the URL in ignored `.env` storage, URL-encode password characters, and do not append SSL parameters. The Supabase CA must be trusted by the runtime. Supabase Auth verification continues through the configured issuer's JWKS.

### Local database and Auth setup

Start the local Supabase stack, then apply migrations to its local database:

```bash
corepack pnpm db:start
corepack pnpm db:reset
corepack pnpm db:test
```

`db:reset` resets the **local** Supabase database; do not use it for data that must be preserved. Local migrations include `20261024090000_add_doctor_order_isolation.sql`, which adds creator ownership and owner-scoped idempotency for Doctor orders.

Create visibly synthetic local Auth users, then map their Auth UUIDs with the guarded local provisioning command:

```bash
LOCAL_PROVISION_CONFIRM=WRITE_SYNTHETIC_LOCAL_DATA \
corepack pnpm provision:local-identity -- \
  --subject <local-auth-user-uuid> \
  --role DOCTOR \
  --source MOCK_HOSPITAL_DEMO \
  --display-name "Synthetic Doctor"
```

Use `TEST_OPERATOR` or `ADMIN` for the other roles. The command maps an existing local Auth subject; it does not create an Auth account. See [authentication details](docs/authentication.md).

### Run locally

In separate terminals:

```bash
corepack pnpm mock-hospital:dev
corepack pnpm dev
corepack pnpm --dir web dev
```

The mock hospital starts in `memory` mode by default and needs neither Docker nor PostgreSQL. For optional PostgreSQL-backed mock-hospital testing, set `MOCK_HOSPITAL_MODE=postgres` and run `corepack pnpm mock-db:start` first.

The API defaults to `http://127.0.0.1:3000`; its health and readiness endpoints are `/health` and `/ready`. The web client defaults to Vite's local development server.

### Docker-free Supabase Cloud development

1. Apply the ordered files in `supabase/migrations/` to your development database, including `20261127090000_add_patient_registry_and_test_numbers.sql`. It numbers existing tests and makes IDs automatic for new tests. Use the [Cloud migration guide](docs/plans/SUPABASE_CLOUD_MIGRATION.md) for a first-time Cloud database setup.
2. Put `DATABASE_URL` for the dedicated session-pooler login, `DATABASE_SSL_MODE=verify-full`, `DATABASE_POOL_MAX=1`, and `SUPABASE_AUTH_ISSUER=https://<project-ref>.supabase.co/auth/v1` in the protected Cloud profile described below. Put the Supabase CA PEM beside it.
3. Create ignored `web/.env.cloud.local` with `VITE_SUPABASE_URL`, the corresponding `VITE_SUPABASE_PUBLISHABLE_KEY`, and `VITE_API_BASE_URL=http://127.0.0.1:3000`. Set `VITE_LOCAL_SIMULATOR_DEVICE_ID` if you have an active demo reader configured. Keep database credentials and service keys server-side.
4. Create or invite a demo user in Supabase Auth and confirm their email. Map their Auth UUID to an active AptaSense account with a role and access to `MOCK_HOSPITAL_DEMO`. Use the [Cloud account procedure](docs/agent-handoff.md#synthetic-cloud-auth-provisioning-plan--ready-for-separate-approval). The local provisioning CLI is for local Supabase only.

Run the complete Docker-free environment with:

```bash
corepack pnpm dev:cloud
```

The launcher reads shared non-database settings from ignored `.env`, then overrides database settings **and `SUPABASE_AUTH_ISSUER`** with the protected user-local `~/.config/respiratory-virus-platform/respiratory-backend.env` and adjacent `supabase-prod-ca-2021.crt`. The profile must use the configured Cloud Auth issuer; local Supabase issuers are rejected. Override those paths with `RESPIRATORY_CLOUD_ENV_FILE` and `RESPIRATORY_CLOUD_CA_FILE` when needed. It validates the restricted `respiratory_backend` Cloud profile and ports `3000`, `3001`, and `5173`, then starts Fastify, the memory mock hospital, and Cloud-mode Vite. Use Ctrl+C to stop all three. Docker remains optional for local Supabase exploration and disposable integration tests only.

### Test and build

```bash
# Backend
corepack pnpm lint
corepack pnpm typecheck
corepack pnpm test
corepack pnpm build

# Frontend
corepack pnpm --dir web lint
corepack pnpm --dir web typecheck
corepack pnpm --dir web test
corepack pnpm --dir web build

# PostgreSQL integration tests — local test database only
TEST_DATABASE_URL='postgresql://local-test-database' \
TEST_DATABASE_ALLOW_WRITES=true \
corepack pnpm test:database
```

Additional useful commands: `corepack pnpm openapi:export`, `corepack pnpm docs:check`, `corepack pnpm mock-db:stop`, and `corepack pnpm db:stop`.

## Security and access control

- Human tokens are verified against Supabase Auth signing keys, issuer, audience, expiry, and subject.
- Roles and source memberships come from backend-controlled records, never JWT user metadata.
- Doctors require both source membership and `ordered_by_user_id` ownership. Cross-Doctor direct resource access returns `404` to avoid revealing existence. Legacy orders without a resolvable owner are inaccessible to ordinary Doctors.
- Test Operators remain source-scoped and can process orders from different Doctors in their assigned sources.
- Admins retain assigned-source access without the Doctor creator restriction. Global device-management permissions are Admin-only.
- Device credentials are distinct from human credentials. Only device-authenticated requests may ingest reader payloads.
- Request logs redact credential-like fields. Browser configuration may contain a Supabase publishable key, never a service-role key or database credential.

## Current implementation status

### Implemented and covered by automated tests

- Order, sample, attempt, device, reader-ingestion, processing, result, note, audit, and timeout workflows
- Local Supabase Auth integration and guarded synthetic identity provisioning
- Doctor creator-only order isolation, including list filters, pagination, direct lookup, results, mutations, legacy-owner handling, and idempotency-key isolation
- Patient registration and lookup, branch-scoped test history, and sequential test IDs
- Source-scoped Testing Station queue with completed-test history and shared handoff notes
- React Doctor and Testing Station routes, authenticated workspaces, and responsive styling
- Local browser acceptance for sign-in, Doctor, and Testing Station flows at desktop and tablet widths

### Historical local verification

- PostgreSQL integration suite: 37 passed, 0 failed against local Supabase PostgreSQL after applying migrations.
- Frontend typecheck, lint, tests, and production build pass; sign-in, Doctor, and Testing Station flows were reviewed at desktop and tablet widths.

See the [final readiness checklist](docs/plans/DEMO_READINESS.md) for the evidence to collect from the delivery commit.

### Outside the final academic delivery scope

- Clinical validation, real patient data, diagnostic use, and production deployment
- Live Wokwi networking, ESP32 and physical sensor integration, real laboratory hardware, aptamer assays, and biological detection
- A production hospital integration credential lifecycle and real external hospital contract

## Repository structure

```text
src/                 Fastify API, domain services, adapters, and mock hospital
web/                 React/Vite client
supabase/migrations/ PostgreSQL schema migrations
tests/               Unit, API, database, ingestion, and mock-hospital tests
mock-hospital/       Isolated synthetic patient database configuration and fixtures
docs/                Architecture, API, operational, and demo documentation
scripts/             OpenAPI export and local identity provisioning
```

## Development notes

- `supabase/migrations/` is the schema source of truth. Apply migrations in filename order.
- The configured demo source is `MOCK_HOSPITAL_DEMO`. Use the TC and birth date above for new tests. The existing `SYNTH-0001` through `SYNTH-0003` fixtures support legacy demo orders.
- The registry checks identity details against AptaSense records. It stores keyed digests for matching and uses no external identity lookup.
- Reader payloads use eight fixed target codes and synthetic numeric values from 0 to 100. Processing outputs are deterministic simulation results, not clinical measurements.
- Run database tests only against local, isolated test data. Some concurrency tests write synthetic fixtures; never target a hosted or production database.

## Academic project disclaimer

This repository is an academic/research software prototype. It is not medical software, a diagnostic device, or a substitute for clinical judgment. Do not use it with real patient information, specimens, laboratory hardware, treatment decisions, or clinical reporting.
