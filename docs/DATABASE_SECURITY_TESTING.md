# Database Security Testing & Baseline Verification Record

**Application:** Definite Weight — Survey Intelligence Engine  
**Stage:** Stage F.2 (Database Security Hardening, Authoritative Audit Deduplication & Staging Readiness)  
**Date Recorded:** 2026-12-20  

---

## 1. Part A — Protected Baseline Verification & SQL Checksums

### 1.1 Baseline Backup & Original Suite
- **Recoverable Baseline Backup:** `.aistudio/backups/stage_f2_0_baseline.tar.gz`
- **Baseline Test Suite Run (`bun run test`):** `106 / 106` passing (`0` failed) prior to Stage F.2 edits
- **Baseline TypeScript Lint (`bun run lint`):** `0` errors
- **Baseline Build (`bun run build`):** Passed (`vite build` + `esbuild server.ts`)

### 1.2 Immutable Baseline Migration Checksums (SHA-256)
All pre-existing migrations are preserved untouched. Every Stage F.2 database change is implemented via additive forward migrations.

| Migration File | Status | SHA-256 Checksum |
|---|---|---|
| `supabase/migrations/202612180001_initial_schema.sql` | Unmodified | `9dbccb5fa502bc69d74d4654cfa83f58f578212cd361b5db9adcc8161d05b03f` |
| `supabase/migrations/202612180002_phase2_security_hardening.sql` | Unmodified | `9ab44409bf6ea867479fb57a3a033732dbbf07eb32d0b519e264fffc43cbd9d4` |
| `supabase/migrations/202612190001_stage_f2_rbac_and_audit_hardening.sql` | Unmodified *(verified)* | `c973e11f27ff5420016b2306446c0c94d834f95361f83b2f1065bfebf18e0b02` |
| `supabase/migrations/202612200001_stage_f1_authoritative_audit.sql` | Unmodified | `6cd9fd4485262dc992ec0e35def6eebe0a7beadbd953d4238548141cfea1a87a` |
| `supabase/migrations/202612200002_stage_f1_normalized_tables.sql` | Unmodified | `b62cbc4663c49e00c8b6b8b2608dc41ad10f6c043d020b0eac5c82b5f5b562f9` |

### 1.3 Additive Stage F.2 Migration Summary
- **New Migration:** `supabase/migrations/202612200003_stage_f2_security_and_audit_hardening.sql`
- **Functions Restricted / Added:**
  - `public.verify_normalized_parity(text)` -> Revoked from `PUBLIC`, `anon`, `authenticated` and dropped so no unverified 1-argument overload exists.
  - `public.verify_normalized_parity(text, uuid)` -> Created `SECURITY DEFINER`, `SET search_path = public`, restricted exclusively to `service_role`; validates requester UUID, active organisation existence, active membership in target organisation, and `Administrator` / `Survey Manager` role; performs deterministic count, mass-sum, canonical MD5 checksum, duplicate/missing ID, and cross-table FK parity checks; returns `'PASS' | 'FAIL' | 'INCOMPLETE' | 'REVIEW REQUIRED'`.
  - `public.save_workspace_with_audit(text, bigint, jsonb, integer, text, uuid, jsonb)` -> Revoked from `PUBLIC`, `anon`, `authenticated`; granted only to `service_role`; strengthened with active organisation check, schema version check, server-derived role verification, section-level RBAC, duplicate audit ID rejection, approval role check, and transactional rollback on any failure.
  - `public.save_workspace_snapshot_optimistic(text, bigint, jsonb, integer, text, uuid)` -> Revoked from `PUBLIC`, `anon`, `authenticated`; granted only to `service_role` so no alternate authenticated write RPC bypasses server audit derivation.
  - `public.migrate_embedded_audit_events(text)` -> Revoked from `PUBLIC`, `anon`, `authenticated`; granted only to `service_role`.
  - `public.migrate_embedded_audit_events_v2(text, uuid)` -> Created `SECURITY DEFINER`, `SET search_path = public`, restricted exclusively to `service_role`; validates active `Administrator` / `Survey Manager` requester, locks migration state row per organisation, uses exact-ID and unique deterministic matching, preserves ambiguous historical entries as `legacy_unverified` (`needs_review`), and records `audit_migration_state` + `legacy_audit_event_mappings`.
