-- =============================================================================
-- Definite Weight — Survey Intelligence Engine
-- Migration: 202612190001_stage_f2_rbac_and_audit_hardening.sql
-- Purpose:   Stage F2 — Independent PostgreSQL section-level RBAC enforcement
--            inside save_workspace_snapshot_optimistic(), cross-organisation
--            payload identity validation, append-only audit_events triggers,
--            last-Administrator membership protection, and least-privilege
--            table/function GRANT hardening.
-- Target:    Supabase PostgreSQL 15+
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Extend audit_events for traceable amendment/correction chains
-- -----------------------------------------------------------------------------
alter table public.audit_events
  add column if not exists correction_of_event_id text references public.audit_events(id) on delete restrict,
  add column if not exists correction_reason text;

create index if not exists idx_audit_events_correction_ref
  on public.audit_events (correction_of_event_id)
  where correction_of_event_id is not null;

-- -----------------------------------------------------------------------------
-- 2. Internal helper: verify JSONB array preserves every existing record by id
--    (prevents silent deletion or overwriting of historical measurements/audit)
-- -----------------------------------------------------------------------------
create or replace function public.jsonb_array_preserves_existing_by_id(
  p_existing jsonb,
  p_next jsonb,
  p_require_exact_match boolean default true
)
returns boolean
language plpgsql
immutable
set search_path = public
as $$
declare
  v_prev_item jsonb;
  v_prev_id text;
  v_next_item jsonb;
begin
  if p_existing is null or jsonb_typeof(p_existing) <> 'array' then
    return true;
  end if;
  if p_next is null or jsonb_typeof(p_next) <> 'array' then
    return jsonb_array_length(p_existing) = 0;
  end if;

  for v_prev_item in select value from jsonb_array_elements(p_existing)
  loop
    v_prev_id := v_prev_item->>'id';
    if v_prev_id is null or length(v_prev_id) = 0 then
      continue;
    end if;

    select value
      into v_next_item
      from jsonb_array_elements(p_next)
     where value->>'id' = v_prev_id
     limit 1;

    if v_next_item is null then
      -- Existing record deleted
      return false;
    end if;

    if p_require_exact_match and v_next_item is distinct from v_prev_item then
      -- Existing record silently mutated
      return false;
    end if;
  end loop;

  return true;
end;
$$;

revoke all on function public.jsonb_array_preserves_existing_by_id(jsonb, jsonb, boolean) from public, anon, authenticated;
grant execute on function public.jsonb_array_preserves_existing_by_id(jsonb, jsonb, boolean) to service_role;

-- -----------------------------------------------------------------------------
-- 3. Independent PostgreSQL section-level RBAC validator
--    Mirrors ROLE_PERMISSIONS_SERVER & validateWorkspaceWritePermissions()
--    so direct PostgREST RPC calls CANNOT bypass Express permission checks.
-- -----------------------------------------------------------------------------
create or replace function public.validate_workspace_section_permissions(
  p_role text,
  p_organisation_id text,
  p_existing jsonb,
  p_next jsonb
)
returns table (
  allowed boolean,
  error_message text
)
language plpgsql
immutable
set search_path = public
as $$
declare
  v_payload_org_id text;
