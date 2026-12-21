# Definite Weight — Supabase Staging Environment Setup Guide

This guide documents how to provision, configure, seed, verify, and reset an isolated **Supabase EU Staging** environment for two-organisation Stage F.2 testing without touching production.

---

## 1. Create an Isolated EU Staging Project

1. In Supabase Dashboard, create a **new, dedicated staging project** in an **EU region** (e.g., `eu-central-1` Frankfurt or `eu-west-1` Ireland).
2. Record the staging **Project Reference** (e.g. `dwstagingeu01`) and **Project URL** (`https://dwstagingeu01.supabase.co`).
3. Keep the staging project strictly separate from any production Supabase project. Never share secrets, JWT secrets, or project URLs across staging and production.

---

## 2. Configure API Keys (Publishable / Secret Standard)

Prefer Supabase's modern API key model:

- **`SUPABASE_PUBLISHABLE_KEY`** (`sb_publishable_...`): Public client-safe auth key used only by backend auth endpoints (`signIn`, `refresh`, user-JWT membership checks).
- **`SUPABASE_SECRET_KEY`** (`sb_secret_...`): Server-only privileged key used strictly on the Express backend (`buildSupabasePrivilegedHeaders`). Never prefix with `VITE_`, store in browser storage, or send to React/Vite bundles.
- Legacy compatibility aliases (`SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY`) remain supported when `eyJ...` JWT keys are used, automatically including `Authorization: Bearer <key>` only for JWT-format keys while sending `apikey` only for non-JWT `sb_secret_*` keys.

Set in your server staging `.env`:

```bash
APP_ENV=staging
NODE_ENV=staging
PORT=3000
SUPABASE_URL=https://<staging-project-ref>.supabase.co
SUPABASE_PROJECT_REF=<staging-project-ref>
ALLOWED_STAGING_PROJECT_REF=<staging-project-ref>
PROHIBITED_PRODUCTION_PROJECT_REF=<production-project-ref>
SUPABASE_PUBLISHABLE_KEY=sb_publishable_<...>
SUPABASE_SECRET_KEY=sb_secret_<...>
SMART_STATION_INGEST_API_KEY=<32+ char staging ingest key>
SMART_STATION_UPSTREAM_TIMEOUT_MS=8000
```

Startup guardrails fail closed (`HTTP 503` on workspace endpoints + startup critical errors) if:
- `APP_ENV=staging` points to `PROHIBITED_PRODUCTION_PROJECT_REF`.
- `ALLOWED_STAGING_PROJECT_REF` is configured and does not match the active Supabase project ref.
- Any secret key is leaked into `VITE_*` variables.

---

## 3. Apply SQL Migrations in Exact Order

Run migrations sequentially against the staging database using Supabase CLI (`supabase db push`) or SQL Editor:

1. `supabase/migrations/202612180001_stage_f_workspace_snapshots.sql`
2. `supabase/migrations/202612190001_stage_f2_rbac_and_audit_hardening.sql` *(immutable baseline migration)*
3. `supabase/migrations/202612200001_stage_f1_authoritative_audit.sql`
4. `supabase/migrations/202612200002_stage_f1_normalized_tables.sql`
5. `supabase/migrations/202612200003_stage_f2_security_and_audit_hardening.sql`

Verify after applying `202612200003`:
- `verify_normalized_parity(text)` no longer exists.
- `verify_normalized_parity(text, uuid)`, `save_workspace_with_audit`, `save_workspace_snapshot_optimistic`, `migrate_embedded_audit_events`, `migrate_embedded_audit_events_v2`, and `backfill_workspace_to_normalized` are revoked from `PUBLIC, anon, authenticated` and granted exclusively to `service_role`.

---

## 4. Create Staging Test Users & Organisation Memberships

Create five Supabase Auth users for **Organisation A (`org-northstar-staging`, Northstar Airways — STAGING)** and two users for **Organisation B (`org-bluewing-staging`, Bluewing Airways — STAGING)** with active rows in `organisation_memberships`:

| Test Account | Organisation | Role |
|---|---|---|
| `admin@northstar-staging.example` | `org-northstar-staging` | `Administrator` |
| `manager@northstar-staging.example` | `org-northstar-staging` | `Survey Manager` |
| `collector@northstar-staging.example` | `org-northstar-staging` | `Data Collector` |
| `analyst@northstar-staging.example` | `org-northstar-staging` | `Data Analyst` |
| `reviewer@northstar-staging.example` | `org-northstar-staging` | `Reviewer` |
| `admin@bluewing-staging.example` | `org-bluewing-staging` | `Administrator` |
| `manager@bluewing-staging.example` | `org-bluewing-staging` | `Survey Manager` |

*Test only with synthetic staging credentials — never use real passenger records, real airline employee credentials, PNR/passport numbers, or production PII.*

---

## 5. Load Two-Airline Synthetic Seed & Run Live Verification

1. Seed synthetic organisations (`Northstar Airways — STAGING` with 2,050 passenger records, 2,040 baggage records, 104 complete flights, expired & valid scales, and historical embedded audit events; `Bluewing Airways — STAGING` with 80 passenger records):

   ```bash
   STAGING_SEED_ACTOR_UUID=<northstar-admin-uuid> npm run staging:seed
   ```

2. Run live staging security & parity checks:

   ```bash
   npm run staging:verify
   ```

3. Validate in browser:
   - Confirm subtle `STAGING` badge appears in navigation and settings status card.
   - Sign in as `Admin A`, inspect Reports -> Authoritative Database Audit Ledger & Settings -> Authoritative Audit History.
   - Run legacy audit migration once (`migrate_embedded_audit_events_v2`), verify banner disappears on completion and repeated runs import 0 duplicates.
   - Trigger `POST /api/admin/workspaces/verify-normalized-parity` for `org-northstar-staging` (`200 PASS`) vs `org-bluewing-staging` (`403 DENIED`).

---

## 6. Resetting Staging Data Safely

To clear and re-seed staging test records without affecting schema or migrations:

```sql
TRUNCATE TABLE
  public.legacy_audit_event_mappings,
  public.audit_migration_state,
  public.audit_events,
  public.baggage_measurements,
  public.passenger_measurements,
  public.surveys,
  public.workspace_snapshots
RESTART IDENTITY CASCADE;
```

Then re-run `npm run staging:seed`.
