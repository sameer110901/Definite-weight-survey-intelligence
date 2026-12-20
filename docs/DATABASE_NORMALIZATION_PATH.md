# Stage F6 / F.1.6 — Performance Profile, Interim 12 MB Cap & Normalised PostgreSQL Migration Runbook

> **Status:** Expand-contract normalised DDL is prepared in `supabase/migrations/202612200002_stage_f1_normalized_tables.sql` (`workspace_snapshots` remains the active runtime store during Stage F.1 trials). No live Supabase SQL migration execution is claimed in this repository. `202612190001_stage_f2_rbac_and_audit_hardening.sql` and `202612200001_stage_f1_authoritative_audit.sql` remain intact.

---

## 1. Measured Baseline Benchmarks (Synthetic Datasets)

Measured in Bun (`v1.4.5`, Linux x64) against the production pure engines (`evaluateSurveyDataQuality`, `evaluateSurveyMeasurementEligibilities`, `analyzePassengerMeasurements`, `computeEasaGm2RelativeAccuracy`, `parseCsvText`, and `validateCsvImportRows`). Measurements include up to 2,500 checked-baggage rows alongside passenger records.

| Dataset Size (`n`) | QA Engine | Eligibility Map | Stats + GM2 | Total Engine | JSON Serialise | Snapshot Payload Size | Heap Used | CSV Parse + Validate |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| **2,000** | 68.64 ms | 34.22 ms | 7.43 ms | **110.30 ms** | 32.32 ms | **2.45 MB** | 5.6 MB | **38.09 ms** (0.10 MB CSV) |
| **10,000** | 202.01 ms | 91.96 ms | 24.66 ms | **318.63 ms** | 126.96 ms | **8.71 MB** | 18.8 MB | **138.22 ms** (0.50 MB CSV) |
| **50,000** | 831.77 ms | 408.78 ms | 73.30 ms | **1,313.85 ms** | 606.31 ms | **38.84 MB** | 209.3 MB | **542.68 ms** (2.50 MB CSV) |

### Interim `12 MB` Snapshot Ceiling vs. Normalised PostgreSQL Storage
- **`/api/workspace*` Express parser limit raised to `12 MB`** (while keeping telemetry and general `/api/*` endpoints strictly capped at `256 KB`), enabling clean `~2,000`–`~10,000` record workspaces (`2.45 MB` – `8.71 MB`) over HTTP `PUT` / `GET`.
- **`50,000` records (`~38.84 MB`) explicitly EXCEED the `12 MB` interim JSON snapshot ceiling** and return `HTTP 413`. Operators scaling beyond ~10,000–12,000 records per workspace **must** execute the normalised table rollout (`supabase/migrations/202612200002_stage_f1_normalized_tables.sql`) rather than relying on JSON snapshots.

---

## 2. Stage F6 Optimisations Applied (Zero New Dependencies)

1. **Incremental per-survey memoisation (`src/engine/selectors.ts`, `src/store/useAppStore.tsx`)**
   - Added `groupBySurveyWithStableRefs()` to preserve array identity for unmodified surveys.
   - Added per-survey caches for `qualityBySurvey` and `eligibilityBySurvey` so modifying one survey skips recomputing all other surveys (`0 ms` cache hit for unaffected surveys) and passes only that survey's rows instead of the entire organisation array.
2. **Route-level bundle splitting (`src/App.tsx`, `vite.config.ts`)**
   - Kept `OverviewPage` eager for immediate first paint and lazy-loaded the other 9 workspace pages via `React.lazy` + `Suspense`, splitting heavy chart, PDF, and Smart Station modules out of the main initial chunk.
   - Replaced `__dirname` with `import.meta.dirname` in `vite.config.ts` to eliminate native config loader warnings.

### Realistic Performance Targets (Based on Measured Baseline)

| Metric | Pilot Target (`n ≤ 2,000`) | Scale Target (`n = 10,000–50,000`, post-normalisation) |
|---|---|---|
| Initial workspace load (first paint) | `< 1.5 s` (code-split) | `< 1.5 s` (paginated APIs, summary endpoint) |
| Single-survey QA + Eligibility recompute | `< 120 ms` | `< 350 ms` (`n = 10k`), server-side async job above `10k` |
| Unrelated-survey edit overhead | `< 1 ms` (cache hit) | `0 ms` (record-level writes) |
| CSV import parse + validate | `< 100 ms` (`2k` rows) | Chunked progress UI above `2k` rows |
| Record write latency | Single-row SQL insert `< 150 ms` (post-normalisation) | Single-row / batch upsert `< 300 ms` |

