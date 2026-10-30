# Supabase Cloud migration plan

## Purpose and scope

Move normal development and synthetic demonstrations to the existing Supabase Cloud project while retaining Docker as an optional, isolated test path. This is a plan only: it does not link, inspect, migrate, seed, create accounts, or change Cloud configuration.

**Target project:** `flpnmawomtpyvzjjmxoq` (`respiratory-virus-platform`).

**Invariant:** no real patient data, clinical claims, frontend database credentials, service-role key, or destructive test may reach the hosted project. The existing `v0.1.0-prototype` tag remains unchanged.

## Current architecture and dependencies

| Component | Current implementation | Docker dependency | Cloud-ready finding |
| --- | --- | --- | --- |
| Platform database | `pg` pool in `src/platform/postgres.ts`; private `respiratory` schema; versioned SQL in `supabase/migrations/` | Local Supabase for normal local DB use | Yes, after Cloud migration preflight and a dedicated runtime login are configured. |
| Platform API | Long-running Fastify process in `src/main.ts`; five-connection `pg` pool; timeout worker runs in-process | No, except for its database | Yes for local Node development; use a persistent Node host for online deployment. |
| Authentication | React Supabase client; Fastify verifies Cloud JWKS and resolves backend-owned roles/source grants | Local Auth only for the current local path | Already Cloud-compatible. `.env.example` already names the Cloud issuer. |
| Frontend | Vite/React calls `VITE_API_BASE_URL`; Supabase JS uses `VITE_SUPABASE_URL` and publishable key | No | Yes. It must use the Cloud project URL and publishable key. |
| Mock hospital | Fastify app with an in-memory synthetic-fixture default and optional PostgreSQL repository | No for normal demos | Complete. `MOCK_HOSPITAL_MODE=memory` is Docker-free; PostgreSQL mode remains for isolated testing. |
| Reader ingestion | Device-key protected `POST /v1/reader/messages`; JSON import is the supported simulator path | No | Yes. Wokwi direct networking remains optional. |
| Database tests | `tests/database/**`; writes/races against `TEST_DATABASE_URL` | Usually Docker/disposable PostgreSQL | Must remain isolated from Cloud development/demo data. |

The platform does **not** use the Supabase Data API for application tables. That stays correct: `respiratory` is private, browser roles have no grants, and Fastify remains the authorization boundary. Current documentation also states that RLS is not the active boundary because no client accesses this schema directly; do not enable RLS without tested policies.

## Proposed Docker-free development architecture

```mermaid
flowchart LR
  Browser[Local Vite browser] -->|Bearer token| API[Local Fastify :3000]
  Browser -->|Cloud Auth session| Auth[Supabase Cloud Auth]
  API -->|TLS + runtime DB login| DB[(Supabase Cloud private respiratory schema)]
  API -->|localhost HTTP| Hospital[Local Node mock hospital :3001\nin-memory synthetic fixtures]
  Reader[JSON bridge / Wokwi helper] -->|Device credential| API
```

Normal startup becomes three lightweight Node processes: Vite, Fastify, and the in-memory mock hospital. Supabase Cloud supplies PostgreSQL and Auth. Docker is not started.

For an eventual online demo, host the Vite static output and Fastify separately. Run the mock hospital as a private companion Node process/service reachable only by Fastify. Keep the timeout worker with the persistent Fastify process; do not move it to a request-only/serverless runtime.

## Cloud compatibility findings and blockers

### Compatible now

- The backend verifies a configurable issuer and Cloud JWKS; `.env.example` already uses the target project issuer.
- The frontend already separates `VITE_API_BASE_URL`, `VITE_SUPABASE_URL`, and a publishable key.
- All platform schema changes are ordered SQL migrations. The private schema, custom `respiratory_runtime` `NOLOGIN` role, revokes, table grants, and append-only triggers are database-native and intended to run under a database owner/deployer.
- The reader protocol is plain authenticated HTTPS/HTTP JSON and independent of local Supabase.

### Required changes before Cloud is the default

1. **Cloud runtime database login:** migrations create `respiratory_runtime` but deliberately create no login/password. Create a distinct `LOGIN` role that inherits only `respiratory_runtime`; store its session-pooler connection string only in ignored backend environment/secrets storage. Do not use `postgres`, a Supabase service role, or any frontend key at runtime.
2. **TLS and pooler profile:** repository-side TLS/pool validation is complete. Before connecting, configure the Dashboard-provided Supabase shared **session** pooler URL, `DATABASE_SSL_MODE=verify-full`, a pool of one, and trusted Supabase CA material. The session pooler is the appropriate IPv4-compatible choice for this long-running local process; do not guess its host or username.
3. **CORS parser:** `parseCorsAllowedOrigins` currently permits loopback HTTP origins only. Extend it to accept an explicit allowlist of loopback HTTP and HTTPS origins, still rejecting wildcards, paths, credentials, and arbitrary HTTP origins. This is necessary only when hosting the frontend online.
4. **Mock hospital memory mode:** complete. `MOCK_HOSPITAL_MODE=memory` is the development default, contains only the three visibly synthetic fixtures, and preserves the existing API contract. PostgreSQL mode and Docker commands remain unchanged.
5. **Cloud demo identity mapping:** `provision:local-identity` explicitly rejects Cloud databases. Add a separate, guarded Cloud-demo mapping command, or document a reviewed parameterized SQL procedure. It must require the exact project ref, an explicit confirmation phrase, a Cloud-only allowlist, and only map manually-created synthetic Auth user UUIDs to backend roles/source access. It must not create Auth users, accept browser credentials, or use a service-role key.
6. **Documentation and scripts:** make Cloud the default `dev` path; rename current Docker guidance as optional local/disposable workflow. Do not change `db:start`, `db:reset`, or Docker compose semantics.