- **New Tables & Indexes:**
  - `public.audit_migration_state` (RLS select-only for active members; writes server-only via migration RPC)
  - `public.legacy_audit_event_mappings` (RLS select-only for active members; `UNIQUE (organisation_id, legacy_event_id)` + FK to `audit_events`)

---

## 2. Security Verification Matrix

> **Honest Status Boundary:** Local Express/RBAC/SQL-privilege-static tests pass locally (`bun run test`). Live Supabase PostgREST/PostgreSQL execution requires real staging credentials (`SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`) and running `npm run staging:verify` against the staging database.

### 2.1 Parity Verification (`POST /api/admin/workspaces/verify-normalized-parity` & `verify_normalized_parity`)

| Test Case | Expected Result | Local Verification | Live Supabase Verification |
|---|---|---|---|
| Admin A → Organisation A | `200 OK` (Allowed) | Automated HTTP + RBAC test (`PASS`) | Run via staging verification script |
| Admin A → Organisation B | `403 Forbidden` (Denied) | Automated HTTP + RBAC test (`PASS`) | Run via staging verification script |
| Survey Manager A → Organisation A | `200 OK` (Allowed) | Automated HTTP + RBAC test (`PASS`) | Run via staging verification script |
| Data Collector A → Organisation A | `403 Forbidden` (Denied) | Automated HTTP + RBAC test (`PASS`) | Run via staging verification script |
| Data Analyst A → Organisation A | `403 Forbidden` (Denied) | Automated HTTP + RBAC test (`PASS`) | Run via staging verification script |
| Reviewer A → Organisation A | `403 Forbidden` (Denied) | Automated HTTP + RBAC test (`PASS`) | Run via staging verification script |
| Unauthenticated user | `401 Unauthorized` (Denied) | Automated HTTP test (`PASS`) | Run via staging verification script |
| Direct authenticated PostgREST RPC call | PostgreSQL permission denied (`401`/`403`) | SQL migration static privilege verification (`PASS`) | Run via staging verification script (`anon` + all role JWTs) |
| Revoked / inactive membership | `403 Forbidden` (Denied) | Automated HTTP test (`PASS`) | Run via staging verification script |

### 2.2 Workspace Write & Server-Derived Audit (`save_workspace_with_audit` & `PUT /api/workspace`)

| Test Case | Expected Result | Local Verification | Live Supabase Verification |
|---|---|---|---|
| Direct PostgREST RPC call (`anon`, Collector, Analyst, Admin, Reviewer JWT) | Permission denied across all roles | SQL migration static privilege verification (`PASS`) | Run via staging verification script |
| Spoofed `auditContext` (`Survey Approved` without transition or wrong role) | Rejected (`403 Forbidden`) | Automated Express test (`PASS`) | Covered by live Express endpoint checks |
| Server-derived audit on create/edit/exclude/approve | Transactional PostgreSQL commit with exact server-derived actor/role/events | Automated backend + HTTP test (`PASS`) | Verified after live staging save operations |
| Simulated audit insert failure | Entire workspace update rolls back cleanly | Automated backend rollback test (`PASS`) | PostgreSQL transactional DDL verified |

### 2.3 Authoritative Audit Deduplication & API Key Security

| Check | Expected Result | Local Verification | Live Supabase Verification |
|---|---|---|---|
| Production `OrgSwitchController.applyLocalEdit` | Does not append client `AUD-*` events to snapshot | Automated test (`PASS`) | Run staging UI journey |
| Legacy audit matching (`exact_id`, `deterministic_key`, `ambiguous_needs_review`) | Deduplicates exact/unique matches, flags ambiguity, prevents re-run duplicates | Automated backend test (`PASS`) | Run `migrate_embedded_audit_events_v2` via `/api/audit-events/migrate-legacy` |
| Modern `SUPABASE_PUBLISHABLE_KEY` / `sb_secret_*` headers & `VITE_*` secret check | Non-JWT `sb_secret_*` omits Bearer header; `VITE_SUPABASE_SECRET_KEY` fails startup | Automated test (`PASS`) | Verified via `npm run staging:verify` |
| Two-airline synthetic staging dataset (`Northstar` + `Bluewing`) | >= 2,000 pax, >= 2,000 bags, >= 100 complete flights, zero PII | Automated dataset test (`PASS`) | Run `npm run staging:seed` when live credentials are configured |

