-- =============================================================================
-- Definite Weight — Survey Intelligence Engine
-- Migration: 202612200002_stage_f1_normalized_tables.sql
-- Purpose:   Stage F.1.6 — Expand-Contract Additive Normalised PostgreSQL Schema
--            covering surveys, sampling plans, devices, calibration records,
--            passenger & baggage measurements, quality issues, calculation runs,
--            reports, aligned audit events FKs/indexes, RLS policies, and
--            idempotent backfill + parity verification SQL functions.
-- Target:    Supabase PostgreSQL 15+
-- Notes:     Additive only; preserves existing workspace_snapshots and
--            202612190001_stage_f2_rbac_and_audit_hardening.sql intact.
-- =============================================================================

-- 1. Surveys
create table if not exists public.surveys (
  id text not null,
  organisation_id text not null references public.organisations(id) on delete cascade,
  reference_id text not null,
  name text not null,
  status text not null,
  survey_type text not null,
  aircraft_type text,
  aircraft_category text not null default 'unknown'
    check (aircraft_category in ('aeroplane', 'helicopter', 'other', 'unknown')),
  aircraft_category_confirmed boolean not null default false,
  seating_capacity integer not null check (seating_capacity >= 1),
  flight_category text,
  operating_season text,
  start_date date not null,
  end_date date not null,
  primary_method text,
  methodology_version text not null,
  methodology_snapshot jsonb not null default '{}'::jsonb,
  routes jsonb not null default '[]'::jsonb,
  category_config jsonb not null default '{}'::jsonb,
  require_verified_calibration boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (organisation_id, id),
  unique (organisation_id, reference_id)
);

create index if not exists idx_surveys_org_status
  on public.surveys (organisation_id, status, updated_at desc);

-- 2. Sampling plans
create table if not exists public.sampling_plans (
  id text not null,
  organisation_id text not null references public.organisations(id) on delete cascade,
  survey_id text not null,
  version integer not null default 1 check (version >= 1),
  calculation_mode text not null default 'easa_regulatory',
  seating_capacity integer not null check (seating_capacity >= 1),
  confidence_level numeric(4,2) not null default 95,
  target_relative_accuracy numeric(6,4) not null default 0.01,
  all_adult_ratio_config jsonb not null default '{}'::jsonb,
  plan_payload jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  primary key (organisation_id, id),
  unique (organisation_id, survey_id, version),
  foreign key (organisation_id, survey_id)
    references public.surveys (organisation_id, id) on delete cascade
);

create index if not exists idx_sampling_plans_org_survey
  on public.sampling_plans (organisation_id, survey_id);

-- 3. Measurement devices
create table if not exists public.devices (
  id text not null,
  organisation_id text not null references public.organisations(id) on delete cascade,
  device_id text not null,
  method_type text not null,
  manufacturer text,
  model text,
  unit text not null default 'kg',
  max_capacity_kg numeric(8,2) not null check (max_capacity_kg > 0),
  resolution_kg numeric(8,4) not null check (resolution_kg > 0),
  accuracy_spec_kg numeric(8,4) not null check (accuracy_spec_kg >= 0),
  calibration_date date,
  calibration_cert_ref text,
  calibration_expiry_date date,
  location text,
  primary key (organisation_id, id),
  unique (organisation_id, device_id)
);

-- 4. Calibration records
create table if not exists public.calibration_records (
  id text not null,
  organisation_id text not null references public.organisations(id) on delete cascade,
  device_id text not null,
  certificate_ref text not null,
  calibration_date date not null,
  expiry_date date not null,
  calibrated_by text,
  max_deviation_kg numeric(8,4) not null default 0,
  verified boolean not null default false,
  created_at timestamptz not null default now(),
  primary key (organisation_id, id),
  foreign key (organisation_id, device_id)
    references public.devices (organisation_id, device_id) on delete cascade
);

create index if not exists idx_calibration_records_org_device_expiry
  on public.calibration_records (organisation_id, device_id, expiry_date desc);