### Operations Recommended to Move Server-Side Next
- Full-dataset QA scans, duplicate-window scans, and eligibility evaluation for surveys exceeding `10,000` records.
- Statistical calculation runs and SHA-256 dataset checksum generation for immutable evidence packages.
- Large CSV batch validation & transactional insertion (`> 2,000` rows).
- PDF archival rendering and immutable report storage.
- Retention purge and archival jobs.

---

## 3. Normalised PostgreSQL Schema Design (12 Core Entities)

Every table below is strictly scoped by `organisation_id UUID NOT NULL REFERENCES public.organisations(id)`, enforces PostgreSQL Row-Level Security (RLS), preserves all existing client string IDs (`external_id` or primary key text) and relationships, and revokes all access from `PUBLIC` and `anon`.

1. **`surveys`**
   - Columns: `id TEXT PRIMARY KEY`, `organisation_id UUID NOT NULL`, `reference_id TEXT NOT NULL`, `name TEXT NOT NULL`, `status TEXT NOT NULL`, `survey_type TEXT NOT NULL`, `aircraft_type TEXT`, `seat_capacity INT`, `applicable_rule TEXT`, `methodology_snapshot JSONB NOT NULL`, `archived_at TIMESTAMPTZ`, `created_at TIMESTAMPTZ NOT NULL`, `updated_at TIMESTAMPTZ NOT NULL`.
   - Unique: `(organisation_id, reference_id)`.
2. **`sampling_plans`**
   - Columns: `id TEXT PRIMARY KEY`, `organisation_id UUID NOT NULL`, `survey_id TEXT NOT NULL REFERENCES surveys(id)`, `version INT NOT NULL DEFAULT 1`, `calculation_mode TEXT NOT NULL`, `confidence_level NUMERIC(4,2) NOT NULL`, `target_relative_accuracy_pct NUMERIC(5,2) NOT NULL`, `a_priori_provenance JSONB NOT NULL`, `inputs JSONB NOT NULL`, `created_by UUID NOT NULL`, `updated_at TIMESTAMPTZ NOT NULL`.
   - Unique: `(organisation_id, survey_id, version)`.
3. **`passenger_measurements`**
   - Columns: `id TEXT PRIMARY KEY`, `organisation_id UUID NOT NULL`, `survey_id TEXT NOT NULL REFERENCES surveys(id)`, `flight_id TEXT`, `flight_number TEXT NOT NULL`, `flight_date DATE NOT NULL`, `origin_airport CHAR(3) NOT NULL`, `destination_airport CHAR(3) NOT NULL`, `direction TEXT NOT NULL`, `season TEXT NOT NULL`, `passenger_category TEXT NOT NULL`, `weighing_unit_type TEXT NOT NULL`, `paired_infant_count SMALLINT NOT NULL DEFAULT 0`, `people_represented_count SMALLINT NOT NULL DEFAULT 1`, `measured_mass_kg NUMERIC(6,2) NOT NULL CHECK (measured_mass_kg > 0)`, `original_mass_kg NUMERIC(6,2) NOT NULL CHECK (original_mass_kg > 0)`, `unit TEXT NOT NULL DEFAULT 'kg'`, `personal_belongings_included TEXT NOT NULL`, `hand_baggage_included TEXT NOT NULL`, `device_id TEXT NOT NULL`, `selection_method TEXT`, `selection_probability NUMERIC(8,6)`, `sampling_stratum TEXT`, `sampling_eligibility TEXT`, `sampling_outcome TEXT`, `capture_source TEXT NOT NULL`, `station_session_id TEXT`, `is_excluded BOOLEAN NOT NULL DEFAULT FALSE`, `recorded_at TIMESTAMPTZ NOT NULL`, `created_by UUID`.
   - Unique: `(organisation_id, station_session_id) WHERE station_session_id IS NOT NULL`.
   - Indexes: `(organisation_id, survey_id, flight_date)`, `(organisation_id, survey_id, flight_number, flight_date)`, `(organisation_id, device_id)`.
