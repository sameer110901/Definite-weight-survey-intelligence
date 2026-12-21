-- =============================================================================
-- Definite Weight — Survey Intelligence Engine
-- Migration: 202612200003_stage_f2_security_and_audit_hardening.sql
-- Purpose:   Stage F.2 — Database Security Hardening, Authoritative Audit
--            Migration Tracking, Deterministic Deduplication & Full Parity Check.
-- Target:    Supabase PostgreSQL 15+
-- Notes:     Purely additive forward migration; preserves all prior migrations
--            (202612180001 through 202612200002), including
--            202612190001_stage_f2_rbac_and_audit_hardening.sql, unmodified.
-- =============================================================================

create extension if not exists pgcrypto;

-- -----------------------------------------------------------------------------
-- 1. Security Fix 1: Restrict verify_normalized_parity() to server-only role,
--    remove unauthenticated/non-membership 1-arg overload, and expand
--    deterministic Section 9 parity verification (counts, mass sums, canonical
--    MD5 checksums, duplicate/missing IDs, and cross-table FK integrity).
-- -----------------------------------------------------------------------------
revoke all on function public.verify_normalized_parity(text) from public, anon, authenticated;
drop function if exists public.verify_normalized_parity(text);

create or replace function public.verify_normalized_parity(
  p_organisation_id text,
  p_requester_id uuid
)
returns table (
  parity_status text,
  parity_passed boolean,
  snapshot_survey_count integer,
  normalized_survey_count integer,
  snapshot_pax_count integer,
  normalized_pax_count integer,
  snapshot_pax_mass_sum numeric,
  normalized_pax_mass_sum numeric,
  snapshot_bag_count integer,
  normalized_bag_count integer,
  snapshot_bag_mass_sum numeric,
  normalized_bag_mass_sum numeric,
  snapshot_device_count integer,
  normalized_device_count integer,
  snapshot_calibration_count integer,
  normalized_calibration_count integer,
  snapshot_sampling_plan_count integer,
  normalized_sampling_plan_count integer,
  survey_checksum_match boolean,
  pax_checksum_match boolean,
  bag_checksum_match boolean,
  missing_or_duplicate_count integer,
  cross_org_fk_violations integer,
  fk_integrity_violations integer,
  details jsonb
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_org_id text := nullif(btrim(coalesce(p_organisation_id, '')), '');
  v_role text;
  v_payload jsonb;

  v_snap_srv integer := 0;
  v_norm_srv integer := 0;
  v_snap_pax integer := 0;
  v_norm_pax integer := 0;
  v_snap_pax_sum numeric := 0;
  v_norm_pax_sum numeric := 0;
  v_snap_bag integer := 0;
  v_norm_bag integer := 0;
  v_snap_bag_sum numeric := 0;
  v_norm_bag_sum numeric := 0;
  v_snap_dev integer := 0;
  v_norm_dev integer := 0;
  v_snap_cal integer := 0;
  v_norm_cal integer := 0;
  v_snap_sp integer := 0;
  v_norm_sp integer := 0;

  v_snap_srv_md5 text := md5('');
  v_norm_srv_md5 text := md5('');
  v_snap_pax_md5 text := md5('');
  v_norm_pax_md5 text := md5('');
  v_snap_bag_md5 text := md5('');
  v_norm_bag_md5 text := md5('');

  v_missing_or_dup integer := 0;
  v_dup_snap_ids integer := 0;
  v_cross_org integer := 0;
  v_fk_violations integer := 0;

  v_srv_checksum_ok boolean := true;
  v_pax_checksum_ok boolean := true;
  v_bag_checksum_ok boolean := true;
  v_status text := 'PASS';
  v_passed boolean := true;
begin
  if p_requester_id is null then
    raise exception 'Verified requester UUID is required.' using errcode = '42501';
  end if;

  if v_org_id is null then
    raise exception 'Target organisation_id is required.' using errcode = '22023';
  end if;

  if not exists (
    select 1
      from public.organisations o
     where o.id = v_org_id
       and o.status = 'active'
  ) then
    raise exception 'Target organisation does not exist or is inactive.' using errcode = 'P0002';
  end if;

  select m.role
    into v_role
    from public.organisation_memberships m
   where m.user_id = p_requester_id
     and m.organisation_id = v_org_id
     and m.status = 'active';

  if v_role is null or v_role not in ('Administrator', 'Survey Manager') then
    raise exception 'Access denied: active Administrator or Survey Manager membership required.' using errcode = '42501';
  end if;

  select ws.payload
    into v_payload
    from public.workspace_snapshots ws
   where ws.organisation_id = v_org_id;

  if v_payload is not null and jsonb_typeof(v_payload) = 'object' then
    v_snap_srv := jsonb_array_length(coalesce(v_payload->'surveys', '[]'::jsonb));
    v_snap_pax := jsonb_array_length(coalesce(v_payload->'passengerMeasurements', '[]'::jsonb));
    v_snap_bag := jsonb_array_length(coalesce(v_payload->'baggageMeasurements', '[]'::jsonb));
    v_snap_dev := jsonb_array_length(coalesce(v_payload->'devices', '[]'::jsonb));
    v_snap_cal := jsonb_array_length(coalesce(v_payload->'calibrationRecords', '[]'::jsonb));
    select count(*)::integer
      into v_snap_sp
      from jsonb_each(coalesce(v_payload->'samplingPlans', '{}'::jsonb));

    select coalesce(sum((m->>'measuredMassKg')::numeric), 0)
      into v_snap_pax_sum
      from jsonb_array_elements(coalesce(v_payload->'passengerMeasurements', '[]'::jsonb)) as m;

    select coalesce(sum((b->>'weightKg')::numeric), 0)
      into v_snap_bag_sum
      from jsonb_array_elements(coalesce(v_payload->'baggageMeasurements', '[]'::jsonb)) as b;

    select md5(coalesce(string_agg(
      coalesce(s->>'id', '') || '|' || coalesce(s->>'name', '') || '|' || coalesce(s->>'status', ''),
      E'\n' order by coalesce(s->>'id', '')
    ), ''))
      into v_snap_srv_md5
      from jsonb_array_elements(coalesce(v_payload->'surveys', '[]'::jsonb)) as s;

    select md5(coalesce(string_agg(
      coalesce(m->>'id', '') || '|' || coalesce(m->>'surveyId', '') || '|' || to_char(round((m->>'measuredMassKg')::numeric, 2), 'FM9999990.00'),
      E'\n' order by coalesce(m->>'id', '')
    ), ''))
      into v_snap_pax_md5
      from jsonb_array_elements(coalesce(v_payload->'passengerMeasurements', '[]'::jsonb)) as m;

    select md5(coalesce(string_agg(
      coalesce(b->>'id', '') || '|' || coalesce(b->>'surveyId', '') || '|' || to_char(round((b->>'weightKg')::numeric, 2), 'FM9999990.00'),
      E'\n' order by coalesce(b->>'id', '')
    ), ''))
      into v_snap_bag_md5
      from jsonb_array_elements(coalesce(v_payload->'baggageMeasurements', '[]'::jsonb)) as b;

    -- Duplicate identifier check within snapshot JSON arrays
    select coalesce(sum(cnt - 1), 0)::integer
      into v_dup_snap_ids
      from (
        select 'srv:' || (s->>'id') as k, count(*) as cnt
          from jsonb_array_elements(coalesce(v_payload->'surveys', '[]'::jsonb)) as s
         group by s->>'id'
        having count(*) > 1
        union all
        select 'pax:' || (m->>'id') as k, count(*) as cnt
          from jsonb_array_elements(coalesce(v_payload->'passengerMeasurements', '[]'::jsonb)) as m
         group by m->>'id'
        having count(*) > 1
        union all
        select 'bag:' || (b->>'id') as k, count(*) as cnt
          from jsonb_array_elements(coalesce(v_payload->'baggageMeasurements', '[]'::jsonb)) as b
         group by b->>'id'
        having count(*) > 1
      ) dup;
  end if;

  select count(*)::integer into v_norm_srv from public.surveys where organisation_id = v_org_id;
  select count(*)::integer, coalesce(sum(measured_mass_kg), 0)
    into v_norm_pax, v_norm_pax_sum
    from public.passenger_measurements
   where organisation_id = v_org_id;
  select count(*)::integer, coalesce(sum(weight_kg), 0)
    into v_norm_bag, v_norm_bag_sum
    from public.baggage_measurements
   where organisation_id = v_org_id;
  select count(*)::integer into v_norm_dev from public.devices where organisation_id = v_org_id;
  select count(*)::integer into v_norm_cal from public.calibration_records where organisation_id = v_org_id;
  select count(*)::integer into v_norm_sp from public.sampling_plans where organisation_id = v_org_id;

  select md5(coalesce(string_agg(
    s.id || '|' || s.name || '|' || s.status,
    E'\n' order by s.id
  ), ''))
    into v_norm_srv_md5
    from public.surveys s
   where s.organisation_id = v_org_id;

  select md5(coalesce(string_agg(
    pm.id || '|' || pm.survey_id || '|' || to_char(round(pm.measured_mass_kg, 2), 'FM9999990.00'),
    E'\n' order by pm.id
  ), ''))
    into v_norm_pax_md5
    from public.passenger_measurements pm
   where pm.organisation_id = v_org_id;

  select md5(coalesce(string_agg(
    bm.id || '|' || bm.survey_id || '|' || to_char(round(bm.weight_kg, 2), 'FM9999990.00'),
    E'\n' order by bm.id
  ), ''))
    into v_norm_bag_md5
    from public.baggage_measurements bm
   where bm.organisation_id = v_org_id;

  -- Missing record checks (snapshot IDs missing in normalised tables or vice versa)
  if v_payload is not null and jsonb_typeof(v_payload) = 'object' then
    select coalesce((
      select count(*)::integer
        from jsonb_array_elements(coalesce(v_payload->'passengerMeasurements', '[]'::jsonb)) as m
       where not exists (
         select 1 from public.passenger_measurements pm
          where pm.organisation_id = v_org_id and pm.id = m->>'id'
       )
    ), 0) + coalesce((
      select count(*)::integer
        from jsonb_array_elements(coalesce(v_payload->'baggageMeasurements', '[]'::jsonb)) as b
       where not exists (
         select 1 from public.baggage_measurements bm
          where bm.organisation_id = v_org_id and bm.id = b->>'id'
       )
    ), 0) + coalesce((
      select count(*)::integer
        from jsonb_array_elements(coalesce(v_payload->'surveys', '[]'::jsonb)) as s
       where not exists (
         select 1 from public.surveys sv
          where sv.organisation_id = v_org_id and sv.id = s->>'id'
       )
    ), 0)
      into v_missing_or_dup;
  end if;
  v_missing_or_dup := v_missing_or_dup + v_dup_snap_ids;

  -- Cross-organisation & FK referential integrity verification across normalised tables
  select (
    (select count(*)::integer from public.passenger_measurements pm
      left join public.surveys s on s.organisation_id = pm.organisation_id and s.id = pm.survey_id
     where pm.organisation_id = v_org_id and s.id is null)
    +
    (select count(*)::integer from public.baggage_measurements bm
      left join public.surveys s on s.organisation_id = bm.organisation_id and s.id = bm.survey_id
     where bm.organisation_id = v_org_id and s.id is null)
  ) into v_cross_org;

  select (
    v_cross_org
    + (select count(*)::integer from public.sampling_plans sp
        left join public.surveys s on s.organisation_id = sp.organisation_id and s.id = sp.survey_id
       where sp.organisation_id = v_org_id and s.id is null)
    + (select count(*)::integer from public.calibration_records cr
        left join public.devices d on d.organisation_id = cr.organisation_id and d.device_id = cr.device_id
       where cr.organisation_id = v_org_id and d.id is null)
  ) into v_fk_violations;

  v_srv_checksum_ok := (v_snap_srv_md5 = v_norm_srv_md5);
  v_pax_checksum_ok := (v_snap_pax_md5 = v_norm_pax_md5);
  v_bag_checksum_ok := (v_snap_bag_md5 = v_norm_bag_md5);

  if (v_snap_srv > 0 and v_norm_srv = 0)
     or (v_snap_pax > 0 and v_norm_pax = 0)
     or (v_snap_bag > 0 and v_norm_bag = 0) then
    v_status := 'INCOMPLETE';
    v_passed := false;
  elsif v_snap_srv <> v_norm_srv
     or v_snap_pax <> v_norm_pax
     or v_snap_bag <> v_norm_bag
     or round(v_snap_pax_sum, 2) <> round(v_norm_pax_sum, 2)
     or round(v_snap_bag_sum, 2) <> round(v_norm_bag_sum, 2)
     or not v_srv_checksum_ok
     or not v_pax_checksum_ok
     or not v_bag_checksum_ok
     or v_missing_or_dup > 0
     or v_fk_violations > 0 then
    v_status := 'FAIL';
    v_passed := false;
  elsif v_snap_dev <> v_norm_dev or v_snap_cal <> v_norm_cal or v_snap_sp <> v_norm_sp then
    v_status := 'REVIEW REQUIRED';
    v_passed := false;
  else
    v_status := 'PASS';
    v_passed := true;
  end if;

  return query select
    v_status,
    v_passed,
    v_snap_srv, v_norm_srv,
    v_snap_pax, v_norm_pax,
    round(v_snap_pax_sum, 2), round(v_norm_pax_sum, 2),
    v_snap_bag, v_norm_bag,
    round(v_snap_bag_sum, 2), round(v_norm_bag_sum, 2),
    v_snap_dev, v_norm_dev,
    v_snap_cal, v_norm_cal,
    v_snap_sp, v_norm_sp,
    v_srv_checksum_ok,
    v_pax_checksum_ok,
    v_bag_checksum_ok,
    v_missing_or_dup,
    v_cross_org,
    v_fk_violations,
    jsonb_build_object(
      'organisationId', v_org_id,
      'requesterRole', v_role,
      'snapshotChecksums', jsonb_build_object(
        'surveysMd5', v_snap_srv_md5,
        'paxMd5', v_snap_pax_md5,
        'baggageMd5', v_snap_bag_md5
      ),
      'normalizedChecksums', jsonb_build_object(
        'surveysMd5', v_norm_srv_md5,
        'paxMd5', v_norm_pax_md5,
        'baggageMd5', v_norm_bag_md5
      ),
      'duplicateSnapshotIds', v_dup_snap_ids,
      'checkedAt', now()
    );
end;
$$;

revoke all on function public.verify_normalized_parity(text, uuid) from public, anon, authenticated;
grant execute on function public.verify_normalized_parity(text, uuid) to service_role;

-- -----------------------------------------------------------------------------
-- 2. Security Fix 2: Restrict save_workspace_with_audit() and all alternate
--    write/migration RPCs strictly to privileged backend role (service_role).
--    Browser clients CANNOT execute workspace write RPCs directly.
-- -----------------------------------------------------------------------------
revoke all on function public.backfill_workspace_to_normalized(text) from public, anon, authenticated;
grant execute on function public.backfill_workspace_to_normalized(text) to service_role;

revoke all on function public.save_workspace_snapshot_optimistic(text, bigint, jsonb, integer, text, uuid) from public, anon, authenticated;
grant execute on function public.save_workspace_snapshot_optimistic(text, bigint, jsonb, integer, text, uuid) to service_role;

revoke all on function public.migrate_embedded_audit_events(text) from public, anon, authenticated;
grant execute on function public.migrate_embedded_audit_events(text) to service_role;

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
  v_org_id text := nullif(btrim(coalesce(p_organisation_id, '')), '');
  v_existing_rev bigint;
  v_existing_payload jsonb;
  v_role text;
  v_perm_allowed boolean;
  v_perm_error text;
  v_ev jsonb;
  v_ev_id text;
  v_ev_action text;
  v_ev_entity_type text;
  v_ev_entity_id text;
  v_ev_count integer := 0;
  v_next_rev bigint;
begin
  -- Defence-in-depth: block direct anon/authenticated JWT claims even if grants were misconfigured
  -- (supports both legacy JWT service_role and modern non-JWT sb_secret_* server keys)
  if auth.role() in ('anon', 'authenticated') then
    return query select false, 0::bigint, 'Access denied: direct client execution of workspace commit RPC is prohibited.', 0;
    return;
  end if;

  if v_org_id is null then
    return query select false, 0::bigint, 'Target organisation ID is required.', 0;
    return;
  end if;

  if p_updated_by is null then
    return query select false, 0::bigint, 'Authenticated user ID is required.', 0;
    return;
  end if;

  if p_schema_version is null or p_schema_version < 1 or p_schema_version > 10 then
    return query select false, 0::bigint, format('Unsupported workspace schema version: %s.', coalesce(p_schema_version::text, 'null')), 0;
    return;
  end if;

  if not exists (
    select 1
      from public.organisations o
     where o.id = v_org_id
       and o.status = 'active'
  ) then
    return query select false, 0::bigint, format('Target organisation ''%s'' does not exist or is inactive.', v_org_id), 0;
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
     and m.organisation_id = v_org_id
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
   where organisation_id = v_org_id
   for update;

  -- Enforce section-level RBAC directly inside PostgreSQL before INSERT or UPDATE
  select v.allowed, v.error_message
    into v_perm_allowed, v_perm_error
    from public.validate_workspace_section_permissions(
      v_role,
      v_org_id,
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
      v_org_id, p_payload, p_schema_version, v_next_rev, p_checksum_sha256, now(), p_updated_by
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
     where organisation_id = v_org_id;
  end if;

  -- Insert derived authoritative audit events inside the exact same transaction.
  -- Validates metadata, prevents duplicate event IDs, enforces approval role checks,
  -- and rolls back the snapshot update on any violation.
  for v_ev in select value from jsonb_array_elements(p_audit_events)
  loop
    v_ev_id := nullif(btrim(coalesce(v_ev->>'id', '')), '');
    if v_ev_id is null then
      v_ev_id := 'AUD-' || replace(gen_random_uuid()::text, '-', '');
    end if;

    v_ev_action := nullif(btrim(coalesce(v_ev->>'action', '')), '');
    v_ev_entity_type := nullif(btrim(coalesce(v_ev->>'entityType', '')), '');
    v_ev_entity_id := nullif(btrim(coalesce(v_ev->>'entityId', '')), '');

    if v_ev_action is null or v_ev_entity_type is null or v_ev_entity_id is null then
      raise exception 'Audit event metadata missing action, entityType, or entityId.';
    end if;

    if v_ev_action = 'Survey Approved' and v_role not in ('Administrator', 'Survey Manager') then
      raise exception 'Access denied: role ''%'' cannot commit Survey Approved audit events.', v_role;
    end if;

    if exists (select 1 from public.audit_events ae where ae.id = v_ev_id) then
      raise exception 'Duplicate audit event ID rejected: %.', v_ev_id;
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
      v_org_id,
      p_updated_by,
      v_role,
      v_ev_action,
      v_ev_entity_type,
      v_ev_entity_id,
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

revoke all on function public.save_workspace_with_audit(text, bigint, jsonb, integer, text, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.save_workspace_with_audit(text, bigint, jsonb, integer, text, uuid, jsonb) to service_role;

-- -----------------------------------------------------------------------------
-- 3. Authoritative Audit Migration Tracking & Deterministic Mapping Tables
-- -----------------------------------------------------------------------------
create table if not exists public.audit_migration_state (
  organisation_id text primary key references public.organisations(id) on delete cascade,
  source_checksum text not null,
  source_event_count integer not null default 0 check (source_event_count >= 0),
  existing_canonical_matches integer not null default 0 check (existing_canonical_matches >= 0),
  newly_imported_count integer not null default 0 check (newly_imported_count >= 0),
  unresolved_count integer not null default 0 check (unresolved_count >= 0),
  status text not null check (status in ('in_progress', 'completed', 'failed')),
  migration_version integer not null default 2 check (migration_version >= 1),
  initiated_by uuid references auth.users(id) on delete set null,
  started_at timestamptz not null default now(),
  completed_at timestamptz,
  last_error text
);

create table if not exists public.legacy_audit_event_mappings (
  id bigserial primary key,
  organisation_id text not null references public.organisations(id) on delete cascade,
  legacy_event_id text not null,
  canonical_audit_event_id text references public.audit_events(id) on delete restrict,
  matching_strategy text not null check (
    matching_strategy in ('exact_id', 'deterministic_key', 'legacy_imported', 'legacy_unverified')
  ),
  confidence_classification text not null check (
    confidence_classification in ('exact', 'high_confidence', 'legacy_imported', 'needs_review')
  ),
  source_checksum text not null,
  reviewer_status text not null default 'verified' check (
    reviewer_status in ('verified', 'needs_review', 'reviewed')
  ),
  migrated_at timestamptz not null default now(),
  unique (organisation_id, legacy_event_id)
);

create index if not exists idx_legacy_audit_mappings_org_canonical
  on public.legacy_audit_event_mappings (organisation_id, canonical_audit_event_id);

create index if not exists idx_legacy_audit_mappings_review
  on public.legacy_audit_event_mappings (organisation_id, reviewer_status)
  where reviewer_status = 'needs_review';

alter table public.audit_migration_state enable row level security;
alter table public.legacy_audit_event_mappings enable row level security;

drop policy if exists audit_migration_state_member_select on public.audit_migration_state;
create policy audit_migration_state_member_select on public.audit_migration_state
  for select using (public.is_org_member(organisation_id));

drop policy if exists legacy_audit_mappings_member_select on public.legacy_audit_event_mappings;
create policy legacy_audit_mappings_member_select on public.legacy_audit_event_mappings
  for select using (public.is_org_member(organisation_id));

revoke all on public.audit_migration_state from public, anon;
revoke insert, update, delete on public.audit_migration_state from authenticated;
grant select on public.audit_migration_state to authenticated;

revoke all on public.legacy_audit_event_mappings from public, anon;
revoke insert, update, delete on public.legacy_audit_event_mappings from authenticated;
grant select on public.legacy_audit_event_mappings to authenticated;

-- -----------------------------------------------------------------------------
-- 4. Server-only Idempotent Historical Audit Migration v2
--    - Validates active Administrator / Survey Manager requester
--    - Prevents concurrent duplicate migrations using row locking
--    - Uses exact ID & unique deterministic matching (no weak summary/action match)
--    - Preserves ambiguous historical items as 'legacy_unverified' (needs_review)
-- -----------------------------------------------------------------------------
create or replace function public.migrate_embedded_audit_events_v2(
  p_organisation_id text,
  p_requester_id uuid
)
returns table (
  status text,
  migrated_count integer,
  existing_canonical_matches integer,
  unresolved_count integer,
  total_embedded_count integer,
  source_checksum text
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_org_id text := nullif(btrim(coalesce(p_organisation_id, '')), '');
  v_role text;
  v_payload jsonb;
  v_embedded jsonb;
  v_source_checksum text;
  v_existing_state public.audit_migration_state%rowtype;
  v_ev jsonb;
  v_ev_id text;
  v_action text;
  v_entity_id text;
  v_ts timestamptz;
  v_ts_valid boolean;
  v_canonical_id text;
  v_det_match_count integer;
  v_migrated integer := 0;
  v_matched integer := 0;
  v_unresolved integer := 0;
  v_total integer := 0;
begin
  if p_requester_id is null then
    raise exception 'Verified requester UUID is required.' using errcode = '42501';
  end if;
  if v_org_id is null then
    raise exception 'Target organisation_id is required.' using errcode = '22023';
  end if;

  select m.role
    into v_role
    from public.organisation_memberships m
   where m.user_id = p_requester_id
     and m.organisation_id = v_org_id
     and m.status = 'active';

  if v_role is null or v_role not in ('Administrator', 'Survey Manager') then
    raise exception 'Only active Administrators or Survey Managers may migrate historical audit records.' using errcode = '42501';
  end if;

  select ws.payload
    into v_payload
    from public.workspace_snapshots ws
   where ws.organisation_id = v_org_id;

  v_embedded := case
    when v_payload is not null and jsonb_typeof(v_payload->'auditEvents') = 'array' then v_payload->'auditEvents'
    else '[]'::jsonb
  end;

  v_source_checksum := encode(digest(v_embedded::text, 'sha256'), 'hex');
  v_total := jsonb_array_length(v_embedded);

  -- Acquire row lock on migration state for concurrency control & idempotency
  insert into public.audit_migration_state (
    organisation_id, source_checksum, source_event_count, status, migration_version, initiated_by
  ) values (
    v_org_id, v_source_checksum, v_total, 'in_progress', 2, p_requester_id
  )
  on conflict (organisation_id) do nothing;

  select *
    into v_existing_state
    from public.audit_migration_state
   where organisation_id = v_org_id
   for update;

  if v_existing_state.status = 'completed' and v_existing_state.source_checksum = v_source_checksum then
    return query select
      'already_completed'::text,
      0,
      v_existing_state.existing_canonical_matches,
      v_existing_state.unresolved_count,
      v_existing_state.source_event_count,
      v_source_checksum;
    return;
  end if;

  update public.audit_migration_state
     set status = 'in_progress',
         source_checksum = v_source_checksum,
         source_event_count = v_total,
         initiated_by = p_requester_id,
         started_at = now(),
         last_error = null
   where organisation_id = v_org_id;

  perform set_config('definite_weight.allow_legacy_audit_import', 'on', true);

  for v_ev in select value from jsonb_array_elements(v_embedded)
  loop
    v_ev_id := nullif(btrim(coalesce(v_ev->>'id', '')), '');
    if v_ev_id is null then
      v_ev_id := 'AUD-LEG-' || md5(v_ev::text || ':' || v_org_id);
    end if;

    v_action := coalesce(nullif(btrim(v_ev->>'actionType'), ''), nullif(btrim(v_ev->>'action'), ''), 'Legacy Event');
    v_entity_id := coalesce(nullif(btrim(v_ev->>'entityId'), ''), 'workspace');

    v_ts_valid := false;
    begin
      if nullif(btrim(coalesce(v_ev->>'timestamp', '')), '') is not null then
        v_ts := (v_ev->>'timestamp')::timestamptz;
        v_ts_valid := true;
      else
        v_ts := now();
      end if;
    exception when others then
      v_ts := now();
      v_ts_valid := false;
    end;

    -- Skip if already mapped deterministically
    select m.canonical_audit_event_id
      into v_canonical_id
      from public.legacy_audit_event_mappings m
     where m.organisation_id = v_org_id
       and m.legacy_event_id = v_ev_id;

    if v_canonical_id is not null then
      v_matched := v_matched + 1;
      continue;
    end if;

    -- 1. Exact ID match in audit_events
    select ae.id
      into v_canonical_id
      from public.audit_events ae
     where ae.organisation_id = v_org_id
       and ae.id = v_ev_id;

    if v_canonical_id is not null then
      v_matched := v_matched + 1;
      insert into public.legacy_audit_event_mappings (
        organisation_id, legacy_event_id, canonical_audit_event_id,
        matching_strategy, confidence_classification, source_checksum, reviewer_status
      ) values (
        v_org_id, v_ev_id, v_canonical_id,
        'exact_id', 'exact', v_source_checksum, 'verified'
      ) on conflict (organisation_id, legacy_event_id) do nothing;
      continue;
    end if;

    -- 2. Unique deterministic composite match (entity_id + action + timestamp within 2s)
    v_det_match_count := 0;
    v_canonical_id := null;
    if v_ts_valid then
      select count(*)::integer, min(ae.id)
        into v_det_match_count, v_canonical_id
        from public.audit_events ae
       where ae.organisation_id = v_org_id
         and ae.entity_id = v_entity_id
         and lower(ae.action) = lower(v_action)
         and abs(extract(epoch from (ae.occurred_at - v_ts))) <= 2;
    end if;

    if v_det_match_count = 1 and v_canonical_id is not null then
      v_matched := v_matched + 1;
      insert into public.legacy_audit_event_mappings (
        organisation_id, legacy_event_id, canonical_audit_event_id,
        matching_strategy, confidence_classification, source_checksum, reviewer_status
      ) values (
        v_org_id, v_ev_id, v_canonical_id,
        'deterministic_key', 'high_confidence', v_source_checksum, 'verified'
      ) on conflict (organisation_id, legacy_event_id) do nothing;
      continue;
    end if;

    -- 3. Unmatched or ambiguous: preserve without silent merge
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
      v_org_id,
      null,
      null,
      v_action,
      coalesce(nullif(btrim(v_ev->>'entityType'), ''), 'legacy_snapshot_record'),
      v_entity_id,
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
        'migratedFromSnapshot', true,
        'ambiguousMatchCount', v_det_match_count
      )
    )
    on conflict (id) do nothing;

    if v_det_match_count > 1 or not v_ts_valid then
      v_unresolved := v_unresolved + 1;
      insert into public.legacy_audit_event_mappings (
        organisation_id, legacy_event_id, canonical_audit_event_id,
        matching_strategy, confidence_classification, source_checksum, reviewer_status
      ) values (
        v_org_id, v_ev_id, v_ev_id,
        'legacy_unverified', 'needs_review', v_source_checksum, 'needs_review'
      ) on conflict (organisation_id, legacy_event_id) do nothing;
    else
      v_migrated := v_migrated + 1;
      insert into public.legacy_audit_event_mappings (
        organisation_id, legacy_event_id, canonical_audit_event_id,
        matching_strategy, confidence_classification, source_checksum, reviewer_status
      ) values (
        v_org_id, v_ev_id, v_ev_id,
        'legacy_imported', 'legacy_imported', v_source_checksum, 'verified'
      ) on conflict (organisation_id, legacy_event_id) do nothing;
    end if;
  end loop;

  update public.audit_migration_state
     set status = 'completed',
         source_checksum = v_source_checksum,
         source_event_count = v_total,
         existing_canonical_matches = v_matched,
         newly_imported_count = v_migrated,
         unresolved_count = v_unresolved,
         completed_at = now(),
         last_error = null
   where organisation_id = v_org_id;

  return query select
    'completed'::text,
    v_migrated,
    v_matched,
    v_unresolved,
    v_total,
    v_source_checksum;
end;
$$;

revoke all on function public.migrate_embedded_audit_events_v2(text, uuid) from public, anon, authenticated;
grant execute on function public.migrate_embedded_audit_events_v2(text, uuid) to service_role;
