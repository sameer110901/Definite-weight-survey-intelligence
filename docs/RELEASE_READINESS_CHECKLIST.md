# Production Readiness & Definition of Done Checklist

**Application:** Definite Weight — Survey Intelligence Engine
**Regulatory Reference:** EASA Easy Access Rules for Air Operations, Revision 24 (March 2026) — AMC2 / GM2 / GM3 CAT.POL.MAB.100(e)
**Note:** This software generates traceable survey evidence. It does **not** claim official EASA approval, certification, or GDPR compliance.

## Definition of Done Matrix (Part 12)

| # | Requirement | Status | Verification Evidence |
|---|---|---|---|
| 1 | Original application remains functional | PASS | All 10 pages preserved; Phase 2 browser check on Overview, Settings, Sampling Planner, Statistical Analysis & Data Collection passed with 0 console errors |
| 2 | Existing surveys & measurements preserved | PASS | `engine.test.ts` migration & seed tests pass; `useAppStore()` API remains fully compatible |
| 3 | Demo and production modes clearly separated | PASS | `DEMO Local` badge, HttpOnly cookie auth proxy (`/api/auth/*`), zero manual `localStorage` tokens, zero silent demo fallback in `workspaceRepository.ts` |
| 4 | Production data centrally persisted | READY (awaiting live Supabase secrets) | `AppProvider` connected to `createWorkspaceRepository`; `202612180001` & `202612180002_phase2_security_hardening.sql` verified via unit/contract tests; live Supabase E2E pending env vars |
| 5 | Authenticated users access authorised org workspace | READY (awaiting live Supabase secrets) | `/api/auth/login`, `/refresh`, `/logout`, `/session`, `/api/organisations` use `HttpOnly; Secure; SameSite=None; Partitioned` cookies + `requireSameOrigin`; two-user collaboration & 3rd-user `403` tested in-memory |
| 6 | Role permissions enforced server-side | PASS | `validateWorkspaceWritePermissions()` enforces section-level RBAC (blocks Data Collector from org/settings/users/surveys/devices/reports); direct `INSERT`/`UPDATE` policies dropped in SQL |
| 7 | Stale revisions cannot overwrite newer data | PASS | Hardened `save_workspace_snapshot_optimistic` RPC checks `auth.uid()` & `p_updated_by`, revokes `PUBLIC`/`anon`, returns `HTTP 409` on conflict |
| 8 | Legacy data migrated safely | PASS | Explicit confirmation UI in Settings (with counts & optional overwrite toggle); read-only local backup preserved; SHA-256 verification |
| 9 | Regulatory statistical calculations testable | PASS | `regulatory.test.ts`: manual GM2 `er = (1.96×s×100)/(√n×mean)`, immutable EASA constants (`valid: false` on violation), AMC2 80/20 & 50/50 vs GM3 ≥100-flight 84% rule |
| 10 | Infant paired weighing & sampling metadata | PASS | Connected into Data Collection entry form, Record Inspector modal, table badges, and persistence (`weighingUnitType`, `pairedInfantCount`, `occupiesOwnSeat`, `selectionMethod`, `selectionProbability`, `samplingStratum`, `samplingEligible`, `selectionOutcome`, `aPrioriProvenance`) |
| 11 | Equipment validation explicit | PASS | `eligibility.ts` & `dataQuality.ts` evaluate `evaluateDeviceRegulatoryCompliance()` at actual measurement load/date; non-compliant passenger readings excluded from `surveyEligible` while preserving raw record |
| 12 | Sampling limitations disclosed | PASS | Descriptive Student's *t* CI, EASA GM2 `er`, and unadjusted flight-cluster limitation distinguished in Statistical Analysis, Sampling Planner, reports, and PDF exports |
| 13 | Station telemetry persistent | READY (awaiting live Supabase secrets) | Multi-tenant `TelemetryPersistenceQueue` with retries, deduplication, failure counters (`/api/health`, `/api/stations/readiness`), and startup `restorePersistedEvent()` replay |
| 14 | Production startup & >256 KB payloads | PASS | Route-scoped Express JSON parser (`2mb` for `/api/workspace*`, `256kb` elsewhere); prod smoke test confirmed `/api/health` 200, `/api/workspace` 503 (320 KB payload — no `413`), `/settings` 200, `/api/unknown` 404 |
| 15 | Existing and new automated tests pass | PASS | `bun install --frozen-lockfile`, `tsc --noEmit`, `compile_applet`, `npm test` (63/63 passed), `npm run build` (`dist/` + `dist-server/server.mjs`) |
| 16 | No secrets in frontend code or source control | PASS | Zero access tokens in `localStorage` or JSON auth responses; `.env*` gitignored except `.env.example` |
| 17 | No fake claims of approval or live hardware | PASS | Live Supabase & physical Smart Station hardware E2E explicitly marked pending server secrets |

## Deployment & Rollback Runbook

### Build & Start (Reproducible Bun Lockfile)
```bash
bun install --frozen-lockfile
npm run lint
npm test
npm run build
NODE_ENV=production PORT=3000 npm start
```
*(Note: repository tracks `bun.lock`; no `package-lock.json` is committed.)*

### Required Production Environment Variables
- `SUPABASE_URL` (HTTPS origin only)
- `SUPABASE_ANON_KEY`
- `SUPABASE_SERVICE_ROLE_KEY` (server-side only, required for background telemetry persistence)
- `TELEMETRY_ORGANISATION_ID` (optional fallback for unscoped legacy stations; multi-tenant stations carry `organisationId`)
- `SMART_STATION_INGEST_API_KEY` (minimum 16 characters, server-side only)
- Optional frontend build vars: `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` (never put service-role key in `VITE_*`)

### Health Checks
- `GET /api/health` → `200 { ok: true, status: "healthy", storageMode, inboundGatewayArmed }`
- `GET /api/storage/status` → `200` non-secret configuration report
- `GET /api/v1/health` → `200` station gateway health

### Rollback
- **Application code:** Restore `/tmp/definite-weight-baseline.tar.gz` (or revert Git commit) and rebuild.
- **Browser workspace:** Restore downloaded JSON backup via Settings → **Restore Backup JSON**.
- **Database:** Follow Supabase PITR backup restore; snapshot revisions are preserved monotonically.
