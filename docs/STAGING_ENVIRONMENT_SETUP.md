# Definite Weight — Supabase Staging Environment Setup Guide

This guide documents how to provision, configure, migrate, seed, verify, and safely reset an isolated **Supabase EU Staging** environment for two-organisation Stage F.2 / F.2.1 / F.2.2 testing without affecting production.

---

## 1. Create an Isolated EU Staging Project

1. In Supabase Dashboard, create a **new, dedicated staging project** in an **EU region** (e.g. `eu-central-1` Frankfurt or `eu-west-1` Ireland).
2. Record the staging **Project Reference** (e.g. `dwstagingeu01`) and **Project URL** (`https://dwstagingeu01.supabase.co`).
3. Keep the staging project strictly separate from any production Supabase project. Never share keys, database instances, or credentials across staging and production.

---

## 2. Configure API Keys & Environment Guardrails

Prefer Supabase's modern API key model:

- **`SUPABASE_PUBLISHABLE_KEY`** (`sb_publishable_...`): Public client-safe auth key used for Supabase password auth sign-in, anon PostgREST probes, and user-JWT membership/RLS calls.
- **`SUPABASE_SECRET_KEY`** (`sb_secret_...`): Server-only privileged key used strictly on the Express backend and staging seed/reset/fingerprint helpers (`buildSupabasePrivilegedHeaders`). Never prefix with `VITE_`, store in browser storage, or send to Vite/client bundles.
- Legacy compatibility aliases (`SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY`) remain supported when `eyJ...` JWT keys are used (`Authorization: Bearer` is automatically included for JWT keys and omitted for non-JWT `sb_secret_*` keys).

Required base `.env` values for staging:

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

STAGING_EXPRESS_BASE_URL=http://127.0.0.1:3000
SMART_STATION_INGEST_API_KEY=<32+ char staging ingest key>
SMART_STATION_UPSTREAM_TIMEOUT_MS=8000
```

Startup and staging CLI guardrails fail closed (`BLOCKED`, exit `2` on CLI; `HTTP 503` on workspace routes) if:
- `APP_ENV` is not `'staging'`.
- `ALLOWED_STAGING_PROJECT_REF` is omitted or does not match `SUPABASE_URL` / `SUPABASE_PROJECT_REF`.
- `SUPABASE_PROJECT_REF` disagrees with the project ref in `SUPABASE_URL` hostname.
- `SUPABASE_URL` or `SUPABASE_PROJECT_REF` matches `PROHIBITED_PRODUCTION_PROJECT_REF`.
- Any secret key appears in `VITE_*` variables.

---

## 3. Apply SQL Migrations in Exact Order

Apply all six migrations sequentially against the isolated staging project via Supabase CLI (`supabase db push`) or Supabase SQL Editor:

1. `supabase/migrations/202612180001_initial_schema.sql` *(SHA-256 `9dbccb5fa502bc69d74d4654cfa83f58f578212cd361b5db9adcc8161d05b03f`)*
2. `supabase/migrations/202612180002_phase2_security_hardening.sql` *(SHA-256 `9ab44409bf6ea867479fb57a3a033732dbbf07eb32d0b519e264fffc43cbd9d4`)*
3. `supabase/migrations/202612190001_stage_f2_rbac_and_audit_hardening.sql` *(SHA-256 `c973e11f27ff5420016b2306446c0c94d834f95361f83b2f1065bfebf18e0b02`, immutable)*
4. `supabase/migrations/202612200001_stage_f1_authoritative_audit.sql` *(SHA-256 `6cd9fd4485262dc992ec0e35def6eebe0a7beadbd953d4238548141cfea1a87a`)*
5. `supabase/migrations/202612200002_stage_f1_normalized_tables.sql` *(SHA-256 `b62cbc4663c49e00c8b6b8b2608dc41ad10f6c043d020b0eac5c82b5f5b562f9`)*
6. `supabase/migrations/202612200003_stage_f2_security_and_audit_hardening.sql` *(SHA-256 `2218ff5bd71b8477d28f926921c126293e75afbf2271b5035b6642c14c8263ec`)*

### Verify Applied Functions & Privileges
Run this SQL verification query after applying all six migrations:

```sql
select
  p.proname,
  pg_get_function_identity_arguments(p.oid) as args,
  has_function_privilege('anon', p.oid, 'EXECUTE') as anon_exec,
  has_function_privilege('authenticated', p.oid, 'EXECUTE') as auth_exec,
  has_function_privilege('service_role', p.oid, 'EXECUTE') as service_exec
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname in (
    'verify_normalized_parity',
    'save_workspace_with_audit',
    'save_workspace_snapshot_optimistic',
    'migrate_embedded_audit_events',
    'migrate_embedded_audit_events_v2',
    'backfill_workspace_to_normalized'
  )
