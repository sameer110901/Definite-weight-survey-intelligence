# Canonical Role Permission Matrix — Definite Weight

This matrix defines the **single authoritative permission model** enforced consistently across:

1. **Client UI** (`ROLE_PERMISSIONS` in `src/store/useAppStore.tsx`)
2. **Express API Server** (`ROLE_PERMISSIONS_SERVER`, `validateWorkspaceWritePermissions`, and `validateAuditEventAppend` in `src/server/supabaseWorkspace.ts`)
3. **PostgreSQL Database** (`public.validate_workspace_section_permissions`, `public.save_workspace_snapshot_optimistic`, `public.enforce_audit_event_integrity`, `public.prevent_audit_event_mutation`, and RLS/GRANT hardening in `supabase/migrations/202612190001_stage_f2_rbac_and_audit_hardening.sql`)

| Capability | Administrator | Survey Manager | Data Analyst | Data Collector | Reviewer |
| --- | :---: | :---: | :---: | :---: | :---: |
| Read workspace & evidence | Yes | Yes | Yes | Yes | Yes |
| Manage organisation profile, settings & users/memberships | Yes | No | No | No | No |
| Initialise empty organisation workspace | Yes | Yes | No | No | No |
| Migrate local workspace to cloud (`POST /api/workspace/migrate`) | Yes | Yes | No | No | No |
| Create / edit surveys | Yes | Yes | Edit metadata only (no delete) | No | No |
| Edit sampling plans | Yes | Yes | Yes | No | No |
| Manage weighing devices & calibration records | Yes | Yes | No | No | No |
| Append new passenger / baggage measurements | Yes | Yes | No | Yes | No |
| Overwrite / delete historical measurements | Yes (audited) | Traceable amendment | No | No (must amend via audit chain) | No |
| Resolve QA issues / representativeness reviews | Yes | Yes | Yes | No | Read-only review* |
| Generate statistical reports / evidence packages | Yes | Yes | Yes | No | Read-only |
| Append audit events (actor derived from session) | Yes | Yes | Yes | Yes | Yes (read-only notes) |
| Update or delete audit events | **No (append-only)** | **No (append-only)** | **No (append-only)** | **No (append-only)** | **No (append-only)** |

\*In **cloud production mode**, `Reviewer` is strictly read-only on `workspace_snapshots` (`PUT /api/workspace` returns `403`, PostgreSQL RPC rejects writes).

## Security Invariants Enforced Server-Side & in PostgreSQL

1. **No client-trusted identity or role:** `updatedBy` and `actor_id` are derived strictly from the verified JWT / `auth.uid()`. Spoofed `updatedBy`, `actorId`, or `role` fields supplied in request bodies are rejected with `403` / SQL exceptions.
2. **Cross-organisation isolation:** Every snapshot write verifies `payload.organisation.id === organisationId` (when present) in both Express and PostgreSQL.
3. **Append-only audit trail:** `audit_events` blocks `UPDATE` and `DELETE` via both `REVOKE` privileges and a `BEFORE UPDATE OR DELETE` trigger. Correction/amendment events must supply a non-empty `correction_reason` and reference `correction_of_event_id`.
4. **Last Administrator protection:** PostgreSQL blocks removing, revoking, or demoting the final active `Administrator` of an organisation.
5. **Direct PostgREST bypass prevention:** `workspace_snapshots` and `station_telemetry_events` deny direct `INSERT`/`UPDATE`/`DELETE` from `anon` and `authenticated`; all workspace mutations must flow through `save_workspace_snapshot_optimistic()` with row locking (`FOR UPDATE`) and section-level RBAC.