-- 5. Passenger measurements
create table if not exists public.passenger_measurements (
  id text not null,
  organisation_id text not null references public.organisations(id) on delete cascade,
  survey_id text not null,
  flight_instance_id text not null,
  date date not null,
  time text,
  flight_number text not null,
  origin_airport text not null,
  destination_airport text not null,
  route_code text not null,
  direction text not null,
  season text not null,
  aircraft_type text,
  passenger_category text not null,
  measured_mass_kg numeric(7,2) not null check (measured_mass_kg > 0),
  original_mass_kg numeric(7,2) not null check (original_mass_kg > 0),
  unit text not null default 'kg',
  personal_belongings_included text not null default 'Unknown',
  hand_baggage_included text not null default 'Unknown',
  device_id text not null,
  calibration_status text not null default 'Unverified',
  quality_status text not null default 'Valid',
  is_flagged boolean not null default false,
  is_excluded boolean not null default false,
  capture_source text,
  session_id text,
  weighing_unit_type text,
  paired_infant_count smallint not null default 0,
  selection_method text,
  selection_probability numeric(8,6),
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  primary key (organisation_id, id),
  foreign key (organisation_id, survey_id)
    references public.surveys (organisation_id, id) on delete cascade
);

create index if not exists idx_pax_org_survey_date
  on public.passenger_measurements (organisation_id, survey_id, date);
create index if not exists idx_pax_org_flight_instance
  on public.passenger_measurements (organisation_id, flight_instance_id);
create index if not exists idx_pax_org_device
  on public.passenger_measurements (organisation_id, device_id);

-- 6. Baggage measurements
create table if not exists public.baggage_measurements (
  id text not null,
  organisation_id text not null references public.organisations(id) on delete cascade,
  survey_id text not null,
  baggage_id text not null,
  flight_instance_id text not null,
  date date not null,
  flight_number text not null,
  origin_airport text not null,
  destination_airport text not null,
  route_code text not null,
  direction text not null,
  season text not null,
  location_type text not null,
  weight_kg numeric(7,2) not null check (weight_kg > 0),
  original_weight_kg numeric(7,2) not null check (original_weight_kg > 0),
  device_id text not null,
  calibration_status text not null default 'Unverified',
  is_excluded boolean not null default false,
  notes text,
  created_at timestamptz not null default now(),
  primary key (organisation_id, id),
  foreign key (organisation_id, survey_id)
    references public.surveys (organisation_id, id) on delete cascade
);

create index if not exists idx_bag_org_survey_date
  on public.baggage_measurements (organisation_id, survey_id, date);
create index if not exists idx_bag_org_flight_instance
  on public.baggage_measurements (organisation_id, flight_instance_id);
create index if not exists idx_bag_org_device
  on public.baggage_measurements (organisation_id, device_id);

-- 7. Quality issues & reviewer overrides
create table if not exists public.quality_issues (
  id text not null,
  organisation_id text not null references public.organisations(id) on delete cascade,
  survey_id text not null,
  measurement_id text not null,
  record_type text not null,
  category text not null,
  severity text not null,
  review_status text not null default 'Open',
  description text not null,
  recommended_action text,
  override_record jsonb,
  updated_at timestamptz not null default now(),
  primary key (organisation_id, id),
  foreign key (organisation_id, survey_id)
    references public.surveys (organisation_id, id) on delete cascade
);

create index if not exists idx_quality_issues_org_survey_status
  on public.quality_issues (organisation_id, survey_id, review_status);

-- 8. Align audit_events indexes & composite organisation safety
create index if not exists idx_audit_events_org_entity_time
  on public.audit_events (organisation_id, entity_id, occurred_at desc);

-- 9. Immutable calculation runs
create table if not exists public.calculation_runs (
  id text not null,
  organisation_id text not null references public.organisations(id) on delete cascade,
  survey_id text not null,
  run_number integer not null default 1 check (run_number >= 1),
  calculation_mode text not null,
  methodology_version text not null,
  input_checksum_sha256 text not null,
  results jsonb not null,
  warnings jsonb not null default '[]'::jsonb,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (organisation_id, id),
  unique (organisation_id, survey_id, run_number),
  foreign key (organisation_id, survey_id)
    references public.surveys (organisation_id, id) on delete cascade
);

create or replace function public.prevent_calculation_run_mutation()
returns trigger
language plpgsql
as $$
begin
  raise exception 'calculation_runs rows are immutable evidence snapshots and cannot be updated or deleted.';
