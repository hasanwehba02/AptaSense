# Architecture documentation

Status: Backend Chunks 1–10 and documentation Chunk 11 are implemented. Frontend implementation remains separately approval-gated.

## Reading order

1. [Beginner guide](beginner-guide.md) — plain-language system explanation.
2. [System architecture](system-architecture.md) — boundaries, modules, flows, and lifecycle diagrams.
3. [Data model](data-model.md) — implemented domain invariants and PostgreSQL design.
4. [Edge cases](edge-cases.md) — expected behavior, database outcome, audit requirement, and automated-test intent.
5. [Decisions](decisions.md) — accepted architecture decisions, assumptions, and unresolved choices.
6. [Implementation plan](implementation-plan.md) — small, approval-gated chunks with acceptance criteria and tests.
7. [Tooling report](tooling-report.md) — verified workspace, skill, runtime, and Supabase integration status.
8. [Local development](../development.md) — install, configure, run, and verify the foundation.
9. [Database development](../database.md) — migrations, security boundary, local checks, and rollback procedure.
10. [Authentication and authorization](../authentication.md) — human JWT verification, backend policies, device keys, and integration boundary.
11. [Orders and samples](../orders-and-samples.md) — protected API contracts, state rules, idempotency, and current limits.
12. [Attempts and devices](../attempts-and-devices.md) — device registration, execution lifecycle, retries, and durable deadlines.
13. [Frontend API handoff](../frontend-api-handoff.md) — role contracts, schemas, lifecycle guidance, gaps, and walkthrough.
14. [Local synthetic demo](../demo.md) — safe setup and demonstration flow.

## Update rule

Any implementation chunk that changes a boundary, entity relationship, state transition, or trust rule must update these documents and regenerate the Graphify outputs.

## Diagram portability

All primary diagrams use Mermaid in Markdown. Mermaid is the source of truth; generated Graphify artifacts provide a navigable architecture/code view.

