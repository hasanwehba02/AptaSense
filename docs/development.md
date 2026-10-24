# Local development

## Requirements

- Node.js 22.12+ and pnpm 10+
- PostgreSQL 16+ for database-backed work
- Docker Desktop only for the optional local databases

Never place real patient data or credentials in this repository. Copy `.env.example` to ignored `.env` files and replace placeholders locally.

Set `PAGINATION_CURSOR_SECRET` to at least 32 random bytes. It signs opaque worklist cursors and must remain backend-only; changing it invalidates outstanding cursors safely.

```bash
pnpm install --frozen-lockfile
cp .env.example .env
pnpm dev
```

The API defaults to `http://127.0.0.1:3000`. `/health` is process liveness, `/ready` checks PostgreSQL without disclosing connection details, and `/openapi.json` serves the live contract.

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

The mock hospital has its own database, credential, service, and three synthetic patient fixtures. It never shares tables with the platform.

```bash
cp mock-hospital/.env.example mock-hospital/.env
pnpm mock-db:start
pnpm mock-hospital:dev
```

See [Local synthetic demo](demo.md) for platform setup, authentication prerequisites, and the complete flow. Direct Wokwi networking is optional; the supported primary reader path is authenticated JSON import.

## Build

```bash
pnpm build
pnpm start
```
