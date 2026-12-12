# Authentication and authorization

Chunk 4 establishes three separate authentication paths. Implemented protected routes select exactly one path and call the matching authorization policy.

## Human users

Supabase Auth is the human identity provider for the prototype. The project historically exposed an ES256 public signing key at its JWKS endpoint. The backend accepts ES256 and RS256 tokens, requires an expiration claim, and verifies the signature, issuer, audience, expiry, and subject. Confirm the target Auth issuer publishes the active signing key before the final browser rehearsal. The expected values are configured with `SUPABASE_AUTH_ISSUER` and `SUPABASE_AUTH_AUDIENCE`.

Human requests use:

```http
Authorization: Bearer <supabase-access-token>
```

The verified `sub` claim maps to `(identity_provider = 'supabase', external_subject)` in `respiratory.app_user`. Roles and integration-source access come only from `user_role` and `user_integration_access`. JWT user metadata, email, and client-supplied role claims never grant application permissions.

### Local Supabase Auth

Start the self-contained local stack with `pnpm supabase start`, then apply the platform migrations with `pnpm db:reset`. Local HTTP issuers are accepted only for `localhost`, `127.0.0.1`, or `::1` when `NODE_ENV` is not `production`; production always requires HTTPS. A typical local issuer is `http://127.0.0.1:54321/auth/v1`. The same signature, issuer, audience, expiry, and subject checks apply locally. The Auth instance must publish the asymmetric signing key used for user tokens at its JWKS endpoint.

Create login-capable synthetic users in local Studio (`http://127.0.0.1:54323`, Authentication → Users → Add user) or through the local Auth Admin API. Do not insert password users directly into `auth.users`; do not use a cloud project for this workflow. Copy each created user's UUID, then map it into the backend:

```bash
LOCAL_PROVISION_CONFIRM=WRITE_SYNTHETIC_LOCAL_DATA \
pnpm provision:local-identity -- \
  --subject <local-auth-user-uuid> \
  --role DOCTOR \
  --source MOCK_HOSPITAL_DEMO \
  --display-name "Synthetic Doctor"

LOCAL_PROVISION_CONFIRM=WRITE_SYNTHETIC_LOCAL_DATA \
pnpm provision:local-identity -- \
  --subject <different-local-auth-user-uuid> \
  --role TEST_OPERATOR \
  --source MOCK_HOSPITAL_DEMO \
  --display-name "Synthetic Test Operator"
```

Use `--role ADMIN --display-name "Synthetic Admin"` for the local synthetic administrator. The command reads the ignored `.env`, accepts only a loopback PostgreSQL URL, refuses `NODE_ENV=production`, requires the exact write confirmation, permits only `DOCTOR`, `TEST_OPERATOR`, or `ADMIN`, and requires an active `MOCK_HOSPITAL` source. Reruns are idempotent. Disabled users or subjects with conflicting roles/source assignments are rejected rather than modified. It creates no Auth account and accepts no token, password, publishable key, or service-role key.

Source-scoped permissions require both an allowed role and an explicit source assignment. Global user, device, and processing-configuration management requires `ADMIN` and does not accept a source parameter.

Doctors can list and open their own orders within assigned sources. Administrators can list and open orders from any creator within their assigned sources. The Testing Station uses a separate, source-scoped queue. Patient intake history can include test numbers, states, and timestamps from other doctors in the selected source, with order IDs and latest outcomes withheld. JWT user metadata grants no application permissions.

## Reader devices

Reader requests use a separate scheme:

```http
Authorization: Device <device-key>
```

A key has a lookup prefix and 256-bit random secret. PostgreSQL stores only the prefix and Argon2id hash. The plaintext key is returned once when issued. Authentication also requires an active device, an unrevoked credential, and a future expiry when one is configured.

Rotation is transactional. The old credential receives a bounded overlap expiry while the new credential is inserted. Revocation is idempotent. Device credentials produce only a device principal and cannot satisfy human authorization.

## Hospital integration clients

Integration requests use:

```http
Authorization: Integration <credential>
```

The application port returns a client ID, one integration-source ID, and explicit scopes. The first scopes are `orders:write` and `orders:read`. No concrete credential provider or database table is added until the external hospital contract is approved. This avoids inventing a credential lifecycle before a real client exists.

## Logging and browser safety

Logger configuration redacts authorization, device, integration, secret, and key fields. Credentials must never appear in URLs, request bodies, audit details, or exceptions.

Browser clients may receive a Supabase publishable key when a frontend is built. They must never receive a Supabase secret/service-role key, database URL, device key, or integration credential. Protected application tables remain backend-only.

## Current limits

- No sign-in UI, network user-provisioning endpoint, credential rotation/revocation API, or integration credential implementation exists. The local-only CLI maps already-created synthetic Auth subjects; it never creates Auth accounts.
- Token session revocation is not checked against `auth.sessions` on every request. Short token lifetimes and explicit session-revocation policy must be set before production use.
- Human authentication protects every order, sample, attempt, device-management, reprocessing, result, note, audit, and void route. Device authentication protects only reader ingestion.
- Doctor and operator worklists exist. Patient-presented identity verification remains future work; frontend limitations are documented in the [frontend handoff](frontend-api-handoff.md).
