# Database development and rollback

Chunk 2 uses PostgreSQL migrations as the source of truth. Supabase MCP was used only to apply and inspect those migrations; the application never depends on MCP at runtime.

## Verified development project

- Project: `respiratory-virus-platform`
- Project reference: `flpnmawomtpyvzjjmxoq`
- Region: `eu-west-1`
- PostgreSQL: 17

Never run platform migrations against another project reference.

## Schema boundary

Platform tables live in the private `respiratory` schema. The Supabase Data API exposes only `public` and `graphql_public`; `public` contains no application tables. Privileges on `respiratory` are revoked from `PUBLIC`, `anon`, `authenticated`, and `service_role`.

`respiratory_runtime` is a `NOLOGIN` group role with explicit table grants and no delete privilege. A deployer must create a separate login role, grant it membership, and store its password outside source control before a runtime connection uses these tables. No runtime credential is created or stored by these migrations.

RLS is deliberately not the current authorization boundary: the backend is the only application caller and authorizes users before SQL access. A generic table inspection warning recommends enabling RLS on all 20 tables. Do not enable it without defining policies and testing the runtime connection; doing so without policies would block the runtime. Revisit this before exposing `respiratory` through the Data API or allowing direct client access. Supabase's project-level security advisor currently reports no findings because the schema is private and its client-role privileges are revoked.

## Migration order

1. `20261013143250_initial_platform_schema.sql` — private schema, 20 platform tables, integrity constraints, least-privilege group role, append-only protections, and eight panel targets.
2. `20261013143419_add_foreign_key_indexes.sql` — covering indexes for foreign keys reported by the Supabase performance advisor.
3. `20261017135638_add_mock_hospital_source.sql` — active synthetic integration-source configuration used by the mock adapter.
4. `20261017140958_protect_terminal_attempts.sql` — immutable terminal attempt history.
5. `20261017142934_protect_attempt_transitions.sql` — database-enforced attempt transition graph.
6. `20261017143442_add_reader_payload_retention.sql` — optional raw reader payload expiry metadata and cleanup index.
7. `20261017202612_add_deterministic_processing.sql` — simulation-only processing configuration, exact-eight-result checks, and display-run integrity.
8. `20261017212030_add_order_worklist_indexes.sql` — two additive doctor-worklist indexes.

The eight target rows are reference data required by the schema. The seeded threshold configuration is explicitly simulation-only and has no clinical validity. No patient data is present.

## Local Supabase workflow

Docker Desktop must be running:

```bash
pnpm db:start
pnpm db:reset
pnpm db:test
pnpm db:stop
```

The local Supabase project uses PostgreSQL 17 and applies files from `supabase/migrations` in filename order.

The schema integration suite can also run against a disposable PostgreSQL database without the full Supabase stack:

```bash
TEST_DATABASE_URL='postgresql://...' pnpm test:database
```

Never point `TEST_DATABASE_URL` at a database containing data that must be preserved; the tests use transactions but expect the Chunk 2 schema to be present.

Plain PostgreSQL does not provide Supabase's `anon`, `authenticated`, and `service_role` roles. Create those three as `NOLOGIN` compatibility roles in a disposable cluster before applying the migrations. A local Supabase stack already supplies them. They receive no access to the private `respiratory` schema.

Chunk 5 race tests commit synthetic fixtures because concurrency requires separate database sessions. Run them only against a disposable database:

```bash
TEST_DATABASE_URL='postgresql://...' TEST_DATABASE_ALLOW_WRITES=true pnpm test:database
```

## Rollback procedure

Rollback files live under `supabase/rollback` and are for disposable local databases only. Apply them in reverse order, then reapply migrations in forward order to prove reversibility:

```bash
psql "$TEST_DATABASE_URL" -v ON_ERROR_STOP=1 -1 -f supabase/rollback/20261017135638_add_mock_hospital_source.down.sql
psql "$TEST_DATABASE_URL" -v ON_ERROR_STOP=1 -1 -f supabase/rollback/20261013143419_add_foreign_key_indexes.down.sql
psql "$TEST_DATABASE_URL" -v ON_ERROR_STOP=1 -1 -f supabase/rollback/20261013143250_initial_platform_schema.down.sql
psql "$TEST_DATABASE_URL" -v ON_ERROR_STOP=1 -1 -f supabase/migrations/20261013143250_initial_platform_schema.sql
psql "$TEST_DATABASE_URL" -v ON_ERROR_STOP=1 -1 -f supabase/migrations/20261013143419_add_foreign_key_indexes.sql
psql "$TEST_DATABASE_URL" -v ON_ERROR_STOP=1 -1 -f supabase/migrations/20261017135638_add_mock_hospital_source.sql
```

The initial rollback drops the entire `respiratory` schema and all its data. Do not run it on the shared Supabase project. Shared environments must use a reviewed forward migration instead of destructive rollback.

Chunk 12A adds only `test_order_source_ordered_idx` and `test_order_source_status_ordered_idx` for the doctor worklist. Its rollback drops only those two indexes. It has been designed for forward application without rewriting order data.
