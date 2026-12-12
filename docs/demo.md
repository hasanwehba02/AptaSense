# Local synthetic demo

The final demo uses synthetic patient details and authenticated JSON reader inputs. Live Wokwi networking, ESP32, and physical sensor integration are outside the delivery scope.

## Reproducible automated demo

After applying all ordered `supabase/migrations/*.sql` files to a disposable PostgreSQL database, the supported no-cloud demonstration is:

```bash
TEST_DATABASE_URL='postgresql://local-disposable-database' \
TEST_DATABASE_ALLOW_WRITES=true \
pnpm test:database
```

`tests/database/end-to-end.test.ts` executes the complete synthetic doctor → operator → reader → processing → doctor-result workflow with real PostgreSQL transactions. It substitutes human authentication and the hospital adapter. Use the browser workflow below to verify real local sign-in. The database suite also verifies bounded connection failure and recovery.

## Services

1. Install dependencies and create ignored local environment files:

   ```bash
   pnpm install --frozen-lockfile
   pnpm --dir web install --ignore-workspace --frozen-lockfile
   cp .env.example .env
   cp mock-hospital/.env.example mock-hospital/.env
   ```

2. Start the mock hospital with its default in-memory synthetic fixtures:

   ```bash
   pnpm mock-hospital:dev
   ```

3. Start local Supabase with `pnpm supabase start` and apply migrations with `pnpm db:reset` on a disposable instance. Create synthetic Doctor, Test Operator, and Admin accounts in local Studio and map their UUIDs with `pnpm provision:local-identity`. The command requires explicit local-write confirmation and never creates cloud Auth users. Follow [Authentication and authorization](authentication.md) for the mapping steps.

4. Point `DATABASE_URL` at the migrated local platform database and set `SUPABASE_AUTH_ISSUER=http://127.0.0.1:54321/auth/v1`. Start the API in another terminal and confirm it is ready.

   ```bash
   pnpm dev
   curl http://127.0.0.1:3000/health
   curl http://127.0.0.1:3000/ready
   ```

5. Use the Admin account to register an active demo device through `POST /v1/devices`. See the [device API](attempts-and-devices.md) and [OpenAPI contract](openapi.json). Keep its device credential in protected local storage. Copy `web/.env.example` to `web/.env`, configure the API URL and Supabase URL and publishable key, and set `VITE_LOCAL_SIMULATOR_DEVICE_ID` to the returned device UUID. Start the frontend with `pnpm --dir web dev`.

## Demonstration flow

In AptaSense, choose **New test** in the Doctor workspace. Select **Synthetic Mock Hospital**, enter the demo TC number `00000000001` and date of birth `1990-01-01`, and select **Find or register patient**. AptaSense assigns the patient identifier on the first visit and reuses it on return visits. Previous tests from the selected branch appear after lookup. Select **Create test** to assign the next test ID. In Testing Station, enter the same TC number and birth date and confirm the AptaSense patient identifier shown to the Doctor. To send an order note from the Doctor workspace, select **Share with Testing Station** before saving it. Station notes appear in both workspaces.

The registry demo checks an 11-digit format and matches against records created in AptaSense. It does not query an external identity provider. Use the synthetic TC above. The registry stores keyed digests for matching. Keep the backend `PAGINATION_CURSOR_SECRET` stable across instances and restarts because it also keys the registry digests.

For direct API clients, the [Frontend API handoff](frontend-api-handoff.md) also documents earlier orders that use `SYNTH-0001` and the mock hospital. Both paths use the same station and reader workflow. Sign in as the Test Operator, find the same order by its displayed test ID, verify the patient, and register and verify a sample. Create and start an attempt with the configured demo device. Use the resulting attempt UUID and a fresh message ID to submit synthetic readings through the [reader API](reader-ingestion.md). Sign back in as the Doctor, reopen the original test, and confirm the eight-target result belongs to the recorded attempt. Verify identity again if the 15-minute verification window expires before a gated action.

The station reads deliberately omit the patient reference. The order UUID routes the verification request but does not prove patient identity. The mock hospital checks both submitted synthetic identifiers. The API returns no expected identifiers or demographics; an unsuccessful check does not unlock sample or attempt creation.

Do not commit tokens, device credentials, database URLs, `.env` files, or response captures containing credentials. The device key is returned only once. For optional PostgreSQL-mode testing, stop the mock database with `pnpm mock-db:stop`; `pnpm mock-db:reset` destroys only its named local Docker volume and reloads the three synthetic fixtures.
