# Reliability testing

Chunk 10 uses disposable PostgreSQL directly. It does not use Supabase MCP.

The checked-in `compose.chunk6-test.yaml` runs PostgreSQL 16 on loopback only at `127.0.0.1:5433`. Keep disposable credentials in an ignored file outside Git, for example `/private/tmp/rvp-chunk6-docker.env` with `CHUNK6_POSTGRES_DB`, `CHUNK6_POSTGRES_USER`, and `CHUNK6_POSTGRES_PASSWORD`.

```bash
# Start
docker compose --project-name rvp-chunk6 \
  --env-file /private/tmp/rvp-chunk6-docker.env \
  -f compose.chunk6-test.yaml up --detach --wait

# Stop, preserving the disposable volume
docker compose --project-name rvp-chunk6 \
  --env-file /private/tmp/rvp-chunk6-docker.env \
  -f compose.chunk6-test.yaml down

# Delete only this disposable database and volume
docker compose --project-name rvp-chunk6 \
  --env-file /private/tmp/rvp-chunk6-docker.env \
  -f compose.chunk6-test.yaml down --volumes
```

Run one complete database pass:

```bash
TEST_DATABASE_URL='postgresql://...' TEST_DATABASE_ALLOW_WRITES=true pnpm test:database
```

Run five passes to exercise locking races repeatedly:

```bash
TEST_DATABASE_URL='postgresql://...' TEST_DATABASE_ALLOW_WRITES=true pnpm test:database:repeat
```

The suite covers the synthetic doctor-to-reader-result workflow, idempotent retries,
attempt and timeout races, cancellation and late-message guards, transaction rollback,
bounded unavailable connections, pool reconnection after backend termination, and
OpenAPI response declarations. Use only a disposable database because concurrency tests
commit synthetic fixtures.

The suite passed on PostgreSQL 16.15, including real simultaneous transactions and backend connection termination/recovery. A full Docker/container network outage was not simulated. That remains an operational risk, not a Chunk 11 blocker; production work still needs network-partition, monitoring, backup/restore, and deployment recovery exercises.
