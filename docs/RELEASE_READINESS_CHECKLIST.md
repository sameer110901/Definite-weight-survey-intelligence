# Release Readiness & Stage F / F.1 Sign-Off Checklist

**Application:** Definite Weight — Survey Intelligence Engine  
**Baseline Date:** 2026-12-20  
**Regulatory Reference:** EASA Easy Access Rules for Air Operations, Revision 24 (March 2026) — AMC2 / GM2 / GM3 CAT.POL.MAB.100(e), plus Commission Implementing Regulation (EU) 2026/2758 scope check (Dec 2026)  
**Important Notice:** This software produces traceable survey evidence and calculations. It does **not** claim official EASA approval, certification, GDPR compliance, live Supabase execution verification, 50,000-record JSON snapshot readiness, or physical Smart Station hardware validation.

---

## Stage F.1 Summary (F.1.0–F.1.7)

| Stage | Scope | Status |
|---|---|---|
| **F.1.0** | Clean baseline backup (`.aistudio/backups/stage_f1_0_baseline.tar.gz`) | **DONE** |
| **F.1.1** | Rapid `A → B → C` organisation switch-intent hardening, pending-save timer cancellation, session-expiry guards & `AppProvider` integration tests | **DONE & TESTED** |
| **F.1.2** | Authoritative append-only `public.audit_events`, server-derived actor/UTC, atomic `save_workspace_with_audit` RPC & idempotent legacy migration (`202612200001`) | **DONE & TESTED** (live DB execution BLOCKED) |
| **F.1.3** | Checked-baggage nearest `0.5 kg` rounding, fail-closed baggage sufficiency across survey types & separated sufficiency vs standard-mass eligibility | **DONE & TESTED** |
| **F.1.4** | Canonical flight-instance cluster keys (`date::flight::route::dir`), unmerged missing flight IDs, baggage clustering & verified complete-manifest 84th-percentile M/F ratio evidence | **DONE & TESTED** |
| **F.1.5** | Explicit `AircraftCategory` (`aeroplane` / `helicopter` / `other` / `unknown`) gating revised standard masses while allowing descriptive stats, UI prompts & PDF/report notices | **DONE & TESTED** |
| **F.1.6** | `12 MB` interim `/api/workspace*` cap (`~10k` records), `256 KB` cap on general `/api/*`, additive 10-table PostgreSQL schema + backfill/parity SQL (`202612200002`), `PerSurveyCalculationCache`, chunked CSV parser, async PDF export job & regulatory register UI | **DONE & TESTED** (live DB execution BLOCKED) |
| **F.1.7** | Frozen install, full 106-test regression, TypeScript lint, production client/server builds, production HTTP server smoke test & byte-identical F2 SQL check | **DONE** |
| **F.2** | Restricted `verify_normalized_parity` & `save_workspace_with_audit` (`service_role` only), publishable/secret key support, server-only approval transition validation, production audit deduplication (`migrate_embedded_audit_events_v2` & UI sync), staging guardrails & two-org synthetic seed | **DONE & TESTED** (live Supabase DB execution pending staging credentials) |

---

## Verification & Release Matrix

