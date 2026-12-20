-- =============================================================================
-- Definite Weight — Survey Intelligence Engine
-- Migration: 202612200001_stage_f1_authoritative_audit.sql
-- Purpose:   Stage F.1.2 — Make public.audit_events the authoritative,
--            append-only audit ledger across ALL roles (including Administrator),
--            commit workspace mutations + derived audit events in ONE atomic
--            PostgreSQL transaction, remove direct browser audit INSERTs, and
--            provide an idempotent legacy embedded-audit migration function.
-- Target:    Supabase PostgreSQL 15+
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Extend audit_events for full authoritative ledger & legacy provenance
-- -----------------------------------------------------------------------------
alter table public.audit_events
  add column if not exists survey_id text,
  add column if not exists summary text,
  add column if not exists previous_value text,
  add column if not exists new_value text,
  add column if not exists is_legacy_imported boolean not null default false,
  add column if not exists legacy_actor_name text,
  add column if not exists legacy_actor_role text;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'chk_audit_events_actor_or_legacy'
      and conrelid = 'public.audit_events'::regclass
  ) then
    alter table public.audit_events
      add constraint chk_audit_events_actor_or_legacy
      check (
        is_legacy_imported = true
        or (actor_id is not null and actor_role is not null and length(btrim(actor_role)) > 0)
      );
  end if;
end $$;

create index if not exists idx_audit_events_org_survey_time
  on public.audit_events (organisation_id, survey_id, occurred_at desc);

-- -----------------------------------------------------------------------------
-- 2. Fix validate_workspace_section_permissions() so embedded auditEvents
--    immutability applies to ALL five roles — INCLUDING Administrator — BEFORE
--    granting Administrator privileges on domain sections.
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

  -- STRICT: Enforce embedded auditEvents immutability BEFORE Administrator early return.
  -- Administrators can manage organisation resources, but MUST NOT rewrite or delete audit history.
  if not public.jsonb_array_preserves_existing_by_id(p_existing->'auditEvents', p_next->'auditEvents', true) then
    return query select false,
      format('Access denied: role ''%s'' cannot modify or delete existing audit events.', p_role);
    return;
  end if;

  -- Administrator has full organisation workspace privileges (org id & audit immutability validated above)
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
-- 3. Remove direct browser INSERT privilege on public.audit_events and enforce
--    strict all-role append-only protection (SELECT only for authenticated).
-- -----------------------------------------------------------------------------
drop policy if exists audit_insert_member on public.audit_events;
drop policy if exists audit_update_blocked on public.audit_events;
drop policy if exists audit_delete_blocked on public.audit_events;

create policy audit_update_blocked on public.audit_events
  for update using (false);

create policy audit_delete_blocked on public.audit_events
  for delete using (false);

revoke all on public.audit_events from public, anon;
revoke insert, update, delete on public.audit_events from authenticated;
grant select on public.audit_events to authenticated;

-- Update append-only integrity trigger so normal writes enforce auth/membership/UTC/corrections,
-- while controlled idempotent legacy-import RPC preserves unverified historical actor provenance
-- without fabricating a verified UUID identity.
create or replace function public.enforce_audit_event_integrity()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_active_role text;
  v_is_correction boolean;
  v_allow_legacy boolean;
begin
  v_allow_legacy := current_setting('definite_weight.allow_legacy_audit_import', true) = 'on';

  if coalesce(new.is_legacy_imported, false) = true then
    if not v_allow_legacy then
      raise exception 'Direct insertion of legacy-imported audit events is prohibited.';
    end if;
    -- Never invent verified authority on legacy records
    if new.occurred_at is null then
      new.occurred_at := now();
    end if;
    return new;
  end if;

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