begin
  if p_next is null or jsonb_typeof(p_next) <> 'object' then
    return query select false, 'Workspace payload must be a JSON object.';
    return;
  end if;

  -- Block cross-organisation payload injection
  v_payload_org_id := nullif(btrim(coalesce(p_next->'organisation'->>'id', '')), '');
  if v_payload_org_id is not null and v_payload_org_id is distinct from p_organisation_id then
    return query select false,
      format('Organisation identity mismatch: payload targets %s, expected %s.', v_payload_org_id, p_organisation_id);
    return;
  end if;

  -- Reviewer is strictly read-only
  if p_role = 'Reviewer' then
    return query select false, 'Access denied: role ''Reviewer'' is read-only.';
    return;
  end if;

  -- Initial workspace creation restricted to Administrator and Survey Manager
  if p_existing is null or jsonb_typeof(p_existing) <> 'object' then
    if p_role in ('Administrator', 'Survey Manager') then
      return query select true, null::text;
      return;
    end if;
    return query select false,
      format('Access denied: role ''%s'' cannot initialise a new organisation workspace.', p_role);
    return;
  end if;

  -- Administrator has full organisation workspace privileges (org id already validated above)
  if p_role = 'Administrator' then
    return query select true, null::text;
    return;
  end if;

  -- All non-Administrators: organisation metadata, users/memberships, settings, station integration immutable
  if (p_existing->'organisation') is distinct from (p_next->'organisation')
     or (p_existing->'users') is distinct from (p_next->'users')
     or (p_existing->'settings') is distinct from (p_next->'settings')
     or (p_existing->'stationIntegrationSettings') is distinct from (p_next->'stationIntegrationSettings') then
    return query select false,
      format('Access denied: role ''%s'' cannot modify organisation, users, or system settings.', p_role);
    return;
  end if;

  -- Append-only auditEvents for all non-Administrators
  if not public.jsonb_array_preserves_existing_by_id(p_existing->'auditEvents', p_next->'auditEvents', true) then
    return query select false,
      format('Access denied: role ''%s'' cannot modify or delete existing audit events.', p_role);
    return;
  end if;

  -- Data Analyst: no direct modification of raw measurements, devices, calibration, stations, or survey deletion
  if p_role = 'Data Analyst' then
    if (p_existing->'passengerMeasurements') is distinct from (p_next->'passengerMeasurements')
       or (p_existing->'baggageMeasurements') is distinct from (p_next->'baggageMeasurements')
       or (p_existing->'devices') is distinct from (p_next->'devices')
       or (p_existing->'calibrationRecords') is distinct from (p_next->'calibrationRecords')
       or (p_existing->'smartStations') is distinct from (p_next->'smartStations') then
      return query select false,
        'Access denied: role ''Data Analyst'' cannot directly modify raw measurements, devices, calibration records, or stations.';
      return;
    end if;
    if not public.jsonb_array_preserves_existing_by_id(p_existing->'surveys', p_next->'surveys', false) then
      return query select false,
        'Access denied: role ''Data Analyst'' cannot delete existing surveys.';
      return;
    end if;
    return query select true, null::text;
    return;
  end if;

  -- Data Collector: add new measurements only; cannot change surveys, sampling plans, devices,
  -- reports, quality/compliance reviews, or delete/overwrite existing historical measurements.
  if p_role = 'Data Collector' then
    if (p_existing->'surveys') is distinct from (p_next->'surveys')
       or (p_existing->'devices') is distinct from (p_next->'devices')
       or (p_existing->'calibrationRecords') is distinct from (p_next->'calibrationRecords')
       or (p_existing->'samplingPlans') is distinct from (p_next->'samplingPlans')
       or (p_existing->'checklistBySurvey') is distinct from (p_next->'checklistBySurvey')
       or (p_existing->'reports') is distinct from (p_next->'reports')
       or (p_existing->'issueOverrides') is distinct from (p_next->'issueOverrides')
       or (p_existing->'representativenessReviews') is distinct from (p_next->'representativenessReviews') then
      return query select false,
        'Access denied: role ''Data Collector'' cannot modify surveys, sampling plans, devices, compliance checklists, reports, or QA reviews.';
      return;
    end if;
    if not public.jsonb_array_preserves_existing_by_id(p_existing->'passengerMeasurements', p_next->'passengerMeasurements', true)
       or not public.jsonb_array_preserves_existing_by_id(p_existing->'baggageMeasurements', p_next->'baggageMeasurements', true) then
      return query select false,
        'Access denied: role ''Data Collector'' cannot overwrite or delete existing historical measurement records; use a traceable amendment workflow.';
      return;
    end if;
    return query select true, null::text;
    return;
  end if;

  -- Survey Manager: permitted after org/users/settings/audit immutability checks above
  if p_role = 'Survey Manager' then
    return query select true, null::text;
    return;
  end if;

  return query select false, format('Access denied: unrecognised role ''%s''.', coalesce(p_role, 'null'));
end;
$$;

