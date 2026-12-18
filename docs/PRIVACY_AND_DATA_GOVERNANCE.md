# Privacy, Data Flows & Governance — Definite Weight

> **Important compliance statement:** Hosting this application or its database in an EU region does **not** by itself establish GDPR compliance. This document describes the technical privacy safeguards implemented in the codebase and lists the organisational/legal steps required before processing real airline passenger data.

## 1. Data Minimisation & Pseudonymisation

### Stored operational fields
- Survey metadata (reference ID, route, aircraft type, season, seating capacity, methodology profile snapshot).
- Pseudonymous measurement IDs (`PM-...`, `BM-...`, `SS-...`).
- Measured mass (kg/lb original value preserved), passenger category (`Male`, `Female`, `Adult (All)`, `Child`, `Infant`), weighing-unit structure (`adult_alone`, `adult_with_infant`, `child_own_seat`, `legacy_infant_review`), and clothing/belongings/hand-baggage inclusion flags (`Yes`, `No`, `Unknown`).
- Operational flight reference (`flightId`, `flightNumber`, route, direction, date), station ID, calibration status, and timestamp.
- Immutable correction audit trail (actor role, timestamp, entity ID, reason/summary).

### Discarded / prohibited fields
- Passenger names, first/last names, passport/ID numbers, booking references (PNRs), ticket numbers, email addresses, seat assignments (where unnecessary), and raw boarding-pass barcode payloads are **stripped at ingestion** by both the browser BCBP parser and the server gateway (`src/server/stationGateway.ts`).
- `discardedPiiFields` records the names of stripped keys only — never their values.

## 2. Data Flows

1. **Demo Mode (current default when Supabase is unconfigured)**
   - Browser React SPA ↔ Browser `localStorage` (`definite_weight_workspace_v2`, legacy `v1`).
   - Synthetic demonstration data only; never sent to external airline systems.
2. **Production Mode (when Supabase secrets are configured)**
   - Browser React SPA → Express backend (`/api/workspace*`, `/api/stations/*`) with verified `Authorization: Bearer <token>` held in memory only (never stored in `localStorage`/`sessionStorage`).
   - Express backend → Supabase Auth (`/auth/v1/user`) for token verification and Supabase PostgREST/RPC using the caller's JWT so PostgreSQL Row Level Security (RLS) remains enforced.
   - Physical Smart Stations → Express `/api/v1/stations/*` authenticated with separate machine token (`SMART_STATION_INGEST_API_KEY`, min 16 chars) → optional idempotent persistence to `station_telemetry_events` (`TELEMETRY_ORGANISATION_ID`).

## 3. Access Control & Secrets Hygiene

- Five authoritative server-side roles (`Administrator`, `Survey Manager`, `Data Analyst`, `Data Collector`, `Reviewer`) enforced on `/api/workspace*`.
- Organisation membership verified server-side and enforced via PostgreSQL RLS helpers (`is_org_member`, `has_org_role`).
- When Supabase is configured, `/api/stations/events`, `/api/stations/stream`, `/api/stations/verify`, and `/api/stations/pull-upstream` also require verified Bearer authentication and active organisation membership.
- `SUPABASE_SERVICE_ROLE_KEY` and `SMART_STATION_INGEST_API_KEY` remain strictly server-side and are never referenced in `VITE_*` variables or client bundles.
- Production startup environment validator logs warnings/errors without printing secret values.
- Error handlers return generic messages without stack traces.

## 4. Retention, Export & Controlled Deletion

- **Retention policy:** Configurable per workspace in Settings (`retentionDays`, default 365 days). Automated purge jobs are **not** yet active in the current snapshot architecture and must be scheduled operationally before live airline use.
- **Export:** Full workspace JSON backups (Settings → Export Workspace JSON / archival Backup JSON per detected local key with SHA-256 checksum) and PDF/CSV evidence bundles.
- **Deletion:**
  - Local demo data: manual browser reset (`Reset Demo Workspace`) or browser storage clearing. Local storage is never auto-deleted during migration.
  - Production database: controlled deletion by an authorised database administrator with cascading foreign keys per `organisation_id`, preserving legal audit records as required by the operator's aviation retention schedule.

## 5. Backup & Recovery

- **Code baseline archive (this environment):** `/tmp/definite-weight-baseline.tar.gz`.
- **Pre-migration client backup:** Downloadable `definite-weight-local-migration-backup` JSON envelope containing canonical SHA-256 checksum and record counts.
- **Database schema versioning:** Managed via `supabase/migrations/202612180001_initial_schema.sql`. Enable automated point-in-time recovery (PITR) and encrypted daily backups in Supabase before live airline pilot operation.
- **Future normalised tables:** See `docs/DATABASE_NORMALIZATION_PATH.md` for migrating from JSONB snapshots to individual relational tables prior to high-volume concurrent collection.

## 6. Requirements Before Processing Real Airline Passenger Data

Before connecting actual passenger surveys or production kiosks:
1. Execute a Data Processing Agreement (DPA) with hosting/database vendors and complete a Data Protection Impact Assessment (DPIA) under applicable law (e.g. GDPR).
2. Confirm legal basis, passenger notice signage, opt-out/non-replacement protocol, and retention schedule with the operator's Data Protection Officer (DPO).
3. Restrict Supabase project access with MFA, audit logs, TLS-only endpoints, and rotation schedule for `SMART_STATION_INGEST_API_KEY` and service-role keys.
4. Obtain explicit operator Quality/Compliance sign-off on methodology assumptions, equipment calibration certificates, and authority submission documents (this software does **not** certify regulatory approval).