4. **`baggage_measurements`**
   - Columns: `id TEXT PRIMARY KEY`, `organisation_id UUID NOT NULL`, `survey_id TEXT NOT NULL REFERENCES surveys(id)`, `baggage_id TEXT NOT NULL`, `flight_number TEXT NOT NULL`, `flight_date DATE NOT NULL`, `location_type TEXT NOT NULL`, `weight_kg NUMERIC(6,2) NOT NULL CHECK (weight_kg > 0)`, `device_id TEXT NOT NULL`, `is_excluded BOOLEAN NOT NULL DEFAULT FALSE`, `notes TEXT`, `recorded_at TIMESTAMPTZ NOT NULL`.
   - Indexes: `(organisation_id, survey_id, flight_date)`.
5. **`measurement_devices`**
   - Columns: `id TEXT PRIMARY KEY`, `organisation_id UUID NOT NULL`, `device_id TEXT NOT NULL`, `device_type TEXT NOT NULL`, `max_capacity_kg NUMERIC(7,2) NOT NULL`, `resolution_kg NUMERIC(6,4) NOT NULL`, `accuracy_spec_kg NUMERIC(6,4) NOT NULL`, `accuracy_class TEXT`, `status TEXT NOT NULL`, `updated_at TIMESTAMPTZ NOT NULL`.
   - Unique: `(organisation_id, device_id)`.
6. **`calibration_records`**
   - Columns: `id TEXT PRIMARY KEY`, `organisation_id UUID NOT NULL`, `device_id TEXT NOT NULL`, `certificate_ref TEXT NOT NULL`, `calibration_date DATE NOT NULL`, `expiry_date DATE NOT NULL`, `max_deviation_kg NUMERIC(6,4)`, `verified BOOLEAN NOT NULL DEFAULT FALSE`, `created_by UUID`, `created_at TIMESTAMPTZ NOT NULL`.
   - FK: `(organisation_id, device_id) REFERENCES measurement_devices(organisation_id, device_id)`.
7. **`quality_issues`**
   - Columns: `id TEXT PRIMARY KEY`, `organisation_id UUID NOT NULL`, `survey_id TEXT NOT NULL REFERENCES surveys(id)`, `measurement_id TEXT`, `record_type TEXT NOT NULL`, `category TEXT NOT NULL`, `severity TEXT NOT NULL`, `description TEXT NOT NULL`, `status TEXT NOT NULL DEFAULT 'Open'`, `detected_at TIMESTAMPTZ NOT NULL`, `calculation_run_id TEXT`.
   - Indexes: `(organisation_id, survey_id, status)`.
8. **`measurement_amendment_events`** *(append-only exclusions, overrides, and corrections)*
   - Columns: `id TEXT PRIMARY KEY`, `organisation_id UUID NOT NULL`, `survey_id TEXT NOT NULL REFERENCES surveys(id)`, `target_type TEXT NOT NULL CHECK (target_type IN ('passenger','baggage','quality_issue'))`, `target_id TEXT NOT NULL`, `event_kind TEXT NOT NULL CHECK (event_kind IN ('correction','exclusion','reinstatement','override'))`, `previous_value JSONB`, `new_value JSONB NOT NULL`, `reason TEXT NOT NULL`, `actor_id UUID NOT NULL`, `actor_role TEXT NOT NULL`, `created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`.
   - Trigger: `BEFORE UPDATE OR DELETE` raises exception (immutable).
9. **`audit_events`** *(already created & append-only protected in Migration `202612190001`)*
   - Columns preserved verbatim: `id`, `organisation_id`, `survey_id`, `action_type`, `actor_id`, `actor_role`, `entity_id`, `summary`, `previous_value`, `new_value`, `created_at`.
