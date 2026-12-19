# Release Readiness & Stage F Sign-Off Checklist

**Application:** Definite Weight — Survey Intelligence Engine  
**Baseline Date:** 2026-12-19  
**Regulatory Reference:** EASA Easy Access Rules for Air Operations, Revision 24 (March 2026) — AMC2 / GM2 / GM3 CAT.POL.MAB.100(e)  
**Important Notice:** This software produces traceable survey evidence and calculations. It does **not** claim official EASA approval, certification, GDPR compliance, live Supabase verification, or physical Smart Station hardware validation.

---

## Stage F Summary (F0–F7)

| Stage | Scope | Status |
|---|---|---|
| **F0** | Baseline backup (`.aistudio/backups/stage_f0_baseline.tar.gz`) & code audit | **DONE** |
| **F1** | Atomic organisation isolation, empty-org gating, stale-response drop & unsaved-switch protection | **DONE & TESTED** |
| **F2** | Section-level RBAC, append-only audit triggers, last-admin guard & least-privilege SQL grants (`202612190001`) | **DONE & TESTED** (live DB execution BLOCKED) |
| **F3** | Independent all-adult, male, female, and checked-baggage GM2 relative accuracy + ratio-weighted all-adult mean | **DONE & TESTED** |
| **F4** | Seat-capacity rules (`<10` to `≥40`), 100-flight / 84% alternative-ratio evidence, paired weighing units & load-dependent equipment compliance | **DONE & TESTED** |
| **F5** | Single-flight cookie refresh, provider session revocation, expiry cleanup, per-station hashed registry auth, org-scoped telemetry/SSE & dead-letter retry | **DONE & TESTED** (live DB/hardware BLOCKED) |
| **F6** | Benchmarks (`2k / 10k / 50k`), per-survey incremental memoisation, lazy route splitting (**-62%** initial JS), `import.meta.dirname` cleanup & 12-entity normalisation plan | **DONE & MEASURED** |
| **F7** | Frozen install, full test suite, TypeScript lint, prod builds, prod smoke test (>256 KB payload), 10-page browser regression & updated release docs | **DONE** |

---

## Verification & Release Matrix

| # | Requirement | Status | Evidence |
|---|---|---|---|
| 1 | Frozen-lockfile install reproducible | **PASS** | `bun install --frozen-lockfile` exited `0` |
| 2 | Automated test suite | **PASS** | `bun run test` → **86 / 86 passed, 0 failed** (`2.39 s`) |
| 3 | TypeScript validation | **PASS** | `bun run lint` (`tsc --noEmit`) → **0 errors** |
| 4 | Production frontend & backend builds | **PASS** | `bun run build` → `dist/` (`796 ms`, main chunk `744 kB` / `209 kB` gzip) + `dist-server/server.mjs` (`19 ms`) |
| 5 | Production server smoke test | **PASS** | `/api/health` `200`, `/api/storage/status` `200`, `/api/stations/readiness` `200`, `/api/v1/health` `200`, `/settings` `200`, `/api/unknown-route` `404` |
| 6 | Route-scoped payload handling | **PASS** | `320 KB` `PUT /api/workspace` → `503` (accepted by `2 MB` parser); `320 KB` `POST /api/v1/stations/measurements` → `413` (`256 KB` cap enforced) |
| 7 | Headless browser regression (all 10 pages) | **PASS** | Overview, Survey Projects, Sampling Planner, Data Collection, Smart Station, Data Quality, Statistical Analysis, Compliance & Evidence, Reports & Settings rendered with **0 console errors, 0 warnings** |
| 8 | Zero tokens in `localStorage` | **PASS** | Browser check confirmed `localStorage` contains only `definite_weight_workspace_v2` (0 auth/JWT/session keys) |
| 9 | Organisation isolation & workspace switching | **PASS** | Stage F1 tests (`A→B`, empty org, rapid switch, failed load, cross-org rejection, `save_first`) |
| 10 | Database RBAC, audit immutability & last-admin guard | **PASS** (local/SQL static) | Stage F2 adversarial tests + SQL migration checks (`202612190001_stage_f2_rbac_and_audit_hardening.sql`) |
| 11 | GM2 relative accuracy & ratio-weighted mean | **PASS** | Stage F3/F4 tests: all-adult, male, female, baggage `er`, AMC2 `80/20` & `50/50`, GM3 `≥100`-flight / `84%` rule |
| 12 | Session refresh, logout revocation & expiry cleanup | **PASS** | Stage F5 tests: single-flight refresh on concurrent `401`, no retry loop on failure, provider logout call, cookies cleared (`Max-Age=0`) |
| 13 | Multi-org Smart Station telemetry & dead-letter retry | **PASS** (local/mocked) | Per-station SHA-256 registry auth, `403` cross-org spoof block, `409` duplicate reporting, org-scoped `/api/stations/events` & `/api/stations/dead-letter`, restart replay |
| 14 | Performance measured & optimised | **PASS** | See `docs/DATABASE_NORMALIZATION_PATH.md` (`2k`: `110 ms` / `2.45 MB`; `10k`: `319 ms` / `8.71 MB`; `50k`: `1,314 ms` / `38.84 MB`) |
| 15 | **Live Supabase E2E (RLS, RPC, Auth, real 2-org users)** | **BLOCKED** | Server Secrets `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` not configured in this environment |
| 16 | **Physical Smart Station hardware integration** | **BLOCKED** | No physical scale/scanner hardware connected; UI remains explicitly labelled **Simulator Mode (Mode A / `1.4.2-sim`)** |

---

## SQL Migrations (Order of Application)
1. `supabase/migrations/202612180001_initial_schema.sql`
2. `supabase/migrations/202612180002_phase2_security_hardening.sql`
3. `supabase/migrations/202612190001_stage_f2_rbac_and_audit_hardening.sql`

*(No new SQL migrations were required for Stages F3–F7.)*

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
1. **Live Supabase Verification:** Provision a staging Supabase project, apply migrations `202612180001` → `202612190001`, configure server Secrets, and execute live RLS/RPC/Auth tests with two separate organisations and all 5 roles.
2. **Relational Normalisation (High-Volume Scaling):** Snapshot payloads reach `2.45 MB` at `2,000` measurements (exceeding the current `2 MB` JSON route limit). Follow the phased 12-table migration plan in `docs/DATABASE_NORMALIZATION_PATH.md` before concurrent multi-gate airline operations.
3. **Physical Hardware Acceptance:** Validate a real gate weighing platform and BCBP scanner against `/api/v1/stations/*` using per-station credentials in `SMART_STATION_REGISTRY_JSON`.
4. **Regulatory & Privacy Sign-Off:** Obtain formal airline Quality/Compliance review (EASA competent authority procedures, GDPR lawful basis, DPIA, and processor agreements) prior to collecting real passenger data.
5. **Reproducible Builds:** Use `bun install --frozen-lockfile`, `bun run lint`, `bun run test`, `bun run build`, and `NODE_ENV=production PORT=3000 npm start`.

## Rollback Runbook
- **Application code:** Restore `.aistudio/backups/stage_f0_baseline.tar.gz` (or revert Git commit) and rebuild.
- **Browser demo workspace:** Restore exported backup JSON via **Settings → Restore Backup JSON**.
- **Cloud database:** Restore from Supabase PITR backup; `workspace_snapshots.revision` and `audit_events` remain monotonic/append-only.
