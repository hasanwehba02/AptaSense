# Local development

## Requirements

- Node.js 22.12 or newer
- pnpm 10 or newer
- A cloud PostgreSQL database or PostgreSQL 16+ for database integration checks
- Docker Desktop only if you choose the optional local Supabase or mock-hospital helpers
- A PostgreSQL connection URL for readiness and database integration checks

No Supabase MCP connection is needed at application runtime. Do not put real credentials or patient data in the repository.

## Install

```bash
pnpm install --frozen-lockfile
cp .env.example .env
```

Replace the example `DATABASE_URL` with a development credential. Keep `SUPABASE_AUTH_ISSUER` pointed at the verified Auth project. `.env` is ignored by Git.

## Run

```bash
pnpm dev
```

The default address is `http://127.0.0.1:3000`.

```bash
curl http://127.0.0.1:3000/health
curl http://127.0.0.1:3000/ready
curl http://127.0.0.1:3000/openapi.json
```

`/health` reports whether the process is alive. `/ready` reports `503` until PostgreSQL is reachable; it never returns connection details.

## Verify

```bash
pnpm check
```

The command checks formatting, linting, TypeScript types, tests, and the production build.

Database tests skip during the general test command unless `TEST_DATABASE_URL` is set. After applying the migrations to a disposable database:

```bash
TEST_DATABASE_URL='postgresql://...' TEST_DATABASE_ALLOW_WRITES=true pnpm test:database
```

See [Database development and rollback](database.md) for the Supabase CLI workflow, migration order, and destructive rollback warning.

## Build and start

```bash
pnpm build
DATABASE_URL='postgresql://...' pnpm start
```

## Synthetic mock hospital

The mock hospital has its own service, PostgreSQL database, credential, migration, and synthetic seed. Its service accepts any PostgreSQL connection URL; Docker is optional. Cloud database setup is deferred. See [its setup guide](../mock-hospital/README.md).

```bash
cp mock-hospital/.env.example mock-hospital/.env
pnpm mock-db:start
pnpm mock-hospital:dev
```

Protected human routes require a mapped Supabase Auth user. Order creation also requires the synthetic mock-hospital service. See [Orders and samples](orders-and-samples.md) and [Attempts and devices](attempts-and-devices.md). Reader ingestion, processing policy, and frontend work remain approval-gated.