end;
$$;

drop trigger if exists trg_calculation_runs_immutable on public.calculation_runs;
create trigger trg_calculation_runs_immutable
  before update or delete on public.calculation_runs
  for each row execute function public.prevent_calculation_run_mutation();

-- 10. Reports
create table if not exists public.reports (
  id text not null,
  organisation_id text not null references public.organisations(id) on delete cascade,
  survey_id text not null,
  calculation_run_id text,
  version_number text not null,
  package_type text,
  selected_population text not null,
  confidence_level numeric(4,2) not null,
  dataset_snapshot_ref text not null,
  package_integrity_digest text,
  total_observations integer not null default 0,
  mean_kg numeric(7,3),
  data_quality_score numeric(5,2) not null default 0,
  calculation_mode text,
  regulatory_edition text,
  generated_by text not null,
  generated_at timestamptz not null,
  primary key (organisation_id, id),
  foreign key (organisation_id, survey_id)
    references public.surveys (organisation_id, id) on delete cascade,
  foreign key (organisation_id, calculation_run_id)
    references public.calculation_runs (organisation_id, id) on delete set null
);

create index if not exists idx_reports_org_survey_time
  on public.reports (organisation_id, survey_id, generated_at desc);

-- -----------------------------------------------------------------------------
-- Row-Level Security across normalised tables (strict organisation isolation)
-- -----------------------------------------------------------------------------
alter table public.surveys enable row level security;
alter table public.sampling_plans enable row level security;
alter table public.devices enable row level security;
alter table public.calibration_records enable row level security;
alter table public.passenger_measurements enable row level security;
alter table public.baggage_measurements enable row level security;
alter table public.quality_issues enable row level security;
alter table public.calculation_runs enable row level security;
alter table public.reports enable row level security;

do $$
declare
  v_table text;
begin
  for v_table in select unnest(array[
    'surveys', 'sampling_plans', 'devices', 'calibration_records',
    'passenger_measurements', 'baggage_measurements', 'quality_issues',
    'calculation_runs', 'reports'
  ]) loop
    execute format('drop policy if exists %I_member_select on public.%I', v_table, v_table);
    execute format(
      'create policy %I_member_select on public.%I for select using (public.is_org_member(organisation_id))',
      v_table, v_table
    );
  end loop;
end $$;