### Preflight blockers to resolve with read-only checks

`public` being empty does not prove that `respiratory`, migration history, custom roles, or Auth users are absent. Before any Cloud write, inspect the linked project's migration history, private schema existence, relevant role names, API schema exposure, and existing Auth users. If any prior partial installation exists, stop and reconcile its history; do not run `db push` into an unknown state.

## Dedicated mock-hospital assessment

### Completed implementation

The mock hospital now supports a Docker-free default:

- `src/mock-hospital/main.ts` selects the memory repository by default and selects `createPostgresMockPatientRepository` only for `MOCK_HOSPITAL_MODE=postgres`.
- `src/mock-hospital/environment.ts` requires `MOCK_HOSPITAL_DATABASE_URL` only in PostgreSQL mode.
- `src/mock-hospital/memory-patient-repository.ts` owns the three deterministic synthetic records; the PostgreSQL adapter and Docker Compose remain for isolated database testing.
- The service exposes the unchanged lookup and identity-verification endpoints. Fastify calls it through `HttpMockHospitalAdapter` over `MOCK_HOSPITAL_BASE_URL`; there is no direct cross-database query.

Normal demo data is process-local and no PostgreSQL connection is attempted in memory mode. PostgreSQL mode retains its separate-database boundary.

### Docker-free local mode

`MockPatientRepository` has an immutable in-process fixture map containing exactly `SYNTH-0001` through `SYNTH-0003`. `MOCK_HOSPITAL_MODE=memory` is the normal development default. The existing HTTP contract, health/ready responses, Fastify-to-hospital boundary, and identity checks remain unchanged. PostgreSQL mode remains selectable for isolation testing.

This is safe because the data is intentionally synthetic and the prototype does not support mutating patient records. It avoids putting mock demographics in the platform schema or in the frontend. It does not make the existing PostgreSQL mock implementation disappear.

### Existing Supabase Cloud database: use or avoid?

Do **not** put the mock-hospital tables in the existing Cloud platform database for normal development. It would weaken the intended independent schema/credential boundary and make Cloud backup, grants, and cleanup more complex. The in-memory mode is simpler and costs nothing.

If a persistent hosted mock hospital is later required, choose one of these explicitly:

1. a separate small PostgreSQL database/project with its own role and migrations; or
2. a private mock-hospital Edge Function backed by fixed synthetic fixtures, with no database.

The second option is adequate only while the patient directory remains the three immutable synthetic fixtures. Neither option authorizes sharing the platform runtime database login.

### Future cloud-hosting option

For an online demo, deploy the mock service beside Fastify as a private Node service first. Add service-to-service authentication before exposing it beyond loopback: a per-service secret in server-side secret storage, validated by the mock service, with no browser access. If it later becomes a dedicated Edge Function, preserve the same private service credential and do not make the demographic lookup endpoint public.

## Supabase Edge Functions assessment

### Can the existing Fastify backend run unchanged as an Edge Function?

No. Supabase Edge Functions use a Deno-compatible request-handler runtime, while this backend is a long-running Node/Fastify process that calls `app.listen`, owns signal shutdown, runs an in-process timeout worker, and uses Node `pg` pooling. The existing device credential implementation also depends on `@node-rs/argon2`, a native Node module; native/multithreaded Node libraries are not supported in the Edge runtime.

Node/NPM compatibility in Edge Functions does not make the current server portable without a rewrite. An Edge version would need a Deno request router, Deno-compatible database driver/adapters, replacement Argon2 implementation plus credential migration proof, Edge-safe logging/configuration, CORS handling, and a durable timeout scheduler. The current timeout worker cannot be reliable in a worker limited to 150 seconds on Free or 400 seconds on paid plans.

### Separate Edge Functions: platform API and mock hospital

| Function | Feasibility | Required work | Security model |
| --- | --- | --- | --- |
| Platform API | Technically possible, not a lift-and-shift | Rewrite Fastify transport and Node adapters; replace native Argon2; use a serverless-safe Postgres client/pool; replace timeout worker with an approved scheduler/worker. | Preserve custom runtime DB role via a direct Deno Postgres connection or narrowly scoped stored procedures. Do not grant `service_role` access to `respiratory`. |
| Mock hospital | Feasible after memory-fixture work | Small Deno handler implementing the existing two endpoints and fixed fixtures. | Require a backend-only shared secret or signed service assertion; do not accept browser traffic as its authorization mechanism. |

Using `supabase-js` with `supabaseAdmin` would be a security regression for this architecture because it bypasses RLS and the schema intentionally revokes `service_role` access. A direct Deno PostgreSQL client using a dedicated Cloud runtime login is possible, but it requires a serverless-compatible transaction-pooler configuration, a pool of one per warm worker, SSL, no prepared statements, and a full adapter port. The current transactional advisory locks must be revalidated under that mode.

Wokwi/reader ingestion remains HTTP-based. A public HTTPS Edge endpoint could accept `Device <credential>` requests after the authentication rewrite, but Wokwi must be able to reach the endpoint and the device credential must never be embedded in public firmware, browser code, or a shared Wokwi project. The existing JSON bridge remains the lower-risk demonstration path.

### Edge limits, cost, and comparison

Current official limits list 256 MB memory, two seconds CPU time per request, and maximum worker lifetimes of 150 seconds on Free and 400 seconds on paid plans. Free includes 500,000 Edge Function invocations per month; overage on paid plans is listed as $2 per million invocations. Two functions are well below the function-count quota, but every browser API call becomes an invocation and the timeout worker still needs another solution.

