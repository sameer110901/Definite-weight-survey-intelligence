# Release Readiness & Stage F / F.1 / F.2 Sign-Off Checklist

**Application:** Definite Weight — Survey Intelligence Engine  
**Baseline Date:** 2026-12-21  
**Regulatory Reference:** EASA Easy Access Rules for Air Operations, Revision 24 (March 2026) — AMC2 / GM2 / GM3 CAT.POL.MAB.100(e), plus Commission Implementing Regulation (EU) 2026/2758 scope check (Dec 2026)  
**Important Notice:** This software produces traceable survey evidence and calculations. It does **not** claim official EASA approval, certification, GDPR compliance, live remote Supabase execution verification, 50,000-record JSON snapshot readiness, or physical Smart Station hardware validation.

---

## Stage Summary (F.1.0–F.2.2)

| Stage | Scope | Status |
|---|---|---|
| **F.1.0** | Clean baseline backup (`.aistudio/backups/stage_f1_0_baseline.tar.gz`) | **DONE** |
| **F.1.1** | Rapid `A → B → C` organisation switch-intent hardening, pending-save timer cancellation, session-expiry guards & `AppProvider` integration tests | **DONE & TESTED** |
| **F.1.2** | Authoritative append-only `public.audit_events`, server-derived actor/UTC, atomic `save_workspace_with_audit` RPC & idempotent legacy migration (`202612200001`) | **DONE & TESTED** (live DB execution BLOCKED) |
| **F.1.3** | Checked-baggage nearest `0.5 kg` rounding, fail-closed baggage sufficiency across survey types & separated sufficiency vs standard-mass eligibility | **DONE & TESTED** |
| **F.1.4** | Canonical flight-instance cluster keys (`date::flight::route::dir`), unmerged missing flight IDs, baggage clustering & verified complete-manifest 84th-percentile M/F ratio evidence | **DONE & TESTED** |
| **F.1.5** | Explicit `AircraftCategory` (`aeroplane` / `helicopter` / `other` / `unknown`) gating revised standard masses while allowing descriptive stats, UI prompts & PDF/report notices | **DONE & TESTED** |
| **F.1.6** | `12 MB` interim `/api/workspace*` cap (`~10k` records), `256 KB` cap on general `/api/*`, additive 10-table PostgreSQL schema + backfill/parity SQL (`202612200002`), `PerSurveyCalculationCache`, chunked CSV parser, async PDF export job & regulatory register UI | **DONE & TESTED** (live DB execution BLOCKED) |
| **F.1.7** | Frozen install, full regression, TypeScript lint, production client/server builds, production HTTP server smoke test & byte-identical F2 SQL check | **DONE** |
| **F.2** | Restricted `verify_normalized_parity` & `save_workspace_with_audit` (`service_role` only), publishable/secret key support, server-only approval transition validation, production audit deduplication (`migrate_embedded_audit_events_v2`), staging guardrails & two-org synthetic seed | **DONE & TESTED** (live DB execution BLOCKED) |
| **F.2.1** | Repaired staging seed/verify/reset harness (`stagingHarness.ts`): valid 2-arg & 7-arg RPC payloads, strict `PGRST202`/400/404/200 failure classification, 7-role + Express `HttpOnly` cookie verification matrix, read-only DB SHA-256 fingerprint, schema-valid idempotent seed with separate Admin A/B actors, 104 complete flight manifests wired into Northstar sampling plan, and safe scoped `staging:reset` | **DONE & TESTED** (live remote Supabase execution BLOCKED — staging credentials not configured) |
| **F.2.2** | Staging security & reset accuracy fixes: require SQLSTATE `42501` insufficient-privilege confirmation on direct RPC probes (rejecting unverified `401`/`403` and invalid-auth `401`), remove automatic membership creation from `staging:seed` (pre-provisioned verification only), and preserve `public.migration_history` during `staging:reset` | **DONE & TESTED** (live remote Supabase execution BLOCKED — staging credentials not configured) |

---

## Verification & Release Matrix

