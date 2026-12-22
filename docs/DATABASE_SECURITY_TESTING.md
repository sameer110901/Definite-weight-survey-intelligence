# Database Security Testing & Baseline Verification Record

**Application:** Definite Weight — Survey Intelligence Engine  
**Stages:** Stage F.2, F.2.1 & F.2.2 (Database Security Hardening, Audit Deduplication & Staging Harness Accuracy)  
**Date Recorded:** 2026-12-22  

---

## 1. Part A — Protected Baseline Verification & SQL Checksums

### 1.1 Baseline Backup & Automated Suite
- **Recoverable Baseline Backup:** `.aistudio/backups/stage_f2_0_baseline.tar.gz`
- **Original Pre-F.2 Baseline Suite:** `106 / 106` passing (`0` failed)
- **Stage F.2.1 Baseline Suite:** `121 / 121` passing (`0` failed)
- **Stage F.2.2 Automated Suite (`bun run test`):** `124 / 124` passing (`0` failed) across all test suites (`engine`, `regulatory`, `station`, `evidencePackage`, `stationGateway`, `supabaseWorkspace`, `localMigration`, `orgSwitchController`, `stagingHarness`)
- **TypeScript Lint (`bun run lint`):** `0` errors
- **Production Build (`bun run build`):** Passed (`vite build` + `esbuild server.ts`)

### 1.2 Immutable SQL Migration Checksums (SHA-256 — Verified Unmodified)
All six existing migrations remain untouched byte-for-byte across Stage F.2.1 and Stage F.2.2.

| Migration File | Status | SHA-256 Checksum |
|---|---|---|
| `supabase/migrations/202612180001_initial_schema.sql` | Unmodified | `9dbccb5fa502bc69d74d4654cfa83f58f578212cd361b5db9adcc8161d05b03f` |
| `supabase/migrations/202612180002_phase2_security_hardening.sql` | Unmodified | `9ab44409bf6ea867479fb57a3a033732dbbf07eb32d0b519e264fffc43cbd9d4` |
| `supabase/migrations/202612190001_stage_f2_rbac_and_audit_hardening.sql` | Unmodified *(verified)* | `c973e11f27ff5420016b2306446c0c94d834f95361f83b2f1065bfebf18e0b02` |
| `supabase/migrations/202612200001_stage_f1_authoritative_audit.sql` | Unmodified | `6cd9fd4485262dc992ec0e35def6eebe0a7beadbd953d4238548141cfea1a87a` |
| `supabase/migrations/202612200002_stage_f1_normalized_tables.sql` | Unmodified | `b62cbc4663c49e00c8b6b8b2608dc41ad10f6c043d020b0eac5c82b5f5b562f9` |
| `supabase/migrations/202612200003_stage_f2_security_and_audit_hardening.sql` | Unmodified *(verified)* | `2218ff5bd71b8477d28f926921c126293e75afbf2271b5035b6642c14c8263ec` |

### 1.3 Additive Stage F.2 Migration Summary (`202612200003`)
- `public.verify_normalized_parity(text)` -> Revoked from `PUBLIC`, `anon`, `authenticated` and dropped.
- `public.verify_normalized_parity(p_organisation_id text, p_requester_id uuid)` -> `SECURITY DEFINER`, `SET search_path = public`, granted exclusively to `service_role`; validates requester UUID, active organisation existence, active membership in target org, and `Administrator` / `Survey Manager` role.
- `public.save_workspace_with_audit(text, bigint, jsonb, integer, text, uuid, jsonb)` -> Restricted to `service_role`, validates org/schema/membership/section RBAC/duplicate audit IDs/approval transitions atomically.
- `public.save_workspace_snapshot_optimistic`, `public.migrate_embedded_audit_events`, `public.migrate_embedded_audit_events_v2`, `public.backfill_workspace_to_normalized` -> Restricted exclusively to `service_role`.
- `public.audit_migration_state` & `public.legacy_audit_event_mappings` -> RLS select-only for active org members; deterministic idempotent mapping.

---

## 2. Stage F.2.1 / F.2.2 Staging Harness & Security Verification Matrix

> **Honest Status Boundary:** Local unit tests, simulated Supabase PostgREST/Auth tests, and real Express `HttpOnly` cookie session tests in `src/staging/stagingHarness.test.ts` pass (`PASS`). Live remote Supabase staging verification (`npm run staging:seed`, `npm run staging:verify`, `npm run staging:reset`) remains **BLOCKED** in this workspace because live staging credentials (`SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`, `ALLOWED_STAGING_PROJECT_REF`, and the 7 staging test accounts) are not configured.

### 2.1 Direct PostgREST RPC & Express Parity Matrix