| Option | Relative effort | Main risk | Recommendation |
| --- | --- | --- | --- |
| Cloud DB/Auth + local Node Fastify + memory mock | Low-to-medium: 3 focused implementation tasks | Cloud credentials/CORS setup | **Recommended for daily development.** |
| Cloud DB/Auth + persistent Node host + private memory/mock service | Medium: deployment configuration plus health/secrets | Additional host cost/operations | **Recommended for an online demo.** |
| Two Edge Functions in the existing project | High: roughly 2–4 engineer-weeks of rewrite and regression proof | Runtime incompatibility, native Argon2, durable timeout scheduling, permission regression | **Not recommended for this prototype.** Consider only as a separate architecture project. |

Official references: [Edge Functions overview](https://supabase.com/docs/guides/functions), [runtime limits](https://supabase.com/docs/guides/functions/limits), [database access from Edge Functions](https://supabase.com/docs/guides/functions/connect-to-postgres), and [function pricing](https://supabase.com/docs/guides/functions/pricing).

## Required repository changes

| Area | Planned change | Preserve |
| --- | --- | --- |
| `.env.example` | Document a Cloud session-pooler `DATABASE_URL` placeholder with `DATABASE_SSL_MODE=verify-full` and no SSL query parameters; document local Cloud Auth issuer, local mock URL, and no secrets in `web/.env`. | Existing loopback/Docker examples as optional profiles. |
| `web/.env.example` | Replace local Supabase defaults with Cloud demo placeholders or introduce clearly named `web/.env.cloud.example`; keep local file ignored. | Publishable key only; no database/device/service-role values. |
| `src/platform/postgres.ts`, config/tests | Make TLS required for non-loopback database hosts; retain bounded `max: 5` pool and readiness query. | Existing `pg` dependency and repositories. |
| `src/config/environment.ts` | Add a validated environment/profile indicator only if needed; allow explicitly listed HTTPS CORS origins while retaining loopback HTTP. | No wildcard CORS; backend-only cursor secret. |
| `src/mock-hospital/*` | Add fixture repository and mode selection; make database URL required only in `postgres` mode. | HTTP contract, separate ownership boundary, synthetic-only data. |
| `scripts/` | Add guarded Cloud demo identity mapper after its security design is approved. | Existing local-only provisioning command and refusal behavior. |
| `package.json`, docs | Add non-destructive Cloud-oriented startup helpers only if they reduce ambiguity; otherwise document commands. | Docker `db:*`, `mock-db:*`, and destructive-test scripts. |
| `docs/` | Update development, database, authentication, demo, and README instructions after implementation. | Research-only disclaimer and hosted-test prohibition. |

No schema migration is required merely to point the application at Cloud. The existing migrations are the schema source of truth. Any migration created during implementation must be forward-only, reviewed, and necessary for a real compatibility gap.

## Migration phases

### Phase 0 — Cloud inventory and backup plan (read-only)

**Progress (2026-10-29): read-only inventory complete.** Project `flpnmawomtpyvzjjmxoq` verified as `respiratory-virus-platform`, region `eu-west-1`, status active. Remote migration history contains exactly the first 4 local migrations through `20261017140958`; 7 local migrations (`20261017142934` through `20261028230000`) are not applied. `respiratory` exists with 20 tables and zero rows in every table; `public` is empty; Auth has 0 users and 0 identities. `respiratory_runtime` is `NOLOGIN`, `NOINHERIT`, non-superuser, no `CREATEDB`/`CREATEROLE`/`BYPASSRLS`; only `postgres` is an admin member. Runtime grants match the 4-migration state: no `DELETE`, no DDL, and no `anon`/`authenticated`/`service_role` access to `respiratory`; the newest reader-retention column grant is absent until its migration is applied. No dedicated runtime login exists. Session pooler host `aws-0-eu-west-1.pooler.supabase.com:5432` negotiates TLS 1.3, but its chain is Supabase Root/Intermediate 2021 CA and is not system-trusted (`Verify return code: 19`), so `verify-full` cannot succeed without trusting that CA or adding reviewed CA-loading configuration. No Cloud write, migration, role, Auth, or data change was attempted. Git note: the two newest migrations are now tracked (commits `bf8e160` and `645f4e0`); the earlier untracked report predated those commits.

1. Authenticate the Supabase CLI and link only after confirming project ref `flpnmawomtpyvzjjmxoq`.
2. Run read-only checks: linked migration history, `respiratory` schema existence, relevant roles/grants, API exposed schemas, and Auth user count/identifiers (never passwords/tokens).
3. Record a timestamped dashboard/database backup/export plan before any write, even if the project is pristine.
4. Confirm Cloud connection endpoint choice from the Dashboard's **Connect** dialog: session pooler for local IPv4 clients, direct connection only when IPv6 is known to work.

**Accept:** inventory shows either a pristine target or an explicitly understood state; no Cloud object changes.

#### Readiness review (2026-10-30)

The linked CLI read-only comparison still shows the expected four-migration remote prefix through `20261017140958`; `supabase db push --linked --dry-run` lists only the seven files below. No SQL was applied.

| Migration | Compatibility finding | Write/retry risk |
| --- | --- | --- |
| `20261017142934_protect_attempt_transitions` | Replaces the trigger function supplied by the four-migration baseline; revokes function execution. | No data rewrite; requires the baseline trigger/function to exist. |
| `20261017143442_add_reader_payload_retention` | Adds nullable retention metadata, check constraint, and partial index. | Additive; no backfill. |
| `20261017202612_add_deterministic_processing` | Adds partial unique index, deterministic simulation configuration/rules, and integrity triggers. | Inserts one configuration plus eight rules; SQL is not rerunnable independently after a partial manual execution. |
| `20261017212030_add_order_worklist_indexes` | Adds two non-concurrent indexes. | Additive; brief DDL lock only. |
| `20261019120000_add_patient_identity_verification` | Adds append-only table, indexes, FK/check constraints, trigger, and least-privilege select/insert grant. | Requires baseline parent tables and `reject_mutation`; no seeded patient/order data. |
| `20261024090000_add_doctor_order_isolation` | Adds nullable ownership FK and indexes; replaces one source/idempotency unique constraint with owner-aware partial indexes. | The constraint drop is intentional compatibility change; preflight must reconfirm `order_submission` is empty and the named baseline constraint exists. |
| `20261028230000_grant_reader_payload_retention_update` | Grants only two retention columns to `respiratory_runtime`. | Additive privilege change; depends on the retention-column migration. |

**Backup/export gate:** Before any migration write, record Dashboard backup/PITR availability and timestamp in the change log, then create a native PostgreSQL logical archive outside the repository with installed `pg_dump` (not `supabase db dump`, which uses Docker). Use the Dashboard session-pooler connection, `PGSSLMODE=verify-full`, and `PGSSLROOTCERT` pointing to the downloaded Supabase CA; keep password input out of shell history and Git. Archive `respiratory` plus a plain migration-history/grant report. Run `pg_restore --list` immediately, record a SHA-256 checksum, and retain the archive securely. A restore rehearsal requires a separately approved disposable target; restore with `pg_restore --exit-on-error`/`psql --single-transaction --set ON_ERROR_STOP=1`, then compare schema, grants, and migration history. Do not restore into this project.

**CA gate:** Supabase officially requires its Database Settings → SSL Configuration certificate for `verify-full`. Download the project CA PEM from that Dashboard control into a user-private path outside the repository, validate its PEM format and record its SHA-256 fingerprint, then start Node with `NODE_EXTRA_CA_CERTS=/absolute/path/to/supabase-ca.pem`. This extends Node's standard roots; the existing `pg` SSL configuration still enforces `rejectUnauthorized: true` and pooler-host SNI. Do not use `NODE_TLS_REJECT_UNAUTHORIZED=0`, `sslmode` URL parameters, or an unverified certificate. System-keychain trust plus `NODE_USE_SYSTEM_CA=1` is acceptable but broader; `NODE_EXTRA_CA_CERTS` is the minimum local-process scope.

**Preflight attempt (2026-10-30): CA and read-only connectivity PASS.** The Dashboard-downloaded Supabase Root 2021 CA PEM was copied outside the repository with user-only permissions; its SHA-256 file digest was recorded locally. Node, launched with `NODE_EXTRA_CA_CERTS`, completed strict certificate/SNI validation against `aws-0-eu-west-1.pooler.supabase.com`; an intentionally invalid password was rejected only after TLS validation. A user-created protected `PGPASSFILE` then authenticated `psql` with `PGSSLMODE=verify-full` and the CA file: PostgreSQL 17.11, expected project-scoped `postgres` user, and server SSL `on`. No TLS downgrade occurred; the later backup and migration results are recorded below.

**Native backup preflight (2026-10-30): PASS.** After user-approved installation of PostgreSQL 17.11 client tools, the verified zero-byte failed placeholder was confirmed by exact path/size and removed. A PostgreSQL 17 custom archive of `respiratory` was created outside the repository at `/Users/hxn/.local/share/respiratory-virus-platform/backups/respiratory-pre-migration-20261030T020613+0300.dump` (90,909 bytes, mode `0600`). PostgreSQL 17 `pg_restore --list` read 207 entries; SHA-256 `d82ce60b829b51e840af6519b8affc21a55a833eb7921fd75eaa0584fb0b879d` was generated and verified. Sidecar migration-history (four rows) and relevant role/grant reports were stored beside the archive with user-only permissions. Immediately before application, linked CLI comparison and dry run showed four applied / seven pending, with no seeds or roles planned.

**Coverage and recovery limits:** The custom archive contains `respiratory` schema objects, ACLs, and data (the verified baseline tables are empty). It does not include Supabase-managed schemas (`auth`, `storage`, extensions/platform objects), cluster-wide role definitions or passwords, Dashboard settings, Auth users, Storage objects, or a restore rehearsal. The sidecar report records relevant role flags/table-column grants and migration history but cannot recreate role passwords. Restore only to a separately approved disposable/new target; never restore over this project.

**Execution/stop criteria:** After the backup and CA gates, rerun `supabase migration list --linked` and `supabase db push --linked --dry-run`; proceed only if the same four/seven split, empty `order_submission`, required baseline objects, and expected grants remain. Apply only `supabase db push --linked` after explicit approval. Stop on any history drift, non-empty incompatible data, missing baseline object, backup/archive validation failure, CA/TLS failure, or SQL error. Preserve output and migration history; do not use `db reset`, rollback drops, `db pull`, or manual repair SQL. Use a reviewed forward-only corrective migration after diagnosis. Postflight: list all 11 migrations, inspect `respiratory` grants/privileges and private-schema exposure, verify the two-column reader update grant, and confirm no data was seeded unexpectedly.

### Phase 1 — Make Docker-free local services possible

**Progress (2026-10-29):** `MOCK_HOSPITAL_MODE=memory` is implemented as the default with the three existing deterministic synthetic fixtures. It is isolated from the PostgreSQL adapter; `MOCK_HOSPITAL_MODE=postgres` retains the existing URL validation and adapter. Focused unit tests and a Docker-free startup check pass. Cloud credentials, TLS, CORS work, and all later phases remain pending.

1. Implement and test `MOCK_HOSPITAL_MODE=memory` with the three existing fixtures.
2. Keep `postgres` mode and Docker compose unchanged.
3. Add Cloud-safe connection/TLS and explicit CORS allowlist validation without weakening loopback restrictions.
4. Add Cloud and Docker example environment profiles; examples contain placeholders only.

**Accept:** on a Mac without Docker, `pnpm mock-hospital:dev`, `pnpm dev`, and `pnpm --dir web dev` can start once Cloud credentials are configured; existing unit/API/frontend tests pass.

### Phase 2 — Apply and verify Cloud schema

**Progress (2026-10-30): COMPLETE.** After identity, TLS, tracked-file, archive/checksum, and four/seven dry-run preflight passed, `supabase db push --linked` applied exactly the seven reviewed migrations in order; it applied no seeds or roles. Linked history now records all 11 local migrations through `20261028230000`. Read-only postflight verified the retention and ownership columns, `patient_identity_verification`, four expected constraints, nine expected indexes, and three distinct expected triggers. `respiratory_runtime` has the intended patient-identity select/insert and two-column reader-retention update privileges; browser roles have no `respiratory` schema usage or patient-identity select. The runtime role remains `NOLOGIN`, `NOINHERIT`, non-superuser, and without create/bypass privileges. Expected processing configuration data is `1:8`; patient identity, orders, submissions, and patient references remain empty. No rollback or repair SQL was needed.

1. Re-run Phase 0 immediately before mutation.
2. If pristine and approved, apply repository migrations through the linked CLI using the Cloud project only. Do not use `db reset`, `db pull` overwrites, rollback scripts, or raw destructive SQL.
3. Verify migration history exactly matches `supabase/migrations/` through `20261028230000`.
4. Verify `respiratory` remains private; `public`, `anon`, `authenticated`, and `service_role` have no application-table access; `respiratory_runtime` retains only intended grants, including only `reader_message.raw_payload` and `raw_payload_expires_at` updates.

**Accept:** schema/grants match local integration-test expectations, no unexpected public tables/policies, and no patient/order/demo rows are seeded by migration.

### Phase 3 — Provision least-privilege runtime and synthetic identities

**Progress (2026-10-30):** Repository-side Cloud connectivity is implemented. `DATABASE_SSL_MODE` (`disable`, `require`, `verify-full`) and `DATABASE_POOL_MAX` (1–5, default 5) are validated in `src/config/environment.ts` and passed through `src/platform/postgres.ts` and `src/main.ts`. Non-loopback hosts default to and require `verify-full`; `disable` and `require` are rejected there. SSL query parameters (including `sslmode`) are rejected in `DATABASE_URL`, and TLS connections verify the certificate chain plus the database hostname via SNI. Loopback Docker keeps the non-TLS default. Focused environment and pool tests, format, lint, typecheck, the full test suite, and the build pass. `.env.example`, `README.md`, and `docs/development.md` document the local and Cloud profiles. JWKS verification, schema, grants, and repository behavior are unchanged.

**Runtime login (2026-10-30): COMPLETE.** The approved `respiratory_backend` `LOGIN` role has `NOINHERIT`, no superuser/create/replication/bypass privileges, and connection limit `1`. It has no direct application grants and only `respiratory_runtime` membership (`INHERIT TRUE`, `SET FALSE`, `ADMIN FALSE`). A generated credential and percent-encoded session-pooler URL are in protected user-local files outside Git; the role authenticated with verified CA/hostname TLS at the shared pooler. It inherited required runtime access while DDL, `DELETE`, unauthorized `reader_message` updates, and role switching were denied. Browser roles remain isolated. Existing roles, grants, and RLS were unchanged.

**Fastify Cloud readiness (2026-10-30): PASS.** Local Fastify started from the protected runtime configuration with `DATABASE_SSL_MODE=verify-full`, `DATABASE_POOL_MAX=1`, and `NODE_EXTRA_CA_CERTS` set to the user-local Supabase CA. `/health` and database-backed `/ready` both returned `200`; no Docker, local Supabase, or mock-hospital process was needed, and the process was stopped. The timeout worker was disabled in memory for this narrow read-only validation because normal startup schedules a write-capable expiration task. Pending: plan and provision synthetic Cloud Auth identities/mappings, then separately approve the write-enabled end-to-end workflow validation.

**Synthetic Cloud Auth readiness (2026-10-30): READY FOR SEPARATE APPROVAL.** Fastify treats Supabase Auth solely as a verified identity provider: it validates the JWT issuer, audience, signature, and `sub`, then resolves application authorization from private `respiratory.app_user`, `user_role`, and `user_integration_access` records. Do not put application roles or source access in JWT metadata. The minimum accounts are confirmed, visibly synthetic email/password identities for `synthetic.doctor@local.test`, `synthetic.operator@local.test`, and `synthetic.admin@local.test`, mapped one-to-one to `DOCTOR`, `TEST_OPERATOR`, and `ADMIN`, respectively. Every account also needs exactly one membership in the active `MOCK_HOSPITAL_DEMO` source: source membership is required for source-scoped permissions, including Administrator order/station access, while doctor ownership is additionally enforced by `ordered_by_user_id`.

**Creation preflight (2026-10-30): PASS; Auth step blocked on Dashboard session.** The protected read-only database check found exactly one active `MOCK_HOSPITAL_DEMO` source, zero mappings for the three planned synthetic emails, and zero existing Supabase application mappings. The available Dashboard browser session is signed out, so no Auth users were created and no credential was requested. The user must create three confirmed Dashboard users with locally generated OS-Password-Manager passwords and return only their UUIDs. Then, and only with separate approval, map those UUIDs in one protected administrator `verify-full` transaction.

**Application mapping attempt (2026-10-30): safely stopped; fresh approval required.** The user supplied three confirmed Auth UUIDs and read-only preflight passed, but the first transaction failed before any insert: its source guard used unsupported `min(uuid)`. PostgreSQL aborted the transaction; follow-up read-only checks confirmed zero target `app_user`, `user_role`, and `user_integration_access` rows. Do not blindly retry. On fresh approval, replace that guard with a locked count followed by a separate `SELECT id ... FOR SHARE`, repeat the preflight, then run the complete all-or-nothing mapping transaction once.

**Application mapping retry (2026-10-30): PASS.** The corrected transaction used a separate source count and `SELECT id ... FOR SHARE` (no UUID aggregate), then committed exactly three `ACTIVE` Supabase application identities. The Doctor, Test Operator, and Administrator each have exactly one intended role and one `MOCK_HOSPITAL_DEMO` membership. Read-only postflight totals are three Auth users, three Supabase `app_user` rows, three role rows, and three memberships, with zero malformed mapping shapes. No Auth user, grant, RLS policy, migration, or application code changed. Next: separately approve Docker-free human sign-in and focused authorization validation.

**Cloud Auth validation (2026-10-30): awaiting local credential access.** Fastify `/ready` started successfully with the protected Cloud runtime configuration and its timeout worker disabled in memory, then was stopped. The synthetic passwords are in macOS Passwords, which is locked; do not request or copy passwords into chat. Resume only after the user unlocks Passwords locally, then perform the approved read-only sign-in and authorization checks.

**Cloud Auth validation retry (2026-10-30): blocked on browser configuration.** Passwords was unlocked, and Docker-free Fastify/Vite startup was attempted with Fastify `verify-full`/pool `1` and its worker disabled. The local frontend still points `VITE_SUPABASE_URL` to `http://127.0.0.1:54321`, so the Doctor sign-in failed with a network error before any Cloud token was issued. Both processes were stopped; no Cloud data changed. For the retry, supply the Cloud URL `https://flpnmawomtpyvzjjmxoq.supabase.co` and the Dashboard-provided **publishable** key from protected ignored local configuration. A secret/service-role key is prohibited in Vite, Fastify database access, and this validation.

**Cloud browser configuration (2026-10-30): PASS.** Ignored `web/.env.cloud.local` now holds the Cloud URL and project publishable key; running Vite with `--mode cloud` overrides the local `web/.env` Auth values while preserving that file as the Docker fallback. A focused transform check confirmed the client contains the Cloud URL and no `127.0.0.1:54321` target. Fastify's issuer is `https://flpnmawomtpyvzjjmxoq.supabase.co/auth/v1`, audience is `authenticated`, and the public JWKS endpoint is available. No secret/service-role key was configured or exposed.

**Docker-free Cloud Auth validation (2026-10-30): PASS.** Local Fastify (restricted runtime role, verified TLS, pool `1`, in-memory-disabled timeout worker) and Cloud-mode Vite authenticated all three synthetic users without Docker or local Supabase. `/v1/me` returned the expected role/workspace pair for Doctor, Test Operator, and Admin; their private source memberships remain `MOCK_HOSPITAL_DEMO`. Doctor order and Operator station worklists succeeded; opposite-role worklists returned `403`; Admin accessed both. Unauthenticated `/v1/me` returned `401`, and a Doctor-supplied `X-Role: ADMIN` header did not elevate station access (`403`). Processes were stopped; no workflow data changed. Next: separately approve write-enabled synthetic workflow validation.

**Docker-free synthetic workflow (2026-10-30): PASS.** With memory-mode mock hospital, normal-worker Fastify, and Cloud-mode Vite, one synthetic Doctor → Operator → JSON simulator → Doctor-results workflow completed against Cloud without Docker/local Supabase. It created exactly one order/submission/patient reference/sample/attempt/device/reader message/run and eight results; the completed run has two simulated positive classifications. Role-denial checks stayed `403`. The normal timeout worker had no overdue work and made no timeout transition; the one attempt is `COMPLETED`, with zero `TIMED_OUT` attempts. Processes stopped. These durable synthetic records are retained: do not reset/delete this project. Use a separately approved disposable/staging Cloud project for timeout-transition, race, or destructive testing.

**Cloud development release-candidate audit (2026-10-30): READY.** Backend format/lint/typecheck/tests/build passed (108 tests); frontend lint/typecheck/tests/build passed (45 tests); documentation/OpenAPI and diff checks passed. Read-only Cloud inventory confirms all 11 migrations and the retained one-workflow synthetic demo fixture. The Cloud Vite profile is ignored and protected backend credentials/CA material remain outside Git. The only non-blocking build note is the existing 619 kB frontend chunk-size warning. Recommended release candidate: `v0.2.0-prototype`.

**Approved-procedure shape (not yet executed):** preflight Auth Users, `app_user`, and the active source for conflicts. Create each confirmed account through Dashboard Authentication → Users using a locally generated password stored only in the OS password manager; retain only its UUID for the mapping step. In one controlled administrator `verify-full` transaction, insert an `ACTIVE` Supabase `app_user`, exactly one `user_role`, and one `user_integration_access` row per UUID, after locking/reading the source and rejecting pre-existing/conflicting mappings. The existing `provision:local-identity` code is deliberately loopback-only and must not be used or relaxed for Cloud. The database runtime role stays unchanged; no service-role key belongs in Fastify or the browser.

**Validation and limits:** sign in each account and check `/v1/me`, expected positive permissions, and denied wrong-role/unknown-mapping requests. Doctor ownership isolation needs a separately approved second Doctor; source-boundary denial needs a separately approved second source. For a no-write normal-worker check, first prove no overdue `RUNNING` attempt exists, run Fastify briefly with its normal worker, check unchanged counts, then stop. A full timeout-transition proof needs committed synthetic order/attempt/audit records; because audit events are append-only, run that test only against a separately approved disposable/staging Cloud project, not this target project.

**Role readiness review (2026-10-30): READY FOR SEPARATE APPROVAL.** Read-only inspection confirms `respiratory_runtime` is `NOLOGIN`, `NOINHERIT`, non-superuser, with no `CREATEDB`, `CREATEROLE`, `REPLICATION`, or `BYPASSRLS`; it has only the existing `respiratory` runtime schema/table/column grants. Its only member is the administrative `postgres` role. Create one new cluster-wide role named `respiratory_backend` with `LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 1`, no direct application grants, and a single PostgreSQL 17 membership grant: `GRANT respiratory_runtime TO respiratory_backend WITH INHERIT TRUE, SET FALSE, ADMIN FALSE`. `INHERIT TRUE` provides the group’s current least-privilege permissions; `SET FALSE`/`ADMIN FALSE` prevent voluntary role switching or membership administration. Do not grant `postgres`, `service_role`, `anon`, `authenticated`, or browser roles to it.

**Pooler and credential procedure:** For the shared session pooler use the Dashboard-copied host/port `5432` and username `respiratory_backend.flpnmawomtpyvzjjmxoq`; Supabase requires custom shared-pooler usernames in the form `<role>.<project-ref>`. Generate a 32+ character random password in an OS password manager, then create the role without a plaintext SQL literal and set/rotate its password through an interactive `psql` password prompt. Store the backend-only percent-encoded connection URL in ignored, mode-`0600` `.env`; use `DATABASE_SSL_MODE=verify-full` and `DATABASE_POOL_MAX=1`, with no SSL URL parameters. Keep the CA PEM outside Git and export `NODE_EXTRA_CA_CERTS` before Node starts. Rotate by setting a newly generated password, atomically updating the protected local secret, and restarting Fastify; the old password stops working immediately.

**Post-creation verification plan:** Read-only checks must confirm role attributes, no direct grants, the membership options above, session user/current user, and `verify-full` session-pooler login. Positive checks use `has_schema_privilege`, `has_table_privilege`, and `has_column_privilege` for required runtime operations. Negative checks must prove false/denial for `DELETE`, `CREATE`/DDL, `SET ROLE postgres`, and `reader_message` updates outside `raw_payload`/`raw_payload_expires_at`; if command-level denial probes are needed, run them in a transaction and always `ROLLBACK`. Rollback before use: terminate backend sessions, revoke runtime membership, then drop the login only after confirming it owns no objects and has no active dependency; retain the group role and all existing grants.

#### Minimum repository scope before connecting Fastify

| File | Required change | Local Docker compatibility |
| --- | --- | --- |
| `src/config/environment.ts` | Add a validated database TLS mode (`disable`, `require`, or certificate-verified mode) and a bounded pool-size setting. Reject `disable` for non-loopback database hosts. | Default to `disable` only for loopback Docker URLs; retain the existing timeout default. |
| `src/platform/postgres.ts` | Pass the parsed TLS and pool settings to `pg.Pool`; preserve the existing application name, readiness query, and shutdown behavior. | Use `ssl: false` for the current local Docker profile. |
| `src/main.ts` | Pass the new parsed database settings into `createPostgresDependency`; do not change repositories, authorization, or service construction. | Same startup path and runtime role semantics. |
| `.env.example` | Document local and Cloud placeholders without credentials; show loopback Docker and Cloud session-pooler profiles distinctly. | Keep the local profile as the copy-and-run default. |
| `docs/development.md` and `README.md` | State that Fastify uses a dedicated runtime database login and Cloud Auth issuer; never a service-role key. | Keep optional Docker commands and isolated test-database warnings. |

No code change is required in `src/modules/auth/human-authentication.ts`: it already verifies issuer, audience, signature, and subject through the issuer's JWKS, then maps `sub` to internal roles. Do not add a Supabase service-role key or JWT-role-metadata authorization path.

#### Required environment variables

- `DATABASE_URL`: exact Supabase Dashboard **session-pooler** connection string for the dedicated backend runtime login; URL-encode password characters. For Docker, retain the current loopback URL.
- `DATABASE_SSL_MODE`: `verify-full` for Cloud; `disable` only for a loopback Docker database. Cloud TLS must verify Supabase's certificate chain and hostname, so its CA material must be trusted by the runtime. Do not append `sslmode` or other SSL parameters to `DATABASE_URL`.
- `DATABASE_POOL_MAX`: `1` for the local Fastify-to-Cloud session-pooler path; preserve a small bounded value for Docker.
- `SUPABASE_AUTH_ISSUER`: `https://flpnmawomtpyvzjjmxoq.supabase.co/auth/v1` for Cloud, or the existing local issuer for Docker Supabase.
- `SUPABASE_AUTH_AUDIENCE=authenticated`, `PAGINATION_CURSOR_SECRET`, and the existing mock-hospital variables remain required. `VITE_*` variables must never contain `DATABASE_URL` or any privileged credential.

#### Minimal implementation and security steps

1. Repository TLS/pool work is complete.
2. After separate approval, create and verify the audited `respiratory_backend` `LOGIN` role as specified above; store its Dashboard-provided session-pooler URL only in ignored backend environment storage.
3. Keep `respiratory` private and existing grants/RLS unchanged; do not grant `service_role`, `anon`, or `authenticated` application-table access.
4. Configure the existing Cloud issuer, create confirmed synthetic Doctor, Operator, and Admin users, then map only their Auth `sub` values through the guarded mapping flow.
5. Validate sign-in/JWKS/role-denial with synthetic accounts. Never run write-enabled database suites against Cloud.

**Accept:** browser sees only Cloud Auth publishable configuration; Fastify maps verified `sub` values to backend roles without using JWT metadata.

### Phase 4 — Docker-free local demo acceptance

1. Use local Node processes: memory mock hospital, Fastify with Cloud runtime role, Vite with Cloud Auth.
2. Execute the synthetic Doctor → Operator → sample → attempt → reader JSON → results workflow.
3. Verify station privacy, identity-input clearing, current/historical results, device credential behavior, timeout worker, and research-only notices.
4. Confirm `/ready` and mock `/ready` recover safely from unavailable upstream/database conditions.

**Accept:** no Docker process is required and no privileged credential appears in browser network/configuration.

### Phase 5 — Optional full cloud deployment

1. Host Vite static assets on a static host and Fastify on a persistent Node-capable service/VM.
2. Run the mock hospital privately beside Fastify or replace it with an approved hosted synthetic directory; do not publish demographics endpoint broadly.
3. Set explicit HTTPS CORS origin(s), Auth site/redirect URL(s), backend secrets, and health checks.
4. For Wokwi direct delivery, expose only the backend ingestion endpoint over HTTPS and provision/revoke a device credential through the existing Admin flow.

**Accept:** online workflow works over HTTPS; no database port, database credential, mock-hospital admin endpoint, or service-role key is public.

## Security and database precautions

- Use the Cloud dashboard's actual connection strings; never construct a pooler host or role-qualified username.
- Require certificate-verified TLS (`verify-full`) for Cloud DB connections, including hostname verification and a trusted Cloud root certificate. Reject SSL query parameters in `DATABASE_URL` so validated configuration is authoritative.
- Keep `respiratory` out of Data API exposure and retain revokes/grants. RLS is not a substitute for the backend's authorization model; do not turn it on without policies and runtime tests.
- Never run `supabase db reset`, rollback schema drops, `TEST_DATABASE_ALLOW_WRITES=true`, seed scripts, or race tests against the hosted project.
- Do not point `TEST_DATABASE_URL` or `MOCK_HOSPITAL_TEST_DATABASE_URL` at Cloud. Maintain a disposable Docker/PostgreSQL target for those suites.
- Do not use Supabase service-role keys in Fastify for database access; Fastify uses the dedicated least-privilege PostgreSQL login and verifies human JWTs with public JWKS.
- Keep synthetic identity data separated: the memory mock hospital is process-local; PostgreSQL mock mode remains a separate database/schema/credential boundary.

## Testing matrix

| Phase | Required proof |
| --- | --- |
| 0 | Read-only Cloud inventory recorded; no migration or Auth mutation. |
| 1 | `pnpm check`, `pnpm --dir web lint/typecheck/test/build`, mock-hospital memory tests, existing Docker mock tests unchanged. |
| 2 | Linked migration list matches files; targeted SQL privilege/schema checks; no Cloud test fixtures. |
| 3 | Doctor/Operator/Admin sign-in, backend JWT verification, workspace/authorization denial tests. |
| 4 | Browser checks at 1440px and 768px plus the complete synthetic workflow through JSON reader ingestion. |
| 5 | HTTPS/CORS/Auth redirect checks; health/readiness; device credential ingestion; secret scan. |

Continue to run `pnpm test:database` and its repeat variant only against a disposable database. General `pnpm check` remains safe because database suites skip without the explicit test URL/write flag.

## Rollback strategy

| Situation | Response |
| --- | --- |
| Phase 0/1 failure | Revert code/doc changes before Cloud mutation; continue with Docker workflow. |
| Cloud migration failure | Stop immediately, preserve CLI output and migration history, and use a new forward repair migration after review. Do not execute destructive rollback files on Cloud. |
| Runtime connection/role failure | Remove the Cloud runtime secret from the local environment and return to the Docker database profile; leave schema untouched. |
| Cloud Auth mapping failure | Disable/delete only the new synthetic users and mapping rows after explicit approval; never alter real users. |
| Demo regression | Switch `MOCK_HOSPITAL_MODE=postgres` with the optional Docker mock database, or use a disposable test DB while fixing memory mode. |

## Optional Docker workflow

Keep these supported and documented as optional:

- `pnpm db:start`, `pnpm db:reset`, `pnpm db:test`, `pnpm db:stop` for local Supabase/Auth exploration.
- `pnpm mock-db:start`, `pnpm mock-db:stop`, and `pnpm mock-db:reset` for isolated PostgreSQL mock-hospital testing.
- Docker/disposable PostgreSQL for direct schema, trigger, concurrency, and repeat integration tests.

Docker is never a prerequisite for `pnpm dev`, Vite development, Cloud Auth sign-in, or the memory-mode synthetic demonstration.

## Cost and capacity estimates

These are estimates, not a spending commitment. Verify current pricing before enabling paid services.

| Option | Estimated ongoing cost | Suitable use | Main limitation |
| --- | --- | --- | --- |
| Supabase Free | $0 while within quota | Personal development and occasional demos | Projects may pause after 7 days of low activity; shared compute; 500 MB database quota; no downloadable backups. |
| Supabase Pro | from $25/month for an organization with its first project | Reliable ongoing demos/online prototype | Paid commitment; additional usage/add-ons can add cost. |
| Local Fastify/Vite/memory mock | $0 incremental | Everyday Mac development | Laptop must be running for a local demo. |
| Full online app | Supabase cost plus chosen static/Node host | Remote demonstrations | A persistent Node host is required for Fastify and timeout worker. |

Official references: [pricing](https://supabase.com/pricing), [billing quotas](https://supabase.com/docs/guides/platform/billing-on-supabase), [Free-project pausing](https://supabase.com/docs/guides/platform/free-project-pausing), and [database connection modes](https://supabase.com/docs/guides/database/connecting-to-postgres).

**Resource estimate:** eliminating local Supabase and mock-hospital Docker containers removes their steady Docker CPU/RAM use from normal development. Actual savings depend on Docker Desktop configuration and workload; measure Activity Monitor before/after rather than treating this plan as a memory guarantee.

## Next gated task

Prepare a go/no-go procedure for the dedicated least-privilege backend runtime `LOGIN` role. Do not create the role, Auth users, or application credentials without separate approval.