order by p.proname, args;
```

Expected result:
- Only `verify_normalized_parity(p_organisation_id text, p_requester_id uuid)` exists (the 1-arg overload is dropped).
- Every function above shows `anon_exec = false`, `auth_exec = false`, `service_exec = true`.

---

## 4. Create Staging Test Users & Pre-Provision Organisation Memberships

An authorised staging administrator must create the synthetic, non-PII Supabase Auth users via **Supabase Dashboard → Authentication → Users** or Admin Auth API (`/auth/v1/admin/users`), confirm each email (`email_confirm: true`), **and** pre-provision the staging organisations (`org-northstar-staging`, `org-bluewing-staging`) and `public.organisation_memberships` rows before running `npm run staging:seed`.

> **CRITICAL:** `npm run staging:seed` **verifies** existing memberships and **never creates or modifies** `public.organisation_memberships`. If any required account is missing a membership or has an unexpected organisation, role, or status, `staging:seed` stops immediately and fails.
>
> **WARNING:** **Never** provision synthetic test accounts, test credentials, or staging `organisation_memberships` rows in a production Supabase project.

Set account credentials in your staging `.env` (see `.env.example`):

| Account Key | Env Prefix | Organisation | Role | Status |
|---|---|---|---|---|
| `ADMIN_A` | `STAGING_ADMIN_A_*` | `org-northstar-staging` | `Administrator` | `active` *(required)* |
| `MANAGER_A` | `STAGING_MANAGER_A_*` | `org-northstar-staging` | `Survey Manager` | `active` *(required)* |
| `COLLECTOR_A` | `STAGING_COLLECTOR_A_*` | `org-northstar-staging` | `Data Collector` | `active` *(required)* |
| `ANALYST_A` | `STAGING_ANALYST_A_*` | `org-northstar-staging` | `Data Analyst` | `active` *(required)* |
| `REVIEWER_A` | `STAGING_REVIEWER_A_*` | `org-northstar-staging` | `Reviewer` | `active` *(required)* |
| `ADMIN_B` | `STAGING_ADMIN_B_*` | `org-bluewing-staging` | `Administrator` | `active` *(required)* |
| `COLLECTOR_B` | `STAGING_COLLECTOR_B_*` | `org-bluewing-staging` | `Data Collector` | `active` *(required)* |
| `REVOKED_USER` | `STAGING_REVOKED_USER_*` | `org-northstar-staging` | `Data Collector` | `revoked` *(optional)* |

Set distinct organisation admin UUIDs (cross-checked against `Admin A` and `Admin B` auth UUIDs):

```bash
STAGING_SEED_ADMIN_A_UUID=<uuid-of-admin-a>
STAGING_SEED_ADMIN_B_UUID=<uuid-of-admin-b>
```

*Test only with synthetic non-PII staging accounts — never use real passenger records, real employee emails/passwords, or production credentials.*

---

## 5. Seed, Verify & Reset Commands

All three staging commands are strictly separated:

### 5.1 Seed Staging Dataset (Mutating, Idempotent)
Upserts both staging organisations (`airline_codes`, `regulatory_framework`, `status`), authenticates all required staging accounts (and optional `REVOKED_USER` if configured), **verifies** pre-provisioned `public.organisation_memberships` rows without creating or altering memberships, saves snapshots atomically via 7-arg `save_workspace_with_audit` (skipping writes when checksum matches), executes `backfill_workspace_to_normalized` and `verify_normalized_parity`, and verifies stored DB row counts (`Northstar`: 3 surveys, 2,050 pax, 2,040 bags, 104 flights + complete manifest evidence, 3 devices, 3 calibrations; `Bluewing`: 1 survey, 80 pax).

```bash
npm run staging:seed
```

### 5.2 Run Read-Only Staging Verification
Starts a pre-verification database SHA-256 fingerprint, signs in all configured test accounts against Supabase Auth, verifies real DB memberships, sends valid full-signature direct PostgREST RPC probes (`verify_normalized_parity` and 7-arg `save_workspace_with_audit`) requiring **verified PostgreSQL SQLSTATE `42501` insufficient-privilege denial** (rejecting invalid-JWT `401`, unverified `401`/`403`, `PGRST202`, `400`, `404`, `500`, `200`, and network errors as `FAIL`), signs in via Express `/api/auth/login` (`HttpOnly` cookies), runs all 10 Express parity RBAC/cross-org checks + spoofing checks + RLS cross-org read checks + DB count/audit integrity checks, and verifies the post-verification database fingerprint is byte-identical.

Start the staging Express server first on `STAGING_EXPRESS_BASE_URL`, then run:

```bash
npm run staging:verify
```

Exit codes and result classifications:
- **`PASS` (exit `0`)**: All required checks executed cleanly and passed (`FAIL = 0`, `BLOCKED = 0`).
- **`FAIL` (exit `1`)**: One or more security (`42501` verification, `PGRST202`/`PGRST301`/400/404/200), auth, parity, spoofing, count, or read-only fingerprint assertions failed.
- **`BLOCKED` (exit `2`)**: Staging environment variables, account credentials, Express URL, or project guardrails are not configured/satisfied.
- **`NOT RUN`**: Explicitly marked for unconfigured optional cases (e.g., optional `REVOKED_USER` omitted). Never treated as `PASS`.

### 5.3 Reset Mutable Staging Data Safely
Clears only approved mutable workspace & normalized tables scoped strictly to `organisation_id IN ('org-northstar-staging', 'org-bluewing-staging')` via PostgREST `DELETE`. Does **not** execute `TRUNCATE` or destructive DDL, and preserves schema, applied migrations, `public.migration_history`, `public.organisations`, `public.organisation_memberships`, and the append-only `public.audit_events` ledger.

Requires explicit confirmation flag:

```bash
npm run staging:reset -- --confirm-staging-reset
```

Then re-run `npm run staging:seed`.

---

## 6. Failure Diagnosis

| Symptom | Likely Cause | Resolution |
|---|---|---|
| `[STAGING * BLOCKED]` exit `2` | Missing `APP_ENV=staging`, `SUPABASE_URL`, keys, `ALLOWED_STAGING_PROJECT_REF`, `STAGING_EXPRESS_BASE_URL`, or required account creds | Populate all required staging variables in `.env` and verify project ref |
| `[STAGING SEED FAIL]` missing/wrong membership | Pre-provisioned row in `public.organisation_memberships` is missing or has wrong org/role/status | Provision or correct the row as an authorised staging admin (do not expect `staging:seed` to create memberships) |
| Direct RPC check fails on unverified `401`/`403` | Invalid/expired JWT (`PGRST301`), missing `42501` SQLSTATE, proxy error, or `GRANT EXECUTE` not revoked | Confirm valid auth tokens and inspect PostgreSQL privileges (`202612200003`) returning SQLSTATE `42501` |
| Direct RPC check reports `PGRST202` / `404` | Migration `202612200003` not applied or PostgREST schema cache stale | Apply migrations 1–6 in order and run `NOTIFY pgrst, 'reload schema';` |
| Express login returns `429` or `503` | Express server missing staging config or hit rate limit | Confirm Express runs with same staging `.env` and retry after window |
| Read-only fingerprint mismatch | Concurrent writes during `staging:verify` | Run `staging:verify` against an idle staging DB after `staging:seed` completes |
