# Tool and repository inspection

Inspection date: 2026-10-13.

## Repository

- The directory contained only `.git` at inspection time.
- Git reported `No commits yet on main`.
- No source code, dependency manifest, schema, migration, configuration, or repository instructions existed.
- Chunk 0 adds documentation only.

## Requested tools

### Caveman

Available as an installed Codex skill. Its real purpose is a terse communication style with several compression levels. It does not generate architecture diagrams or analyze a repository. Its rules say persisted documentation should use normal prose.

Use in Chunk 0: its short-sentence and plain-language principles shape `beginner-guide.md`. The document remains grammatical and presentation-ready.

### Ponytail

Available as an installed Codex skill. Its real purpose is YAGNI-oriented engineering: find the full scope, then choose the smallest complete change without cutting validation, security, error handling, tests, or required calibration.

Use in Chunk 0: limit V1 to one modular monolith, one platform database, replaceable external adapters, and only tables justified by current integrity requirements. Explicitly defer microservices, queues, FHIR server implementation, multi-tenant SaaS, and a transactional outbox until concrete requirements exist.

### Graphify

Available both as an installed Codex skill and a runnable binary at `/Users/hxn/.local/bin/graphify`.

- Installed package version: 0.9.69.
- Purpose: extract entities and relationships from a corpus, cluster them, and generate `graph.json`, an audit report, and an interactive HTML graph.
- It is not a diagram authoring tool for prescribed C4, ER, sequence, or state-machine notation. Mermaid remains the authoritative format for those diagrams.
- The Graphify skill file and package emitted a version warning for a separate Claude-platform skill. No update or install was run because Chunk 0 forbids dependency installation.

Chunk 0 outcome: Graphify detected 9 documentation files containing about 9,763 words and skipped no sensitive files. The user then asked to skip Graphify. The run was stopped and all partial `graphify-out/` artifacts were removed. No Graphify graph is claimed as a completed deliverable; portable Mermaid diagrams remain available.

## Supabase integration

The Supabase plugin became available before Chunk 2. Read-only discovery verified exactly one intended target:

- Name: `respiratory-virus-platform`
- Reference: `flpnmawomtpyvzjjmxoq`
- URL: `https://flpnmawomtpyvzjjmxoq.supabase.co`
- Region: `eu-west-1`
- Status: `ACTIVE_HEALTHY`
- PostgreSQL: 17

The unrelated project visible to the account was not modified. The intended project initially had no application tables or migration history. Chunk 2 applied two version-controlled migrations, then verified tables, grants, target rows, migration history, and Supabase advisors. Runtime architecture does not depend on MCP.

## Local development tools found

- Node.js 26.8.2
- npm 11.19.1
- pnpm 11.25.0
- Docker client 29.6.1; the Docker daemon was not running during Chunk 2
- PostgreSQL client 16.14
- Yarn and Bun unavailable

These observations informed the toolchain proposed in Chunk 0 and installed in Chunk 1.

## Chunk 1 installed foundation

- Fastify 5.12.5
- `@fastify/swagger` 9.9.2
- `pg` 8.23.1
- TypeScript 7.0.2
- `tsx` 4.23.15 using explicitly allowed `esbuild` setup
- Biome 2.5.15
- Node type definitions 26.6.5 and PostgreSQL type definitions 8.23.1

Fastify 5.12.7 was not retained because it was published on the inspection date and required bypassing pnpm's release-age policy. The prior compatible 5.12.5 release is pinned instead.

## Chunk 2 database tooling

- Supabase CLI 2.120.0, pinned as a development dependency
- Supabase CLI project configured for PostgreSQL 17
- Local migration verification used a disposable PostgreSQL 16.14 cluster because Docker was unavailable
- Migration rollback/up cycle passed locally
- Supabase security advisor: no findings after deployment
- Supabase performance advisor: missing foreign-key indexes resolved; only expected unused-index informational notices remain on the empty database

