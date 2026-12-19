-- Definite Weight — Phase 2 Security Hardening Forward Migration
-- Enforces caller identity checks in SECURITY DEFINER RPCs, revokes PUBLIC/anon execute
-- privileges, and removes direct INSERT/UPDATE RLS policies on workspace_snapshots so all
-- writes must use optimistic locking via public.save_workspace_snapshot_optimistic().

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

  if not exists (
    select 1
      from public.organisation_memberships m
     where m.user_id = p_updated_by
       and m.organisation_id = p_organisation_id
       and m.status = 'active'
       and m.role in ('Administrator', 'Survey Manager', 'Data Analyst', 'Data Collector')
  ) then
    return query select false, 0::bigint, 'Insufficient organisation permissions to modify workspace.';
    return;
  end if;

  select revision
    into v_existing_rev
    from public.workspace_snapshots
   where organisation_id = p_organisation_id
   for update;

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

revoke all on function public.is_org_member(text) from public, anon;
grant execute on function public.is_org_member(text) to authenticated, service_role;

revoke all on function public.has_org_role(text, text[]) from public, anon;
grant execute on function public.has_org_role(text, text[]) to authenticated, service_role;

-- Block direct INSERT/UPDATE writes through PostgREST so optimistic locking cannot be bypassed
drop policy if exists workspace_insert_writer on public.workspace_snapshots;
drop policy if exists workspace_update_writer on public.workspace_snapshots;

-- Enforce append-only telemetry integrity: deny direct client deletes/updates
drop policy if exists telemetry_insert_blocked on public.station_telemetry_events;
create policy telemetry_select_member on public.station_telemetry_events
  for select using (public.is_org_member(organisation_id));
