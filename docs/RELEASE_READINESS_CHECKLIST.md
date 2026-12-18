# Production Readiness & Definition of Done Checklist

**Application:** Definite Weight — Survey Intelligence Engine
**Regulatory Reference:** EASA Easy Access Rules for Air Operations, Revision 24 (March 2026) — AMC2 / GM2 / GM3 CAT.POL.MAB.100(e)
**Note:** This software generates traceable survey evidence. It does **not** claim official EASA approval, certification, or GDPR compliance.

## Definition of Done Matrix (Part 12)

| # | Requirement | Status | Verification Evidence |
|---|---|---|---|
| 1 | Original application remains functional | PASS | All 10 pages render cleanly with zero console/page errors; `useAppStore()` interface preserved |
| 2 | Existing surveys & measurements preserved | PASS | `engine.test.ts` Test 14 (`v1`→`v2` migration) & Test 15 (seed scenarios) pass |
| 3 | Demo and production modes clearly separated | PASS | `DEMO Local` badge in header, explicit DEMO banner, disabled Migrate button in demo mode, zero silent demo fallback in `workspaceRepository.ts` |
| 4 | Production data centrally persisted | READY (awaiting live Supabase secrets) | `supabase/migrations/202612180001_initial_schema.sql`, `/api/workspace*`, and `SupabasePostgrestWorkspaceBackend` verified with mocked & in-memory contract tests |
| 5 | Authenticated users access authorised org workspace | READY (awaiting live Supabase secrets) | Server verifies Bearer JWT via `/auth/v1/user` and checks active `organisation_memberships`; fails closed with `503`/`401`/`403` |
| 6 | Role permissions enforced server-side | PASS | `ROLE_PERMISSIONS_SERVER` enforced on `/api/workspace*` and active membership enforced on production `/api/stations/*` read/verify/pull routes |
| 7 | Stale revisions cannot overwrite newer data | PASS | Atomic `save_workspace_snapshot_optimistic` SQL RPC + `HTTP 409` conflict handling tested in `supabaseWorkspace.test.ts` |
| 8 | Legacy data migrated safely | PASS | `detectLocalWorkspaces`, `buildLocalWorkspaceBackupJson` (SHA-256), `verifyMigrationIntegrity`, and idempotent `migration_history` check |
| 9 | Regulatory statistical calculations testable | PASS | `regulatory.test.ts`: 39/40/>40 seats, 1%/2% accuracy, `z=1.96`, mandatory 95% regulatory mode vs internal sensitivity mode |
| 10 | Infant paired weighing handled correctly | PASS | `adult_with_infant` unit counts as 1 observation / 2 people, never invents infant mass, flags legacy standalone `Infant` records |
| 11 | Equipment validation explicit | PASS | `equipmentCompliance.ts`: 150 kg min capacity, 500 g graduation, 0.5% or 200 g tolerance, calibration validity on measurement date |
| 12 | Sampling limitations disclosed | PASS | Unadjusted SE/CI clearly labelled, cluster warning, `samplingProbabilityDisclosure` avoids false SRS claims |
| 13 | Station telemetry persistent | READY (awaiting live Supabase secrets) | `persistTelemetryEvent` / `loadTelemetryEvents` wired in `server.ts` when `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, and `TELEMETRY_ORGANISATION_ID` are set |
| 14 | Production startup works | PASS | `npm run build` outputs `dist/index.html` + `dist-server/server.mjs`; `NODE_ENV=production node dist-server/server.mjs` verified serving `/api/health`, `/api/storage/status`, SPA `/`, JSON `404`, fail-closed `503` |
| 15 | Existing and new automated tests pass | PASS | Executed `npm test`, `npm run lint`, and `compile_applet` (see Stage 5 & 6 report) |
| 16 | No secrets in frontend code or source control | PASS | Static grep clean; `.env*` gitignored except `.env.example`; `VITE_*` contains no service-role keys |
| 17 | No fake claims of approval or live hardware | PASS | `engine.test.ts` Test 12 asserts no approval language in PDF; simulator vs real hardware strictly guarded |

## Deployment & Rollback Runbook

### Build & Start
```bash
npm ci
npm run lint
npm test
npm run build
NODE_ENV=production PORT=3000 npm start
```

### Required Production Environment Variables
- `SUPABASE_URL` (HTTPS origin only)
- `SUPABASE_ANON_KEY`
- `SUPABASE_SERVICE_ROLE_KEY` (server-side only, required for background telemetry persistence)
- `TELEMETRY_ORGANISATION_ID` (enables persistent `station_telemetry_events` writes)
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