-- -----------------------------------------------------------------------------
-- Idempotent Expand-Contract Backfill Function (JSONB snapshot -> normalised)
-- -----------------------------------------------------------------------------
create or replace function public.backfill_workspace_to_normalized(
  p_organisation_id text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_payload jsonb;
  v_surveys integer := 0;
  v_plans integer := 0;
  v_devices integer := 0;
  v_cals integer := 0;
  v_pax integer := 0;
  v_bag integer := 0;
  v_reports integer := 0;
begin
  select payload into v_payload
  from public.workspace_snapshots
  where organisation_id = p_organisation_id;

  if v_payload is null then
    return jsonb_build_object('status', 'no_snapshot', 'organisation_id', p_organisation_id);
  end if;

  insert into public.surveys (
    id, organisation_id, reference_id, name, status, survey_type,
    aircraft_type, aircraft_category, aircraft_category_confirmed,
    seating_capacity, flight_category, operating_season,
    start_date, end_date, primary_method, methodology_version,
    methodology_snapshot, routes, category_config,
    require_verified_calibration, created_at, updated_at
  )
  select
    s->>'id',
    p_organisation_id,
    s->>'referenceId',
    s->>'name',
    s->>'status',
    s->>'surveyType',
    s->>'aircraftType',
    coalesce(nullif(s->>'aircraftCategory', ''), 'unknown'),
    coalesce((s->>'aircraftCategoryConfirmed')::boolean, false),
    greatest(1, coalesce((s->>'seatingCapacity')::integer, 1)),
    s->>'flightCategory',
    s->>'operatingSeason',
    (s->>'startDate')::date,
    (s->>'endDate')::date,
    s->>'primaryMethod',
    coalesce(s->>'methodologyVersion', 'Definite Weight EASA Methodology Profile v1.1'),
    coalesce(s->'methodologySnapshot', '{}'::jsonb),
    coalesce(s->'routes', '[]'::jsonb),
    coalesce(s->'categoryConfig', '{}'::jsonb),
    coalesce((s->>'requireVerifiedCalibration')::boolean, true),
    coalesce((s->>'createdAt')::timestamptz, now()),
    coalesce((s->>'updatedAt')::timestamptz, now())
  from jsonb_array_elements(coalesce(v_payload->'surveys', '[]'::jsonb)) as s
  on conflict (organisation_id, id) do update set
    name = excluded.name,
    status = excluded.status,
    aircraft_category = excluded.aircraft_category,
    aircraft_category_confirmed = excluded.aircraft_category_confirmed,
    seating_capacity = excluded.seating_capacity,
    updated_at = excluded.updated_at;
  get diagnostics v_surveys = row_count;

  insert into public.devices (
    id, organisation_id, device_id, method_type, manufacturer, model, unit,
    max_capacity_kg, resolution_kg, accuracy_spec_kg,
    calibration_date, calibration_cert_ref, calibration_expiry_date, location
  )
  select
    d->>'id',
    p_organisation_id,
    d->>'deviceId',
    d->>'methodType',
    d->>'manufacturer',
    d->>'model',
    coalesce(d->>'unit', 'kg'),
    greatest(1, coalesce((d->>'maxCapacityKg')::numeric, 200)),
    greatest(0.001, coalesce((d->>'resolutionKg')::numeric, 0.1)),
    greatest(0, coalesce((d->>'accuracySpecKg')::numeric, 0.1)),
    nullif(d->>'calibrationDate', '')::date,
    d->>'calibrationCertRef',
    nullif(d->>'calibrationExpiryDate', '')::date,
    d->>'location'
  from jsonb_array_elements(coalesce(v_payload->'devices', '[]'::jsonb)) as d
  on conflict (organisation_id, id) do nothing;
  get diagnostics v_devices = row_count;

  insert into public.calibration_records (
    id, organisation_id, device_id, certificate_ref,
    calibration_date, expiry_date, calibrated_by, max_deviation_kg, verified
  )
  select
    c->>'id',
    p_organisation_id,
    c->>'deviceId',
    c->>'certificateRef',
    (c->>'calibrationDate')::date,
    (c->>'expiryDate')::date,
    c->>'calibratedBy',
    coalesce((c->>'maxDeviationKg')::numeric, 0),
    coalesce((c->>'verified')::boolean, false)
  from jsonb_array_elements(coalesce(v_payload->'calibrationRecords', '[]'::jsonb)) as c
  on conflict (organisation_id, id) do nothing;
  get diagnostics v_cals = row_count;

  insert into public.sampling_plans (
    id, organisation_id, survey_id, version, calculation_mode,
    seating_capacity, confidence_level, target_relative_accuracy,
    all_adult_ratio_config, plan_payload, updated_at
  )
  select
    sp.value->>'id',
    p_organisation_id,
    sp.key,
    1,
    coalesce(sp.value->>'calculationMode', 'easa_regulatory'),
    greatest(1, coalesce((sp.value->>'seatingCapacity')::integer, 1)),
    coalesce((sp.value->>'confidenceLevel')::numeric, 95),
    coalesce((sp.value->>'targetRelativeAccuracy')::numeric, 0.01),
    coalesce(sp.value->'allAdultRatioConfig', '{}'::jsonb),
    sp.value,
    coalesce((sp.value->>'updatedAt')::timestamptz, now())
  from jsonb_each(coalesce(v_payload->'samplingPlans', '{}'::jsonb)) as sp
  on conflict (organisation_id, id) do nothing;
  get diagnostics v_plans = row_count;

  insert into public.passenger_measurements (
    id, organisation_id, survey_id, flight_instance_id, date, time,
    flight_number, origin_airport, destination_airport, route_code, direction,
    season, aircraft_type, passenger_category, measured_mass_kg, original_mass_kg,
    unit, personal_belongings_included, hand_baggage_included, device_id,
    calibration_status, quality_status, is_flagged, is_excluded,
    capture_source, session_id, weighing_unit_type, paired_infant_count,
    selection_method, selection_probability, metadata, created_at
  )
  select
    m->>'id',
    p_organisation_id,
    m->>'surveyId',
    coalesce(
      nullif(m->>'flightId', ''),
      upper(coalesce(m->>'flightNumber', '')) || '|' || coalesce(m->>'date', '') || '|' || upper(coalesce(m->>'routeCode', '')) || '|' || upper(coalesce(m->>'direction', ''))
    ),
    (m->>'date')::date,
    m->>'time',
    coalesce(m->>'flightNumber', ''),
    coalesce(m->>'originAirport', ''),
    coalesce(m->>'destinationAirport', ''),
    coalesce(m->>'routeCode', ''),
    coalesce(m->>'direction', 'Outbound'),
    coalesce(m->>'season', 'Autumn'),
    m->>'aircraftType',
    m->>'passengerCategory',
    (m->>'measuredMassKg')::numeric,
    coalesce((m->>'originalMassKg')::numeric, (m->>'measuredMassKg')::numeric),
    coalesce(m->>'unit', 'kg'),
    coalesce(m->>'personalBelongingsIncluded', 'Unknown'),
    coalesce(m->>'handBaggageIncluded', 'Unknown'),
    coalesce(m->>'deviceId', ''),
    coalesce(m->>'calibrationStatus', 'Unverified'),
    coalesce(m->>'qualityStatus', 'Valid'),
    coalesce((m->>'isFlagged')::boolean, false),
    coalesce((m->>'isExcluded')::boolean, false),
    m->>'captureSource',
    m->>'sessionId',
    m->>'weighingUnitType',
    coalesce((m->>'pairedInfantCount')::smallint, 0),
    m->>'selectionMethod',
    (m->>'selectionProbability')::numeric,
    m,
    coalesce((m->>'createdAt')::timestamptz, now())
  from jsonb_array_elements(coalesce(v_payload->'passengerMeasurements', '[]'::jsonb)) as m
  on conflict (organisation_id, id) do nothing;
  get diagnostics v_pax = row_count;

  insert into public.baggage_measurements (
    id, organisation_id, survey_id, baggage_id, flight_instance_id, date,
    flight_number, origin_airport, destination_airport, route_code, direction,
    season, location_type, weight_kg, original_weight_kg, device_id,
    calibration_status, is_excluded, notes, created_at
  )
  select
    b->>'id',
    p_organisation_id,
    b->>'surveyId',
    coalesce(b->>'baggageId', b->>'id'),
    upper(coalesce(b->>'flightNumber', '')) || '|' || coalesce(b->>'date', '') || '|' || upper(coalesce(b->>'routeCode', '')) || '|' || upper(coalesce(b->>'direction', '')),
    (b->>'date')::date,
    coalesce(b->>'flightNumber', ''),
    coalesce(b->>'originAirport', ''),
    coalesce(b->>'destinationAirport', ''),
    coalesce(b->>'routeCode', ''),
    coalesce(b->>'direction', 'Outbound'),
    coalesce(b->>'season', 'Autumn'),
    coalesce(b->>'locationType', 'Departure'),
    (b->>'weightKg')::numeric,
    coalesce((b->>'originalWeightKg')::numeric, (b->>'weightKg')::numeric),
    coalesce(b->>'deviceId', ''),
    coalesce(b->>'calibrationStatus', 'Unverified'),
    coalesce((b->>'isExcluded')::boolean, false),
    b->>'notes',
    coalesce((b->>'createdAt')::timestamptz, now())
  from jsonb_array_elements(coalesce(v_payload->'baggageMeasurements', '[]'::jsonb)) as b
  on conflict (organisation_id, id) do nothing;
  get diagnostics v_bag = row_count;

  insert into public.reports (
    id, organisation_id, survey_id, version_number, package_type,
    selected_population, confidence_level, dataset_snapshot_ref,
    package_integrity_digest, total_observations, mean_kg, data_quality_score,
    calculation_mode, regulatory_edition, generated_by, generated_at
  )
  select
    r->>'id',
    p_organisation_id,
    r->>'surveyId',
    coalesce(r->>'versionNumber', '1.0'),
    r->>'packageType',
    coalesce(r->>'selectedPopulation', 'all_adults'),
    coalesce((r->>'confidenceLevel')::numeric, 95),
    coalesce(r->>'datasetSnapshotRef', ''),
    r->>'packageIntegrityDigest',
    coalesce((r->>'totalObservations')::integer, 0),
    (r->>'meanKg')::numeric,
    coalesce((r->>'dataQualityScore')::numeric, 0),
    r->>'calculationMode',
    r->>'regulatoryEdition',
    coalesce(r->>'generatedBy', 'System'),
    coalesce((r->>'generatedAt')::timestamptz, now())
  from jsonb_array_elements(coalesce(v_payload->'reports', '[]'::jsonb)) as r
  on conflict (organisation_id, id) do nothing;
  get diagnostics v_reports = row_count;

  return jsonb_build_object(
    'status', 'backfilled',
    'organisation_id', p_organisation_id,
    'surveys', v_surveys,
    'sampling_plans', v_plans,
    'devices', v_devices,
    'calibration_records', v_cals,
    'passenger_measurements', v_pax,
    'baggage_measurements', v_bag,
    'reports', v_reports
  );
end;
$$;

-- -----------------------------------------------------------------------------
-- Parity Verification Function (Row counts, mass sums, identifiers, org links)
-- -----------------------------------------------------------------------------
create or replace function public.verify_normalized_parity(
  p_organisation_id text
)
returns table (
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
  cross_org_fk_violations integer
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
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
  v_cross_org integer := 0;
begin
  select payload into v_payload
  from public.workspace_snapshots
  where organisation_id = p_organisation_id;

  if v_payload is not null then
    v_snap_srv := jsonb_array_length(coalesce(v_payload->'surveys', '[]'::jsonb));
    v_snap_pax := jsonb_array_length(coalesce(v_payload->'passengerMeasurements', '[]'::jsonb));
    v_snap_bag := jsonb_array_length(coalesce(v_payload->'baggageMeasurements', '[]'::jsonb));
    select coalesce(sum((m->>'measuredMassKg')::numeric), 0)
      into v_snap_pax_sum
      from jsonb_array_elements(coalesce(v_payload->'passengerMeasurements', '[]'::jsonb)) as m;
    select coalesce(sum((b->>'weightKg')::numeric), 0)
      into v_snap_bag_sum
      from jsonb_array_elements(coalesce(v_payload->'baggageMeasurements', '[]'::jsonb)) as b;
  end if;

  select count(*)::integer into v_norm_srv from public.surveys where organisation_id = p_organisation_id;
  select count(*)::integer, coalesce(sum(measured_mass_kg), 0)
    into v_norm_pax, v_norm_pax_sum
    from public.passenger_measurements
    where organisation_id = p_organisation_id;
  select count(*)::integer, coalesce(sum(weight_kg), 0)
    into v_norm_bag, v_norm_bag_sum
    from public.baggage_measurements
    where organisation_id = p_organisation_id;

  select count(*)::integer into v_cross_org
  from public.passenger_measurements pm
  left join public.surveys s on s.organisation_id = pm.organisation_id and s.id = pm.survey_id
  where pm.organisation_id = p_organisation_id and s.id is null;

  return query select
    (
      v_snap_srv = v_norm_srv
      and v_snap_pax = v_norm_pax
      and v_snap_bag = v_norm_bag
      and round(v_snap_pax_sum, 2) = round(v_norm_pax_sum, 2)
      and round(v_snap_bag_sum, 2) = round(v_norm_bag_sum, 2)
      and v_cross_org = 0
    ),
    v_snap_srv, v_norm_srv,
    v_snap_pax, v_norm_pax,
    round(v_snap_pax_sum, 2), round(v_norm_pax_sum, 2),
    v_snap_bag, v_norm_bag,
    round(v_snap_bag_sum, 2), round(v_norm_bag_sum, 2),
    v_cross_org;
end;
$$;

revoke all on function public.backfill_workspace_to_normalized(text) from public, anon;
grant execute on function public.backfill_workspace_to_normalized(text) to service_role;

revoke all on function public.verify_normalized_parity(text) from public, anon;
grant execute on function public.verify_normalized_parity(text) to authenticated, service_role;
