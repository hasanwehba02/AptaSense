# Attempts, devices, retries, and deadlines

Chunk 6 adds the execution lifecycle. It does not ingest reader measurements or interpret results; those remain Chunk 7 and Chunk 8.

## Human API

- `POST /v1/devices` — global admin registers a reader and receives its first plaintext device key once.
- `PATCH /v1/devices/{deviceId}/status` — global admin activates, disables, or retires an idle reader.
- `POST /v1/orders/{orderId}/attempts` — source-authorized operator/admin creates the first attempt with a verified sample.
- `POST /v1/orders/{orderId}/retries` — source-authorized doctor/admin supplies a reason and replacement verified sample.
- `GET /v1/orders/{orderId}/attempts` — source-authorized doctor/admin reads immutable attempt history.
- `POST /v1/attempts/{attemptId}/start` — operator/admin assigns an active device and starts the configured deadline.
- `POST /v1/attempts/{attemptId}/fail` — operator/admin records a running attempt failure.
- `POST /v1/attempts/{attemptId}/cancel` — operator/admin cancels a created or running attempt.

All endpoints use human bearer authentication. Device keys are reserved for the reader-ingestion endpoint in Chunk 7.

## Retry and sample policy

The first attempt is number 1. A retry creates the next number; it never edits or replaces the prior row. There is no hard retry maximum in the research prototype.

A retry is allowed after `FAILED`, `TIMED_OUT`, `PARTIAL`, or `CANCELLED`. A `COMPLETED` attempt is not retryable through this API. Every retry requires a non-empty doctor/admin reason and a different verified sample. Once any attempt references a sample, that sample cannot be assigned again—even if the attempt was cancelled before starting. This conservative rule represents replacement of both sample and single-use cartridge.

## Concurrency and state safety

PostgreSQL locks the order before its attempt. The existing partial unique index is the final guard against more than one `CREATED` or `RUNNING` attempt per order. Starting consumes the sample and requires an `ACTIVE` device. A reader with a running attempt cannot be disabled or retired.

Terminal states are `COMPLETED`, `PARTIAL`, `FAILED`, `TIMED_OUT`, and `CANCELLED`. Application transition checks reject further changes. Migration `20261017140958_protect_terminal_attempts.sql` adds a database trigger that also rejects privileged accidental updates or deletes.

## Durable timeout worker

Starting an attempt stores `deadline_at` using `ATTEMPT_TIMEOUT_MINUTES` (default 15). Each backend instance periodically scans with `FOR UPDATE ... SKIP LOCKED`, locking order and attempt rows together. A claimed overdue attempt becomes `TIMED_OUT` exactly once, the order becomes `FAILED`, and a system audit event is appended. Because the deadline is in PostgreSQL, a newly started backend recovers work missed during downtime.

Worker settings:

- `ATTEMPT_TIMEOUT_MINUTES=15`
- `ATTEMPT_TIMEOUT_SCAN_INTERVAL_MS=30000`
- `ATTEMPT_TIMEOUT_BATCH_SIZE=100`

## Current limit

Direct PostgreSQL race and trigger tests require an explicitly disposable `TEST_DATABASE_URL` plus `TEST_DATABASE_ALLOW_WRITES=true`. They are present but were not run against the shared development project. No device, attempt, order, sample, or patient rows were seeded there.