revoke all on function public.enforce_audit_event_integrity() from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- 4. Transactional RPC: save workspace snapshot + derived audit events together.
--    Guarantees a business mutation cannot commit without its audit record(s).
--    If any audit insert fails, the entire transaction rolls back cleanly.
-- -----------------------------------------------------------------------------
create or replace function public.save_workspace_with_audit(
  p_organisation_id text,
  p_expected_revision bigint,
  p_payload jsonb,
  p_schema_version integer,
  p_checksum_sha256 text,
  p_updated_by uuid,
  p_audit_events jsonb
)
returns table (
  applied boolean,
  current_revision bigint,
  conflict_message text,
  recorded_audit_count integer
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
  v_ev jsonb;
  v_ev_id text;
  v_ev_count integer := 0;
  v_next_rev bigint;
begin
  -- Verify authenticated caller identity matches p_updated_by (unless service_role)
  if auth.role() is distinct from 'service_role' then
    if auth.uid() is null then
      return query select false, 0::bigint, 'Authenticated session required.', 0;
      return;
    end if;
    if p_updated_by is null or p_updated_by is distinct from auth.uid() then
      return query select false, 0::bigint, 'Caller identity mismatch: p_updated_by must match auth.uid().', 0;
      return;
    end if;
  elsif p_updated_by is null then
    return query select false, 0::bigint, 'Authenticated user ID required.', 0;
    return;
  end if;

  if p_audit_events is null or jsonb_typeof(p_audit_events) <> 'array' or jsonb_array_length(p_audit_events) = 0 then
    raise exception 'Transactional audit requirement: at least one derived audit event is required for workspace mutation.';
  end if;

  -- Derive current active role from authoritative organisation_memberships table
  select m.role
    into v_role
    from public.organisation_memberships m
   where m.user_id = p_updated_by
     and m.organisation_id = p_organisation_id
     and m.status = 'active';

  if v_role is null then
    return query select false, 0::bigint, 'Access denied: user is not an active member of this organisation.', 0;
    return;
  end if;

  if v_role not in ('Administrator', 'Survey Manager', 'Data Analyst', 'Data Collector') then
    return query select false, 0::bigint, format('Insufficient organisation permissions for role ''%s''.', v_role), 0;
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
    return query select false, coalesce(v_existing_rev, 0)::bigint, coalesce(v_perm_error, 'Access denied.'), 0;
    return;
  end if;

  if v_existing_rev is null then
    if p_expected_revision is distinct from 0 then
      return query select false, 0::bigint,
        format('Workspace does not exist yet (expected revision 0, received %s).', p_expected_revision), 0;
      return;
    end if;

    v_next_rev := 1;
    insert into public.workspace_snapshots (
      organisation_id, payload, schema_version, revision, checksum_sha256, updated_at, updated_by
    ) values (
      p_organisation_id, p_payload, p_schema_version, v_next_rev, p_checksum_sha256, now(), p_updated_by
    );
  else
    if v_existing_rev is distinct from p_expected_revision then
      return query select false, v_existing_rev,
        format(
          'Workspace revision conflict: submitted revision %s does not match current revision %s. Reload latest workspace before saving.',
          p_expected_revision, v_existing_rev
        ), 0;
      return;
    end if;

    v_next_rev := v_existing_rev + 1;
    update public.workspace_snapshots
       set payload = p_payload,
           schema_version = p_schema_version,
           revision = v_next_rev,
           checksum_sha256 = p_checksum_sha256,
           updated_at = now(),
           updated_by = p_updated_by
     where organisation_id = p_organisation_id;
  end if;

  -- Insert derived authoritative audit events inside the exact same transaction.
  -- Any failure here raises an exception and rolls back the snapshot write above.
  for v_ev in select value from jsonb_array_elements(p_audit_events)
  loop
    v_ev_id := nullif(btrim(coalesce(v_ev->>'id', '')), '');
    if v_ev_id is null then
      v_ev_id := 'AUD-' || replace(gen_random_uuid()::text, '-', '');
    end if;

    insert into public.audit_events (
      id,
      organisation_id,
      actor_id,
      actor_role,
      action,
      entity_type,
      entity_id,
      occurred_at,
      correction_of_event_id,
      correction_reason,
      survey_id,
      summary,
      previous_value,
      new_value,
      is_legacy_imported,
      metadata
    ) values (
      v_ev_id,
      p_organisation_id,
      p_updated_by,
      v_role,
      coalesce(nullif(btrim(v_ev->>'action'), ''), 'Workspace Updated'),
      coalesce(nullif(btrim(v_ev->>'entityType'), ''), 'workspace'),
      coalesce(nullif(btrim(v_ev->>'entityId'), ''), p_organisation_id),
      now(),
      nullif(btrim(coalesce(v_ev->>'correctionOfEventId', '')), ''),
      nullif(btrim(coalesce(v_ev->>'correctionReason', '')), ''),
      nullif(btrim(coalesce(v_ev->>'surveyId', '')), ''),
      nullif(btrim(coalesce(v_ev->>'summary', '')), ''),
      v_ev->>'previousValue',
      v_ev->>'newValue',
      false,
      coalesce(v_ev->'metadata', '{}'::jsonb)
    );
    v_ev_count := v_ev_count + 1;
  end loop;

  return query select true, v_next_rev, null::text, v_ev_count;
end;
$$;

revoke all on function public.save_workspace_with_audit(text, bigint, jsonb, integer, text, uuid, jsonb) from public, anon;
grant execute on function public.save_workspace_with_audit(text, bigint, jsonb, integer, text, uuid, jsonb) to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 5. Idempotent historical embedded auditEvents migration RPC
--    Preserves original id, timestamp, action, entity_id, summary, previous/new
--    values; marks records as is_legacy_imported = true where verified actor UUID
--    or active role cannot be independently confirmed (never fabricates authority).
-- -----------------------------------------------------------------------------
create or replace function public.migrate_embedded_audit_events(
  p_organisation_id text
)
returns table (
  migrated_count integer,
  skipped_existing_count integer,
  total_embedded_count integer
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role text;
  v_payload jsonb;
  v_ev jsonb;
  v_ev_id text;
  v_ts timestamptz;
  v_migrated integer := 0;
  v_skipped integer := 0;
  v_total integer := 0;
  v_inserted_id text;
begin
  if auth.role() is distinct from 'service_role' then
    if auth.uid() is null then
      raise exception 'Authenticated session required.';
    end if;
    select m.role
      into v_role
      from public.organisation_memberships m
     where m.user_id = auth.uid()
       and m.organisation_id = p_organisation_id
       and m.status = 'active';
    if v_role not in ('Administrator', 'Survey Manager') then
      raise exception 'Only Administrators or Survey Managers may migrate historical audit records.';
    end if;
  end if;

  select payload
    into v_payload
    from public.workspace_snapshots
   where organisation_id = p_organisation_id;

  if v_payload is null or jsonb_typeof(v_payload->'auditEvents') <> 'array' then
    return query select 0, 0, 0;
    return;
  end if;

  perform set_config('definite_weight.allow_legacy_audit_import', 'on', true);

  for v_ev in select value from jsonb_array_elements(v_payload->'auditEvents')
  loop
    v_total := v_total + 1;
    v_ev_id := nullif(btrim(coalesce(v_ev->>'id', '')), '');
    if v_ev_id is null then
      v_ev_id := 'AUD-LEG-' || md5(v_ev::text || ':' || p_organisation_id);
    end if;

    begin
      v_ts := (v_ev->>'timestamp')::timestamptz;
    exception when others then
      v_ts := now();
    end;
    if v_ts is null then
      v_ts := now();
    end if;

    v_inserted_id := null;
    insert into public.audit_events (
      id,
      organisation_id,
      actor_id,
      actor_role,
      action,
      entity_type,
      entity_id,
      occurred_at,
      survey_id,
      summary,
      previous_value,
      new_value,
      is_legacy_imported,
      legacy_actor_name,
      legacy_actor_role,
      metadata
    ) values (
      v_ev_id,
      p_organisation_id,
      null,
      null,
      coalesce(nullif(btrim(v_ev->>'actionType'), ''), nullif(btrim(v_ev->>'action'), ''), 'Legacy Event'),
      coalesce(nullif(btrim(v_ev->>'entityType'), ''), 'legacy_snapshot_record'),
      coalesce(nullif(btrim(v_ev->>'entityId'), ''), 'workspace'),
      v_ts,
      nullif(btrim(coalesce(v_ev->>'surveyId', '')), ''),
      coalesce(nullif(btrim(v_ev->>'summary'), ''), 'Migrated legacy embedded audit event'),
      v_ev->>'previousValue',
      v_ev->>'newValue',
      true,
      coalesce(nullif(btrim(v_ev->>'userName'), ''), nullif(btrim(v_ev->>'actorId'), ''), 'Unverified Legacy Actor'),
      coalesce(nullif(btrim(v_ev->>'userRole'), ''), nullif(btrim(v_ev->>'actorRole'), ''), 'Unknown Role'),
      jsonb_build_object(
        'legacyUserId', v_ev->>'userId',
        'legacyActorId', v_ev->>'actorId',
        'migratedFromSnapshot', true
      )
    )
    on conflict (id) do nothing
    returning id into v_inserted_id;

    if v_inserted_id is not null then
      v_migrated := v_migrated + 1;
    else
      v_skipped := v_skipped + 1;
    end if;
  end loop;

  return query select v_migrated, v_skipped, v_total;
end;
$$;

revoke all on function public.migrate_embedded_audit_events(text) from public, anon;
grant execute on function public.migrate_embedded_audit_events(text) to authenticated, service_role;