revoke all on function public.validate_workspace_section_permissions(text, text, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.validate_workspace_section_permissions(text, text, jsonb, jsonb) to service_role;

-- -----------------------------------------------------------------------------
-- 4. Hardened optimistic-locking workspace RPC (enforces identity, membership,
--    role, section-level RBAC, cross-org check, and revision locking atomically)
-- -----------------------------------------------------------------------------
create or replace function public.save_workspace_snapshot_optimistic(
  p_organisation_id text,
  p_expected_revision bigint,
  p_payload jsonb,
  p_schema_version integer,
  p_checksum_sha256 text,
  p_updated_by uuid
)
returns table (
  applied boolean,
  current_revision bigint,
  conflict_message text
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_existing_rev bigint;
  v_existing_payload jsonb;
  v_role text;
  v_perm_allowed boolean;
  v_perm_error text;
begin
  -- Verify authenticated caller identity matches p_updated_by (unless service_role)
  if auth.role() is distinct from 'service_role' then
    if auth.uid() is null then
      return query select false, 0::bigint, 'Authenticated session required.';
      return;
    end if;
    if p_updated_by is null or p_updated_by is distinct from auth.uid() then
      return query select false, 0::bigint, 'Caller identity mismatch: p_updated_by must match auth.uid().';
      return;
    end if;
  elsif p_updated_by is null then
    return query select false, 0::bigint, 'Authenticated user ID required.';
    return;
  end if;

  -- Derive current active role from authoritative organisation_memberships table
  select m.role
    into v_role
    from public.organisation_memberships m
   where m.user_id = p_updated_by
     and m.organisation_id = p_organisation_id
     and m.status = 'active';

  if v_role is null then
    return query select false, 0::bigint, 'Access denied: user is not an active member of this organisation.';
    return;
  end if;

  if v_role not in ('Administrator', 'Survey Manager', 'Data Analyst', 'Data Collector') then
    return query select false, 0::bigint, format('Insufficient organisation permissions for role ''%s''.', v_role);
    return;
  end if;

  -- Row-level lock ensures deterministic revision + permission evaluation
  select revision, payload
    into v_existing_rev, v_existing_payload
    from public.workspace_snapshots
   where organisation_id = p_organisation_id
   for update;

  -- Enforce section-level RBAC directly inside PostgreSQL before INSERT or UPDATE
  select v.allowed, v.error_message
    into v_perm_allowed, v_perm_error
    from public.validate_workspace_section_permissions(
      v_role,
      p_organisation_id,
      v_existing_payload,
      p_payload
    ) v;

  if not coalesce(v_perm_allowed, false) then
    return query select false, coalesce(v_existing_rev, 0)::bigint, coalesce(v_perm_error, 'Access denied.');
    return;
  end if;

  if v_existing_rev is null then
    if p_expected_revision is distinct from 0 then
      return query select false, 0::bigint,
        format('Workspace does not exist yet (expected revision 0, received %s).', p_expected_revision);
      return;
    end if;

    insert into public.workspace_snapshots (
      organisation_id, payload, schema_version, revision, checksum_sha256, updated_at, updated_by
    ) values (
      p_organisation_id, p_payload, p_schema_version, 1, p_checksum_sha256, now(), p_updated_by
    );

    return query select true, 1::bigint, null::text;
    return;
  end if;

  if v_existing_rev is distinct from p_expected_revision then
    return query select false, v_existing_rev,
      format(
        'Workspace revision conflict: submitted revision %s does not match current revision %s. Reload latest workspace before saving.',
        p_expected_revision, v_existing_rev
      );
    return;
  end if;

  update public.workspace_snapshots
     set payload = p_payload,
         schema_version = p_schema_version,
         revision = v_existing_rev + 1,
         checksum_sha256 = p_checksum_sha256,
         updated_at = now(),
         updated_by = p_updated_by
   where organisation_id = p_organisation_id;

  return query select true, (v_existing_rev + 1)::bigint, null::text;
end;
$$;

revoke all on function public.save_workspace_snapshot_optimistic(text, bigint, jsonb, integer, text, uuid) from public, anon;
grant execute on function public.save_workspace_snapshot_optimistic(text, bigint, jsonb, integer, text, uuid) to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 5. Append-only audit_events enforcement (identity, role, timestamp, corrections)
-- -----------------------------------------------------------------------------
create or replace function public.enforce_audit_event_integrity()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_active_role text;
  v_is_correction boolean;
begin
  if auth.role() is distinct from 'service_role' then
    if auth.uid() is null then
      raise exception 'Authenticated session required to append audit events.';
    end if;
    if new.actor_id is not null and new.actor_id is distinct from auth.uid() then
      raise exception 'Audit actor impersonation blocked: actor_id must match auth.uid().';
    end if;
    new.actor_id := auth.uid();
  elsif new.actor_id is null then
    raise exception 'actor_id is required on audit_events.';
  end if;

  -- Derive actor_role from authoritative active membership (never trust client-supplied role)
  select m.role
    into v_active_role
    from public.organisation_memberships m
   where m.user_id = new.actor_id
     and m.organisation_id = new.organisation_id
     and m.status = 'active';

  if v_active_role is null then
    raise exception 'Audit event rejected: actor is not an active member of organisation %.', new.organisation_id;
  end if;

  new.actor_role := v_active_role;
  -- Enforce authoritative server-side UTC timestamp
  new.occurred_at := now();

  -- Corrections/amendments must include a reason and reference the original audit event
  v_is_correction := new.action ~* '(correct|amend|edit|override)';
  if v_is_correction then
    if new.correction_of_event_id is null or length(btrim(new.correction_of_event_id)) = 0 then
      raise exception 'Correction audit events must reference the original event via correction_of_event_id.';
    end if;
    if new.correction_reason is null or length(btrim(new.correction_reason)) = 0 then
      raise exception 'Correction audit events must include a non-empty correction_reason.';
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_audit_events_enforce_integrity on public.audit_events;
create trigger trg_audit_events_enforce_integrity
  before insert on public.audit_events
  for each row execute function public.enforce_audit_event_integrity();

create or replace function public.prevent_audit_event_mutation()
returns trigger
language plpgsql
as $$
begin
  raise exception 'audit_events is append-only: % operations are strictly prohibited.', tg_op;
end;
$$;

drop trigger if exists trg_audit_events_no_update_delete on public.audit_events;
create trigger trg_audit_events_no_update_delete
  before update or delete on public.audit_events
  for each row execute function public.prevent_audit_event_mutation();

drop policy if exists audit_insert_member on public.audit_events;
create policy audit_insert_member on public.audit_events
  for insert with check (
    auth.uid() is not null
    and actor_id = auth.uid()
    and public.is_org_member(organisation_id)
  );

drop policy if exists audit_update_blocked on public.audit_events;
drop policy if exists audit_delete_blocked on public.audit_events;

-- -----------------------------------------------------------------------------
-- 6. Protect organisation_memberships from removing/demoting last active Admin
-- -----------------------------------------------------------------------------
create or replace function public.protect_last_org_administrator()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_remaining_admins integer;
begin
  if old.role = 'Administrator' and old.status = 'active' then
    if tg_op = 'DELETE' or new.role is distinct from 'Administrator' or new.status is distinct from 'active' then
      select count(*)
        into v_remaining_admins
        from public.organisation_memberships
       where organisation_id = old.organisation_id
         and role = 'Administrator'
         and status = 'active'
         and user_id <> old.user_id;
      if v_remaining_admins = 0 then
        raise exception 'Cannot remove or demote the last active Administrator of organisation %.', old.organisation_id;
      end if;
    end if;
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;

drop trigger if exists trg_memberships_protect_last_admin on public.organisation_memberships;
create trigger trg_memberships_protect_last_admin
  before update or delete on public.organisation_memberships
  for each row execute function public.protect_last_org_administrator();

-- -----------------------------------------------------------------------------
-- 7. Least-privilege table GRANTs (defence in depth alongside RLS)
-- -----------------------------------------------------------------------------
revoke all on public.organisations from public, anon;
revoke insert, update, delete on public.organisations from authenticated;
grant select on public.organisations to authenticated;

revoke all on public.organisation_memberships from public, anon;
grant select, insert, update, delete on public.organisation_memberships to authenticated;

revoke all on public.workspace_snapshots from public, anon;
revoke insert, update, delete on public.workspace_snapshots from authenticated;
grant select on public.workspace_snapshots to authenticated;

revoke all on public.audit_events from public, anon;
revoke update, delete on public.audit_events from authenticated;
grant select, insert on public.audit_events to authenticated;

revoke all on public.station_telemetry_events from public, anon;
revoke insert, update, delete on public.station_telemetry_events from authenticated;
grant select on public.station_telemetry_events to authenticated;

revoke all on public.migration_history from public, anon;
revoke update, delete on public.migration_history from authenticated;
grant select, insert on public.migration_history to authenticated;

revoke all on function public.enforce_audit_event_integrity() from public, anon, authenticated;
revoke all on function public.prevent_audit_event_mutation() from public, anon, authenticated;
revoke all on function public.protect_last_org_administrator() from public, anon, authenticated;
