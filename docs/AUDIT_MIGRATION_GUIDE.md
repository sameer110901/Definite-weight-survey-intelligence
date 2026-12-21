# Definite Weight — Authoritative Audit Migration & Deduplication Guide

## 1. Architecture Overview

In Production cloud mode (`storageMode === 'production'`), PostgreSQL `public.audit_events` is the single authoritative, append-only audit ledger.

- **Server-side event derivation**: Every workspace mutation through `PUT /api/workspace` computes differences between the persisted previous snapshot and incoming validated state on the Express server (`deriveAuditEventsFromWorkspaceDiff`) and inserts resulting audit records inside the same database transaction as `save_workspace_with_audit`.
- **No client fabrication**: Browser requests cannot submit an `auditEvents` payload or `"Survey Approved"` action string directly. Survey approvals occur exclusively when `Administrator` or `Survey Manager` transitions `survey.status` from non-approved to `Approved` through validated server-side diffs.
- **Zero production duplication**: `OrgSwitchController.applyLocalEdit` freezes `AppState.auditEvents` in Production mode (`this.storageMode === 'production'`) so UI mutations never append client `AUD-...` records into snapshot JSON. Demo mode continues appending local `AppState.auditEvents` unchanged.

---

## 2. Historical Snapshot Audit Deduplication (`migrate_embedded_audit_events_v2`)

Pre-F.1.1 snapshots may contain historical records inside `workspace_snapshots.payload->'auditEvents'`. Migration v2 (`supabase/migrations/202612200003_stage_f2_security_and_audit_hardening.sql`) reconciles them idempotently without deleting historical evidence:

1. **Row Lock & Checksum Guard**: Locks `workspace_snapshots` (`FOR UPDATE`), computes MD5 source checksum of `payload->'auditEvents'`, and skips re-processing when `audit_migration_state.status = 'completed'` for the same checksum (`status: 'already_completed'`).
2. **Pass 1 — Exact ID Match**: If `audit_events` already contains the embedded event ID (`legacy_event_id = existing_canonical.id`), records `match_strategy = 'exact_id'` in `legacy_audit_event_mappings` with zero duplicate insertion.
3. **Pass 2 — Unique Deterministic Key Match**: Searches canonical non-legacy rows for exact `(organisation_id, entity_id, lower(action))` within `±2 seconds` of the embedded timestamp. If exactly **1** match exists, maps as `'deterministic_key'` with zero duplicate insertion.
4. **Pass 3 — Ambiguous Matches Flagged**: If `>1` canonical row matches, does **not** guess or merge silently; imports as a flagged `legacy_unverified` record (`needs_review = true`, `is_legacy_imported = true`) mapped as `'ambiguous_needs_review'`.
5. **Pass 4 — Historical Import**: Unmatched embedded events are inserted with `is_legacy_imported = true`, preserving `legacy_actor_name` and `legacy_actor_role` rather than spoofing verified `actor_id` authority, and recorded in `legacy_audit_event_mappings`.

---

## 3. Idempotent Re-runs & UI Suppression

- `GET /api/audit-events` includes `auditMigrationState` (`status`, `sourceEventCount`, `existingCanonicalMatches`, `newlyImportedCount`, `unresolvedCount`, `completedAt`) and sets `hasUnmigratedLegacy = false` once `status = 'completed'` for the current snapshot checksum.
- `AuditTrailArchivePanel` hides the legacy migration prompt banner permanently once migration completes, displaying only a non-intrusive review note if `unresolvedCount > 0`.
- `SettingsPage` (`Authoritative Audit History`) and `ReportsPage` (`Authoritative Database Audit Ledger`) query `/api/audit-events` in Production mode.