| # | Requirement | Status | Evidence |
|---|---|---|---|
| 1 | Frozen-lockfile install reproducible | **PASS** | `bun install --frozen-lockfile` / `npm ci` exited `0` |
| 2 | Automated test suite | **PASS** | `bun run test` (all 106 baseline scenarios + Stage F.2 security/deduplication/staging suites passed) |
| 3 | TypeScript validation | **PASS** | `bun run lint` (`tsc --noEmit`) → **0 errors** |
| 4 | Production frontend & backend builds | **PASS** | `bun run build` → `dist/` + `dist-server/server.mjs` |
| 5 | `202612190001_stage_f2_rbac_and_audit_hardening.sql` preserved | **PASS** | SHA-256 `c973e11f27ff5420016b2306446c0c94d834f95361f83b2f1065bfebf18e0b02` preserved byte-identical |
| 6 | Route-scoped payload enforcement | **PASS** | `/api/workspace` accepts 10,000-record (~5–9 MB) payload (`200`) and rejects `>12 MB` (`413`); non-workspace routes reject `>256 KB` (`413`) |
| 7 | Restricted RPC & endpoint authorization (`202612200003`) | **PASS** (local/SQL static) | `verify_normalized_parity(text)` dropped; privileged RPCs restricted to `service_role`; `POST /api/admin/workspaces/verify-normalized-parity` matrix verified |
| 8 | Authoritative audit deduplication & zero client duplication | **PASS** | Production edits freeze embedded `AppState.auditEvents`; `migrate_embedded_audit_events_v2` deduplicates exact/deterministic matches and stops repeated migration banners |
| 9 | Staging guardrails & modern key format | **PASS** | Supports `SUPABASE_PUBLISHABLE_KEY` / `sb_secret_*`, blocks leaked `VITE_*` secrets, blocks staging->prod project ref |
| 10 | **Live Supabase Staging E2E (`npm run staging:seed && npm run staging:verify`)** | **BLOCKED — Credentials Not Configured** | Requires live EU Supabase staging `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`, and test role accounts |
| 11 | **Physical Smart Station hardware integration** | **BLOCKED** | No physical scale/scanner hardware connected; UI remains explicitly labelled **Simulator Mode (Mode A / `1.4.2-sim`)** |
| 12 | **50,000-record JSON snapshot storage** | **EXCLUDED** | Exceeds `12 MB` interim JSON cap (`413`); requires normalised PostgreSQL rollout (`202612200002`) |

---

## SQL Migrations (Order of Application)
1. `supabase/migrations/202612180001_initial_schema.sql`
2. `supabase/migrations/202612180002_phase2_security_hardening.sql`
3. `supabase/migrations/202612190001_stage_f2_rbac_and_audit_hardening.sql` *(untouched)*
4. `supabase/migrations/202612200001_stage_f1_authoritative_audit.sql`
5. `supabase/migrations/202612200002_stage_f1_normalized_tables.sql`
6. `supabase/migrations/202612200003_stage_f2_security_and_audit_hardening.sql`

---

## Required Server Configuration
- `APP_ENV` (`staging` or `production`)
- `SUPABASE_URL` (HTTPS origin)
- `SUPABASE_PUBLISHABLE_KEY` (or legacy `SUPABASE_ANON_KEY`)
- `SUPABASE_SECRET_KEY` (or legacy `SUPABASE_SERVICE_ROLE_KEY`; server-only, never exposed to Vite/browser)
- `SUPABASE_PROJECT_REF`, `ALLOWED_STAGING_PROJECT_REF`, `PROHIBITED_PRODUCTION_PROJECT_REF`
- `SMART_STATION_INGEST_API_KEY` *(min 16 chars; legacy single-key fallback when registry is empty)*
- `SMART_STATION_REGISTRY_JSON` *(recommended for multi-tenant deployments: `{ "<stationId>": { "organisationId": "<orgId>", "apiKey": "<secret>" } }`)*
- `TELEMETRY_ORGANISATION_ID` *(optional fallback for single-org legacy deployments)*

---

## Next Steps Before Production Release
1. **Execute Live Supabase Staging Verification:** Follow `docs/STAGING_ENVIRONMENT_SETUP.md` (`supabase db push` -> `npm run staging:seed` -> `npm run staging:verify`).
2. **Normalised Cutover (>10,000 Records):** Complete read/write cutover to paginated normalised endpoints backed by `202612200002_stage_f1_normalized_tables.sql`.
3. **Physical Hardware Acceptance:** Validate physical weighing equipment against `/api/v1/stations/*`.
4. **Regulatory & Privacy Sign-Off:** Obtain airline Quality/Compliance & DPIA sign-off before live passenger collection.

## Rollback Runbook
- **Application code:** Restore `.aistudio/backups/stage_f2_0_baseline.tar.gz` (or revert commit) and rebuild.
- **Browser demo workspace:** Restore exported backup JSON via **Settings → Restore Backup JSON**.
- **Cloud database:** Stage F.2 schema (`audit_migration_state`, `legacy_audit_event_mappings`) is additive; `workspace_snapshots.revision` and `audit_events` remain append-only.

