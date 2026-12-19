-- =============================================================================
-- Definite Weight — Survey Intelligence Engine
-- Migration: 202612180001_initial_schema.sql
-- Purpose:   Stage 2 central workspace persistence, organisation isolation,
--            optimistic locking, audit history, telemetry persistence,
--            and idempotent local-to-cloud migration tracking.
-- Target:    Supabase PostgreSQL 15+
-- =============================================================================

create extension if not exists pgcrypto;

-- 1. Organisations
create table if not exists public.organisations (
  id text primary key,
  name text not null,
  airline_codes text[] not null default '{}',
  regulatory_framework text not null default 'EASA CAT.POL.MAB.100(e)',
  status text not null default 'active' check (status in ('active', 'suspended', 'archived')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 2. Organisation memberships (authoritative server-side RBAC)
create table if not exists public.organisation_memberships (
  user_id uuid not null references auth.users(id) on delete cascade,
  organisation_id text not null references public.organisations(id) on delete cascade,
  role text not null check (
    role in (
      'Administrator',
      'Survey Manager',
      'Data Collector',
      'Data Analyst',
      'Reviewer'
    )
  ),
  status text not null default 'active' check (status in ('active', 'invited', 'revoked')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, organisation_id)
);

create index if not exists idx_org_memberships_org_role
  on public.organisation_memberships (organisation_id, role)
  where status = 'active';

-- 3. Versioned workspace snapshots with optimistic locking revision counter
create table if not exists public.workspace_snapshots (
  organisation_id text primary key references public.organisations(id) on delete cascade,
  payload jsonb not null,
  schema_version integer not null check (schema_version >= 1),
  revision bigint not null default 1 check (revision >= 1),
  checksum_sha256 text not null,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null
);

-- 4. Immutable organisation-scoped audit events
create table if not exists public.audit_events (
  id text primary key,
  organisation_id text not null references public.organisations(id) on delete cascade,
  actor_id uuid references auth.users(id) on delete set null,
  actor_role text,
  action text not null,
  entity_type text not null,
  entity_id text not null,
  occurred_at timestamptz not null default now(),
  metadata jsonb not null default '{}'::jsonb
);

create index if not exists idx_audit_events_org_time
  on public.audit_events (organisation_id, occurred_at desc);

-- 5. Persistent Smart Station telemetry events (idempotent per organisation)
create table if not exists public.station_telemetry_events (
  id bigserial primary key,
  organisation_id text not null references public.organisations(id) on delete cascade,
  station_id text not null,
  event_type text not null check (
    event_type in ('register', 'heartbeat', 'measurement', 'diagnostics', 'upstream_pull')
  ),
  seq bigint not null,
  idempotency_key text,
  payload jsonb not null default '{}'::jsonb,
  recorded_at timestamptz not null,
  received_at timestamptz not null default now()
);

create unique index if not exists uq_station_telemetry_idempotency
  on public.station_telemetry_events (organisation_id, idempotency_key)
  where idempotency_key is not null;

create index if not exists idx_station_telemetry_org_seq
  on public.station_telemetry_events (organisation_id, seq desc);

create index if not exists idx_station_telemetry_station_time
  on public.station_telemetry_events (organisation_id, station_id, received_at desc);

-- 6. Local-to-cloud migration history (idempotent checksum tracking)
create table if not exists public.migration_history (
  id text primary key,
  organisation_id text not null references public.organisations(id) on delete cascade,
  source_schema_version integer not null,
  destination_schema_version integer not null,
  status text not null check (status in ('completed', 'skipped_duplicate', 'failed')),
  checksum_sha256 text not null,
  record_counts jsonb not null default '{}'::jsonb,
  migrated_by uuid references auth.users(id) on delete set null,
  migrated_at timestamptz not null default now()
);

create index if not exists idx_migration_history_org_checksum
  on public.migration_history (organisation_id, checksum_sha256);

-- 7. Atomic optimistic-locking upsert RPC (prevents concurrent data loss)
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

-- 8. Row Level Security (RLS)
alter table public.organisations enable row level security;
alter table public.organisation_memberships enable row level security;
alter table public.workspace_snapshots enable row level security;
alter table public.audit_events enable row level security;
alter table public.station_telemetry_events enable row level security;
alter table public.migration_history enable row level security;

-- Helper: check active membership in an organisation
create or replace function public.is_org_member(p_org_id text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
      from public.organisation_memberships
     where user_id = auth.uid()
       and organisation_id = p_org_id
       and status = 'active'
  );
$$;

create or replace function public.has_org_role(p_org_id text, p_roles text[])
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
      from public.organisation_memberships
     where user_id = auth.uid()
       and organisation_id = p_org_id
       and status = 'active'
       and role = any(p_roles)
  );
$$;

-- Revoke broad execute privileges on SECURITY DEFINER functions
revoke all on function public.save_workspace_snapshot_optimistic(text, bigint, jsonb, integer, text, uuid) from public, anon;
grant execute on function public.save_workspace_snapshot_optimistic(text, bigint, jsonb, integer, text, uuid) to authenticated, service_role;

revoke all on function public.is_org_member(text) from public, anon;
grant execute on function public.is_org_member(text) to authenticated, service_role;

revoke all on function public.has_org_role(text, text[]) from public, anon;
grant execute on function public.has_org_role(text, text[]) to authenticated, service_role;

-- Organisations policies
drop policy if exists org_select_member on public.organisations;
create policy org_select_member on public.organisations
  for select using (public.is_org_member(id));

-- Memberships policies (users can view memberships in their org; only Administrators manage)
drop policy if exists memberships_select_same_org on public.organisation_memberships;
create policy memberships_select_same_org on public.organisation_memberships
  for select using (user_id = auth.uid() or public.has_org_role(organisation_id, array['Administrator']));

drop policy if exists memberships_admin_manage on public.organisation_memberships;
create policy memberships_admin_manage on public.organisation_memberships
  for all using (public.has_org_role(organisation_id, array['Administrator']))
  with check (public.has_org_role(organisation_id, array['Administrator']));

-- Workspace snapshots policies: read by org members; direct INSERT/UPDATE blocked so all writes
-- must flow through save_workspace_snapshot_optimistic RPC with optimistic locking & identity check.
drop policy if exists workspace_select_member on public.workspace_snapshots;
create policy workspace_select_member on public.workspace_snapshots
  for select using (public.is_org_member(organisation_id));

drop policy if exists workspace_insert_writer on public.workspace_snapshots;
drop policy if exists workspace_update_writer on public.workspace_snapshots;

-- Audit events policies (append-only for members, readable by members)
drop policy if exists audit_select_member on public.audit_events;
create policy audit_select_member on public.audit_events
  for select using (public.is_org_member(organisation_id));

drop policy if exists audit_insert_member on public.audit_events;
create policy audit_insert_member on public.audit_events
  for insert with check (public.is_org_member(organisation_id));

-- Telemetry events policies (readable by org members; hardware writes go through server gateway)
drop policy if exists telemetry_select_member on public.station_telemetry_events;
create policy telemetry_select_member on public.station_telemetry_events
  for select using (public.is_org_member(organisation_id));

-- Migration history policies
drop policy if exists migration_select_member on public.migration_history;
create policy migration_select_member on public.migration_history
  for select using (public.is_org_member(organisation_id));

drop policy if exists migration_insert_manager on public.migration_history;
create policy migration_insert_manager on public.migration_history
  for insert with check (public.has_org_role(organisation_id, array['Administrator', 'Survey Manager']));
