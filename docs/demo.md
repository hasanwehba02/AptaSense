# Local synthetic demo

This demo uses only `SYNTH-0001`, `SYNTH-0002`, or `SYNTH-0003` and synthetic 0–100 reader signals. It is not a clinical demonstration.

## Reproducible automated demo

After applying all ordered `supabase/migrations/*.sql` files to a disposable PostgreSQL database, the supported no-cloud demonstration is:

```bash
TEST_DATABASE_URL='postgresql://local-disposable-database' \
TEST_DATABASE_ALLOW_WRITES=true \
pnpm test:database
```

`tests/database/end-to-end.test.ts` executes the complete synthetic doctor → operator → reader → processing → doctor-result workflow with real PostgreSQL transactions. It also verifies bounded connection failure and recovery.

## Services

1. Install dependencies and create ignored local environment files:

   ```bash
   pnpm install --frozen-lockfile
   cp .env.example .env
   cp mock-hospital/.env.example mock-hospital/.env
   ```

2. Put unique disposable local passwords in both files. Start the isolated mock hospital database and service:

   ```bash
   pnpm mock-db:start
   pnpm mock-hospital:dev
   ```

3. Point `DATABASE_URL` at a migrated development-only platform database, then start the API in another terminal:

   ```bash
   pnpm dev
   curl http://127.0.0.1:3000/health
   curl http://127.0.0.1:3000/ready
   ```

The platform migrations are the ordered files in `supabase/migrations/`. For a fully local login flow, start Supabase with `pnpm supabase start`, apply migrations with `pnpm db:reset`, set `SUPABASE_AUTH_ISSUER=http://127.0.0.1:54321/auth/v1`, and create two visibly synthetic login-capable users in local Studio. Copy their UUID subjects and run the two `pnpm provision:local-identity` commands in [Authentication and authorization](authentication.md). The command requires explicit local-write confirmation and never creates cloud Auth users.

## Demonstration flow

Use the exact requests in [Frontend API handoff](frontend-api-handoff.md): doctor creates an order for `SYNTH-0001`; operator polls `/v1/station/orders` and loads `/v1/station/orders/{orderId}`; operator submits the synthetic patient identifier `SYNTH-0001` and date of birth `1990-01-01` to `/v1/orders/{orderId}/patient-identity-verifications`; operator registers and verifies a new synthetic sample; operator creates and starts an attempt using an administrator-created simulator device; the operator may poll `/v1/station/attempts/{attemptId}`; the simulator sends JSON to `/v1/reader/messages`; doctor polls `/v1/orders/{orderId}/results`. Verify again if the 15-minute validity period ends before any gated operation or retry creation.

The station reads deliberately omit the patient reference. The order UUID routes the verification request but does not prove patient identity. The mock hospital checks both submitted synthetic identifiers. The API returns no expected identifiers or demographics; an unsuccessful check does not unlock sample or attempt creation.

Do not commit tokens, device credentials, database URLs, `.env` files, or response captures containing credentials. The device key is returned only once. Stop the mock database with `pnpm mock-db:stop`; `pnpm mock-db:reset` destroys only its named local Docker volume and reloads the three synthetic fixtures.
