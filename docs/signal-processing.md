# Deterministic signal processing

Chunk 8 is simulation-only. It makes no clinical-validity claim.

The active `RESPIRATORY_8` configuration is version 1. Every target uses PostgreSQL
`numeric(7,3)` boundaries:

- `value <= 40.000`: `NEGATIVE`
- `value >= 60.000`: `POSITIVE`
- values between those bounds: `INDETERMINATE`
- any non-`VALID` reading: `INVALID`

An accepted reader message creates eight immutable results and automatically approves
the initial run. Zero valid readings fail the attempt, some invalid readings produce a
partial outcome, and eight valid readings complete it.

`POST /v1/attempts/:attemptId/reprocess` requires a source-authorized doctor or
administrator and a reason. It creates a new finalized run, atomically supersedes the
old approved run, and moves the order display pointer. Previous result rows are never
updated.

Published configurations and rules are immutable. Deferred database constraints reject
finalized runs without exactly eight results and reject display pointers that do not
reference a finalized, approved run.