| Test Case | Expected Result | Automated Harness (`stagingHarness.test.ts`) | Live Supabase Staging (`npm run staging:verify`) |
|---|---|---|---|
| Direct PostgREST RPC `verify_normalized_parity(p_organisation_id, p_requester_id)` (`anon` + all 7 role JWTs) | HTTP `401`/`403` with **verified PostgreSQL SQLSTATE `42501` insufficient-privilege denial** (`PGRST301`/invalid-JWT `401`, generic `401`/`403`, `PGRST202`, `400`, `404`, `500`, `200`, and network errors strictly treated as `FAIL`) | `PASS` | `BLOCKED` (staging credentials required) |
| Direct PostgREST RPC 7-arg `save_workspace_with_audit(...)` (`anon` + all 7 role JWTs) | HTTP `401`/`403` with **verified PostgreSQL SQLSTATE `42501` insufficient-privilege denial** (`PGRST301`/invalid-JWT `401`, generic `401`/`403`, `PGRST202`, `400`, `404`, `500`, `200`, and network errors strictly treated as `FAIL`) | `PASS` | `BLOCKED` (staging credentials required) |
| Admin A → Organisation A (`POST /api/admin/workspaces/verify-normalized-parity` via HttpOnly cookie) | `200 OK` (`organisationId = org-northstar-staging`, `parityPassed = true`) | `PASS` | `BLOCKED` (staging credentials required) |
| Admin A → Organisation B (`POST /api/admin/workspaces/verify-normalized-parity`) | `403 Forbidden` (Cross-org denied) | `PASS` | `BLOCKED` (staging credentials required) |
| Admin B → Organisation B (`POST /api/admin/workspaces/verify-normalized-parity`) | `200 OK` (`organisationId = org-bluewing-staging`, `parityPassed = true`) | `PASS` | `BLOCKED` (staging credentials required) |
| Admin B → Organisation A (`POST /api/admin/workspaces/verify-normalized-parity`) | `403 Forbidden` (Cross-org denied) | `PASS` | `BLOCKED` (staging credentials required) |
| Survey Manager A → Organisation A | `200 OK` (`parityPassed = true`) | `PASS` | `BLOCKED` (staging credentials required) |
| Data Collector A → Organisation A | `403 Forbidden` | `PASS` | `BLOCKED` (staging credentials required) |
| Data Analyst A → Organisation A | `403 Forbidden` | `PASS` | `BLOCKED` (staging credentials required) |
| Reviewer A → Organisation A | `403 Forbidden` | `PASS` | `BLOCKED` (staging credentials required) |
| Revoked user → Organisation A *(optional)* | `403 Forbidden` | `PASS` | `BLOCKED` (optional account) |
| Unauthenticated caller → Organisation A | `401 Unauthorized` | `PASS` | `BLOCKED` (staging credentials required) |
| Spoofed `requesterId`, `role`, `actorId`, `updatedBy` | `403 Forbidden` | `PASS` | `BLOCKED` (staging credentials required) |
| PostgREST RLS cross-org read isolation (`Admin A` -> Bluewing, `Collector B` -> Northstar) | `200 OK` with `0` rows | `PASS` | `BLOCKED` (staging credentials required) |

### 2.2 Seed Integrity, Read-Only Verify & Safe Reset Controls

| Check | Expected Behaviour | Automated Harness (`stagingHarness.test.ts`) | Live Supabase Staging |
|---|---|---|---|
| `npm run staging:seed` membership & schema integrity | Verifies pre-provisioned `organisation_memberships` for all required test accounts (never auto-creates/updates memberships; fails fast before snapshot/backfill on missing or wrong org/role/status), sends `airline_codes`/`regulatory_framework`/`status` (no `iata_code`), uses separate `Admin A` & `Admin B` UUIDs, saves via 7-arg `save_workspace_with_audit` | `PASS` | `BLOCKED` (staging credentials required) |
| Repeated `npm run staging:seed` idempotency | Skips snapshot write when checksum matches; zero duplicate audit events | `PASS` | `BLOCKED` (staging credentials required) |
| `npm run staging:verify` strict read-only guarantee | Zero DB mutations; before & after SHA-256 DB fingerprints match | `PASS` | `BLOCKED` (staging credentials required) |
| `npm run staging:reset -- --confirm-staging-reset` | Refuses non-staging / unconfirmed runs; deletes scoped strictly to staging orgs across approved mutable tables only; **preserves schema, applied migrations, `migration_history`, `organisations`, `organisation_memberships`, and `audit_events`** | `PASS` | `BLOCKED` (staging credentials required) |
| Authoritative legacy audit deduplication | Production edits freeze embedded `auditEvents`; `migrate_embedded_audit_events_v2` deduplicates deterministic matches | `PASS` | `BLOCKED` (staging credentials required) |
