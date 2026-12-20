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

---

## Verification & Release Matrix

| # | Requirement | Status | Evidence |
|---|---|---|---|
| 1 | Frozen-lockfile install reproducible | **PASS** | `bun install --frozen-lockfile` exited `0` |
| 2 | Automated test suite | **PASS** | `bun run test` → **106 / 106 passed, 0 failed** (`5` suites, `3.81 s`) |
| 3 | TypeScript validation | **PASS** | `bun run lint` (`tsc --noEmit`) → **0 errors** |
| 4 | Production frontend & backend builds | **PASS** | `bun run build` → `dist/` (`820 ms`, code-split chunks) + `dist-server/server.mjs` (`134.2 kb`, `19 ms`) |
| 5 | `202612190001_stage_f2_rbac_and_audit_hardening.sql` preserved | **PASS** | Byte-identical comparison against `.aistudio/backups/stage_f1_0_baseline.tar.gz` (`cmp -s`) passed |
| 6 | Route-scoped payload enforcement | **PASS** | `/api/workspace` accepts 10,000-record (~5–9 MB) payload (`200`) and rejects `>12 MB` (`413`); non-workspace routes reject `>256 KB` (`413`) |
| 7 | Production & dev server HTTP smoke test | **PASS** | `dist-server/server.mjs` (`NODE_ENV=production`) & dev server returned `200` for `/api/health`, `/api/storage/status`, `/api/stations/readiness`, `/api/v1/health`, SPA routes & `404` for `/api/unknown-route` *(no headless Chromium binary installed in container for F.1.7 live DOM pass; React `AppProvider` integration verified in suite)* |
| 8 | Zero tokens in `localStorage` architecture | **PASS** | Client auth uses HttpOnly/SameSite=None cookies; `localStorage` limited to workspace backup/demo state (`definite_weight_workspace_v2`) |
| 9 | Organisation isolation & rapid switching | **PASS** | Stage F1 + F.1.1 tests (rapid `A→B→C`, timer cancellation, session expiry, `AppProvider` integration) |
| 10 | Authoritative audit immutability & RBAC | **PASS** (local/SQL static) | Stage F2 + F.1.2 tests & SQL checks (`202612190001` & `202612200001`) blocking Admin edit/delete, browser direct insert, spoofing & non-atomic commit |
| 11 | Checked-baggage `0.5 kg` & applicability gating | **PASS** | Stage F.1.3–F.1.5 tests: `0.5 kg` rounding, fail-closed baggage gates, 100-flight manifest 84% check, helicopter/`unknown` revised-mass blocking |
| 12 | Performance, caching, chunked CSV & async PDF jobs | **PASS** | Stage F.1.6 tests: `PerSurveyCalculationCache`, chunked CSV progress & quarantine, regulatory register preservation, 2k/10k/50k benchmark |
| 13 | **Live Supabase E2E (RLS, RPC, Auth, SQL migrations)** | **BLOCKED** | Server Secrets `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` not configured in this environment |
| 14 | **Physical Smart Station hardware integration** | **BLOCKED** | No physical scale/scanner hardware connected; UI remains explicitly labelled **Simulator Mode (Mode A / `1.4.2-sim`)** |
| 15 | **50,000-record JSON snapshot storage** | **EXCLUDED** | `50,000` records (`~38.84 MB`) exceed the `12 MB` interim JSON cap and return HTTP `413`; requires normalised PostgreSQL rollout (`202612200002`) |

---

## SQL Migrations (Order of Application)
1. `supabase/migrations/202612180001_initial_schema.sql`
2. `supabase/migrations/202612180002_phase2_security_hardening.sql`
3. `supabase/migrations/202612190001_stage_f2_rbac_and_audit_hardening.sql` *(untouched)*
4. `supabase/migrations/202612200001_stage_f1_authoritative_audit.sql`
5. `supabase/migrations/202612200002_stage_f1_normalized_tables.sql`

---

## Required Production Configuration
- `SUPABASE_URL` (HTTPS origin)
- `SUPABASE_ANON_KEY`
- `SUPABASE_SERVICE_ROLE_KEY` *(server-side only; required for background telemetry persistence & restart recovery)*
- `SMART_STATION_INGEST_API_KEY` *(min 16 chars; legacy single-key fallback when registry is empty)*
- `SMART_STATION_REGISTRY_JSON` *(recommended for multi-tenant deployments: `{ "<stationId>": { "organisationId": "<orgId>", "apiKey": "<secret>" } }`)*
- `TELEMETRY_ORGANISATION_ID` *(optional fallback for single-org legacy deployments)*

---

## Known Limitations & Recommended Next Steps
1. **Live Supabase Verification:** Provision a staging Supabase project, apply migrations `202612180001` → `202612200002`, run `backfill_workspace_to_normalized` and `verify_normalized_parity`, configure server Secrets, and execute live RLS/RPC/Auth tests across two organisations and all 5 roles.
2. **Normalised Cutover (>10,000 Records):** Before scaling concurrent multi-gate operations past `~10,000` records (`12 MB` interim cap), complete Phase D read cutover to paginated endpoints backed by `202612200002_stage_f1_normalized_tables.sql`.
3. **Physical Hardware Acceptance:** Validate a real gate weighing platform and BCBP scanner against `/api/v1/stations/*` using per-station credentials in `SMART_STATION_REGISTRY_JSON`.
4. **Regulatory & Privacy Sign-Off:** Obtain formal airline Quality/Compliance review (EASA competent authority procedures, GDPR lawful basis, DPIA, and processor agreements) prior to collecting real passenger data.
5. **Reproducible Builds:** Use `bun install --frozen-lockfile`, `bun run lint`, `bun run test`, `bun run build`, and `NODE_ENV=production PORT=3000 npm start`.

## Rollback Runbook
- **Application code:** Restore `.aistudio/backups/stage_f1_0_baseline.tar.gz` (or revert Git commit) and rebuild.
- **Browser demo workspace:** Restore exported backup JSON via **Settings → Restore Backup JSON**.
- **Cloud database:** Because `202612200002` is purely additive, rolling back normalised cutover simply reverts reads to `workspace_snapshots`; `workspace_snapshots.revision`, `audit_events`, and `calculation_runs` remain monotonic/append-only.