| # | Requirement | Status | Evidence |
|---|---|---|---|
| 1 | Frozen-lockfile install reproducible | **PASS** | `bun install --frozen-lockfile` exited `0` |
| 2 | Automated test suite | **PASS** | `bun run test` — **124 / 124** scenarios passing (`0` failed) |
| 3 | TypeScript validation | **PASS** | `bun run lint` (`tsc --noEmit`) → **0 errors** |
| 4 | Production frontend & backend builds | **PASS** | `bun run build` → `dist/` + `dist-server/server.mjs` |
| 5 | Existing SQL migrations preserved byte-identical | **PASS** | All 6 SHA-256 checksums (`202612180001` through `202612200003`) verified unchanged |
| 6 | Route-scoped payload enforcement | **PASS** | `/api/workspace` accepts 10,000-record payload (`200`) and rejects `>12 MB` (`413`); non-workspace routes reject `>256 KB` (`413`) |
| 7 | Restricted RPC & endpoint authorization (`202612200003`) | **PASS** (local harness + SQL static) | Direct RPC requires verified SQLSTATE `42501` insufficient-privilege denial (invalid-auth `401`, unverified `401`/`403`, `PGRST202`, `400`, `404`, `200`, network errors fail strictly); Express HttpOnly cookie parity matrix + spoofing verified |
| 8 | Authoritative audit deduplication & zero client duplication | **PASS** | Production edits freeze embedded `AppState.auditEvents`; `migrate_embedded_audit_events_v2` deduplicates deterministically |
| 9 | Staging guardrails, pre-provisioned membership verification, idempotent seed & safe reset | **PASS** (local harness) | `staging:seed` verifies pre-provisioned memberships without auto-creation; `staging:reset` preserves `migration_history`, `organisations`, memberships & `audit_events`; fail-closed exit `2` without staging config |
| 10 | **Live Supabase Staging E2E (`npm run staging:seed && npm run staging:verify`)** | **BLOCKED — Credentials Not Configured** | Requires live EU Supabase staging `SUPABASE_URL`, keys, `ALLOWED_STAGING_PROJECT_REF`, `STAGING_EXPRESS_BASE_URL`, and 7 test role accounts |
| 11 | **Physical Smart Station hardware integration** | **BLOCKED** | No physical scale/scanner hardware connected; UI remains explicitly labelled **Simulator Mode (Mode A / `1.4.2-sim`)** |
| 12 | **50,000-record JSON snapshot storage** | **EXCLUDED** | Exceeds `12 MB` interim JSON cap (`413`); requires normalised PostgreSQL rollout (`202612200002`) |

---

## SQL Migrations (Order of Application)
1. `supabase/migrations/202612180001_initial_schema.sql`
2. `supabase/migrations/202612180002_phase2_security_hardening.sql`
3. `supabase/migrations/202612190001_stage_f2_rbac_and_audit_hardening.sql` *(immutable)*
4. `supabase/migrations/202612200001_stage_f1_authoritative_audit.sql`
5. `supabase/migrations/202612200002_stage_f1_normalized_tables.sql`
6. `supabase/migrations/202612200003_stage_f2_security_and_audit_hardening.sql` *(immutable)*

---

## Required Server Configuration
- `APP_ENV` (`staging` or `production`), `SUPABASE_URL`, `SUPABASE_PROJECT_REF`, `ALLOWED_STAGING_PROJECT_REF`, `PROHIBITED_PRODUCTION_PROJECT_REF`
- `SUPABASE_PUBLISHABLE_KEY` (or `SUPABASE_ANON_KEY`), `SUPABASE_SECRET_KEY` (or `SUPABASE_SERVICE_ROLE_KEY`; server-only)
- `STAGING_EXPRESS_BASE_URL`, `STAGING_SEED_ADMIN_A_UUID`, `STAGING_SEED_ADMIN_B_UUID`, and 7 staging account email/password pairs (see `.env.example` & `docs/STAGING_ENVIRONMENT_SETUP.md`)
- `SMART_STATION_INGEST_API_KEY` *(min 16 chars)*, `SMART_STATION_REGISTRY_JSON`, `TELEMETRY_ORGANISATION_ID`

---

## Next Steps Before Production Release
1. **Execute Live Supabase Staging Verification:** Follow `docs/STAGING_ENVIRONMENT_SETUP.md` (`supabase db push` -> `npm run staging:seed` -> `npm run staging:verify`).
2. **Normalised Cutover (>10,000 Records):** Complete read/write cutover to paginated normalised endpoints backed by `202612200002_stage_f1_normalized_tables.sql`.
3. **Physical Hardware Acceptance:** Validate physical weighing equipment against `/api/v1/stations/*`.
4. **Regulatory & Privacy Sign-Off:** Obtain airline Quality/Compliance & DPIA sign-off before live passenger collection.