10. **`calculation_runs`** *(immutable regulatory & sensitivity run history)*
    - Columns: `id TEXT PRIMARY KEY`, `organisation_id UUID NOT NULL`, `survey_id TEXT NOT NULL REFERENCES surveys(id)`, `run_number INT NOT NULL`, `calculation_mode TEXT NOT NULL`, `approval_stage TEXT NOT NULL CHECK (approval_stage IN ('draft_analysis','statistical_targets_met','evidence_reviewed','operator_approval_pending','operator_approved'))`, `input_dataset_checksum_sha256 TEXT NOT NULL`, `sampling_plan_version INT NOT NULL`, `methodology_snapshot JSONB NOT NULL`, `exclusion_list JSONB NOT NULL`, `equipment_validation_summary JSONB NOT NULL`, `statistical_parameters JSONB NOT NULL`, `calculated_results JSONB NOT NULL`, `warnings JSONB NOT NULL`, `reviewer_id UUID`, `created_by UUID NOT NULL`, `created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`.
    - Unique: `(organisation_id, survey_id, run_number)`.
    - Trigger: `BEFORE UPDATE OR DELETE` raises exception on finalized runs.
11. **`reports`**
    - Columns: `id TEXT PRIMARY KEY`, `organisation_id UUID NOT NULL`, `survey_id TEXT NOT NULL REFERENCES surveys(id)`, `calculation_run_id TEXT REFERENCES calculation_runs(id)`, `version_number TEXT NOT NULL`, `report_type TEXT NOT NULL`, `calculation_mode TEXT NOT NULL`, `approval_stage TEXT NOT NULL`, `integrity_digest_sha256 TEXT NOT NULL`, `manifest JSONB NOT NULL`, `generated_by UUID NOT NULL`, `generated_at TIMESTAMPTZ NOT NULL`.
12. **`station_telemetry_events`** *(already normalised in Migration `202612180001`)*
    - Columns preserved verbatim: `organisation_id`, `station_id`, `event_type`, `seq`, `idempotency_key`, `payload`, `recorded_at`, `received_at`.

---

## 4. Transactional Migration Plan & Data Integrity Checks

### Phased Expand-Contract Rollout & Rollback Runbook (Zero Downtime, Reversible)
1. **Phase A — Expand schema & shadow tables:** Apply additive migration `supabase/migrations/202612200002_stage_f1_normalized_tables.sql` creating all normalised entities (`surveys`, `sampling_plans`, `devices`, `calibration_records`, `passenger_measurements`, `baggage_measurements`, `quality_issues`, `calculation_runs`, `reports`, aligned `audit_events` indexes) with RLS and least-privilege grants. Existing `workspace_snapshots` and `202612190001_stage_f2_rbac_and_audit_hardening.sql` remain intact and authoritative.
2. **Phase B — Idempotent backfill:** Run `SELECT public.backfill_workspace_to_normalized('<org_id>');` inside PostgreSQL (`service_role`), preserving every client ID (`survey.id`, `measurement.id`, `device.deviceId`, `calibration.id`, `report.id`).
3. **Phase C — Parity & shadow-write verification:** Run `SELECT * FROM public.verify_normalized_parity('<org_id>');` and confirm `parity_passed = true` (matching row counts, passenger mass sums, baggage mass sums, and `cross_org_fk_violations = 0`) before enabling shadow writes.
4. **Phase D — Read cutover & rollback path:** Switch UI endpoints to paginated survey queries (`?surveyId=...&limit=200&cursor=...`). **Rollback:** Because `202612200002` is purely additive, rolling back read cutover simply reverts read endpoints to `workspace_snapshots` without dropping any existing rows.

### Mandatory Post-Backfill Integrity Checks (`verify_normalized_parity`)
- **Row-count parity:** For every `organisation_id`, table counts for `surveys`, `passenger_measurements`, `baggage_measurements`, `devices`, `calibration_records`, and `reports` match the JSONB array lengths in `workspace_snapshots.payload`.
- **Mass-sum parity:** `SUM(measured_mass_kg)` in `passenger_measurements` and `SUM(weight_kg)` in `baggage_measurements` equal snapshot sums rounded to `0.01 kg`.
- **Checksum parity:** Recompute deterministic SHA-256 over canonically sorted measurement IDs and masses per survey and verify equality with `workspace_snapshots.checksum_sha256` / `calculation_runs.input_checksum_sha256`.
- **Foreign-key & tenant isolation check:** `cross_org_fk_violations = 0` ensures zero rows reference a `survey_id` or `device_id` belonging to a different `organisation_id`.
- **Historical immutability check:** Verify `UPDATE`/`DELETE` attempts on `audit_events` and `calculation_runs` fail with permission/trigger errors.
- **Privacy check:** Confirm zero passenger names, PNRs, passport numbers, or raw BCBP strings exist in any migrated column or JSONB payload.

