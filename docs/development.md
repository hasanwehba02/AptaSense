# Local development

## Requirements

- Node.js 22.12+ and pnpm 10+
- PostgreSQL 16+ for database-backed work
- Docker Desktop only for the optional local databases

Never place real patient data or credentials in this repository. Copy `.env.example` to ignored `.env` files and replace placeholders locally.

Set `PAGINATION_CURSOR_SECRET` to at least 32 random bytes. It signs opaque worklist cursors and keys patient registry digests. Keep it backend-only and stable across restarts so returning synthetic patients can still be matched.

## Database connectivity

`DATABASE_URL` may point at local Docker PostgreSQL or a Supabase Cloud session pooler. `DATABASE_SSL_MODE` accepts `disable`, `require`, or `verify-full`; non-loopback hosts must use `verify-full`, while `disable` and `require` are rejected for them. Loopback defaults to `disable`, preserving the local Docker profile. TLS connections verify the certificate chain and hostname, using the database host from `DATABASE_URL` as the SNI server name. Do not include SSL query parameters such as `sslmode` in `DATABASE_URL`; those are rejected so the validated application configuration remains authoritative. `DATABASE_POOL_MAX` accepts 1–5 and defaults to 5.

For Cloud, copy the exact session-pooler string from Dashboard > Connect and use a dedicated `LOGIN` role that inherits only `respiratory_runtime`. Never use `postgres`, a service-role key, or any frontend key as the runtime database credential. Keep the credential in ignored backend environment storage, URL-encode password characters, set `DATABASE_SSL_MODE=verify-full`, and set `DATABASE_POOL_MAX=1` for the session pooler. The Supabase CA must be trusted by the runtime trust store. Fastify continues to verify Supabase Auth through the configured issuer's JWKS.

Local Docker remains supported with the loopback URL and `DATABASE_SSL_MODE=disable`. Database integration tests stay isolated from Cloud by using `TEST_DATABASE_URL` against a disposable local database only.

```bash
pnpm install --frozen-lockfile
cp .env.example .env
pnpm dev
```

The API defaults to `http://127.0.0.1:3000`. `/health` is process liveness, `/ready` checks PostgreSQL without disclosing connection details, and `/openapi.json` serves the live contract.

## Docker-free Cloud development

Keep the dedicated Cloud session-pooler URL and CA PEM outside Git. Before starting Fastify, set `DATABASE_SSL_MODE=verify-full`, `DATABASE_POOL_MAX=1`, the Cloud Auth issuer, and `NODE_EXTRA_CA_CERTS` to the Dashboard-downloaded CA file. Create ignored `web/.env.cloud.local` with only:

```dotenv
VITE_SUPABASE_URL=https://<project-ref>.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=<Dashboard publishable key>
```

Then start the memory mock hospital, Fastify, and Cloud-mode Vite together:

```bash
corepack pnpm dev:cloud
```

The launcher reads shared configuration from ignored `.env`, then loads the protected user-local `~/.config/respiratory-virus-platform/respiratory-backend.env` and adjacent `supabase-prod-ca-2021.crt`; set `RESPIRATORY_CLOUD_ENV_FILE` and `RESPIRATORY_CLOUD_CA_FILE` only to use different protected paths. The Cloud profile must override both database settings and `SUPABASE_AUTH_ISSUER` with the configured Cloud issuer; local Supabase issuers are rejected. The launcher verifies the CA path, strict TLS/pool-one restricted runtime profile, required local files, and ports `3000`, `3001`, and `5173` before starting. It forces `MOCK_HOSPITAL_MODE=memory`; Ctrl+C terminates all child services. `web/.env` remains the ignored local Docker Auth fallback. Never use a secret/service-role key, database credential, or device credential in Vite.

## Verification

```bash
pnpm openapi:export
pnpm docs:check
pnpm check
```

`pnpm check` runs format, lint, TypeScript, unit/API tests, and the production build. Database tests run only when both `TEST_DATABASE_URL` and `TEST_DATABASE_ALLOW_WRITES=true` are set:

```bash
TEST_DATABASE_URL='postgresql://local-disposable-database' \
TEST_DATABASE_ALLOW_WRITES=true pnpm test:database
```

Use only a disposable database. The isolated PostgreSQL 16 Docker procedure and cleanup commands are in [Reliability testing](reliability-testing.md).

## Synthetic demo

The mock hospital defaults to process-local, deterministic synthetic fixtures and never shares tables with the platform. PostgreSQL mode remains available for isolated database testing.

```bash
cp mock-hospital/.env.example mock-hospital/.env
pnpm mock-hospital:dev
```

No Docker or PostgreSQL connection is required in the default `MOCK_HOSPITAL_MODE=memory`. To test the optional PostgreSQL mode, set `MOCK_HOSPITAL_MODE=postgres` and run `pnpm mock-db:start` first.

See [Local synthetic demo](demo.md) for platform setup, authentication prerequisites, and the complete flow. The final demo uses authenticated synthetic JSON import. Live Wokwi networking, ESP32, and physical sensor integration are outside the delivery scope.

## Build

```bash
pnpm build
pnpm start
```
