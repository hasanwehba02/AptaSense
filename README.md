# Respiratory Virus Testing Platform

API-first research prototype for a synthetic eight-target respiratory-virus testing workflow. The backend implements orders, samples, devices, attempts, reader ingestion, deterministic interpretation, result history, notes, audit, corrections, and durable timeouts.

This is not a clinically validated diagnostic system. Signals and thresholds are synthetic and must not be interpreted as viral loads, probabilities, concentrations, or medical advice.

## Documentation

- [Frontend API handoff](docs/frontend-api-handoff.md)
- [Local synthetic demo](docs/demo.md)
- [Exported OpenAPI 3.1](docs/openapi.json)
- [Architecture and diagrams](docs/architecture/README.md)
- [Local development](docs/development.md)
- [Database](docs/database.md)
- [Authentication and authorization](docs/authentication.md)
- [Attempts and devices](docs/attempts-and-devices.md)
- [Reader ingestion](docs/reader-ingestion.md)
- [Signal processing](docs/signal-processing.md)
- [Results and audit](docs/results-and-audit.md)

## Quick verification

```bash
pnpm install --frozen-lockfile
pnpm openapi:export
pnpm docs:check
pnpm check
```

Database reliability tests require an explicitly disposable PostgreSQL database. See [reliability testing](docs/reliability-testing.md). Browser, reader, and hospital clients never receive database credentials.
