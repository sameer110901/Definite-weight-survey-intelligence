# Database Normalisation Path (Post-Snapshot Stage)

The Stage 2 migration (`supabase/migrations/202612180001_initial_schema.sql`) uses a **controlled shared-workspace snapshot** (`workspace_snapshots` JSONB with optimistic-locking `revision` checks). It is designed for safe single-writer / low-concurrency airline validation trials — **not** high-volume simultaneous multi-gate editing.

Before a live airline pilot with concurrent gate collection, normalise the JSONB workspace payload into dedicated organisation-scoped relational tables preserving existing IDs, foreign keys, transactional writes, and immutable audit history:

1. `surveys` (`id`, `organisation_id`, `reference_id`, `status`, `methodology_snapshot jsonb`, `created_at`, `updated_at`)
2. `sampling_plans` (`id`, `organisation_id`, `survey_id`, `calculation_mode`, `a_priori_provenance jsonb`, `inputs jsonb`, `updated_at`)
3. `passenger_measurements` (`id`, `organisation_id`, `survey_id`, `flight_id`, `device_id`, `weighing_unit_type`, `paired_infant_count`, `people_represented_count`, `selection_method`, `selection_probability`, `measured_mass_kg`, `original_mass_kg`, `inclusion_status jsonb`, `capture_source`, `session_id` UNIQUE per org)
4. `baggage_measurements` (`id`, `organisation_id`, `survey_id`, `baggage_id`, `flight_number`, `weight_kg`, `device_id`)
5. `measurement_devices` (`id`, `organisation_id`, `device_id`, `max_capacity_kg`, `resolution_kg`, `accuracy_spec_kg`, `calibration_expiry_date`)
6. `calibration_records` (`id`, `organisation_id`, `device_id`, `certificate_ref`, `calibration_date`, `expiry_date`, `max_deviation_kg`, `verified`)
7. `quality_issue_overrides` (`issue_id`, `organisation_id`, `survey_id`, `status`, `reviewer_id`, `reason`, `decided_at`)
8. `generated_reports` (`id`, `organisation_id`, `survey_id`, `version_number`, `calculation_mode`, `integrity_digest_sha256`, `manifest jsonb`, `generated_at`)
9. `station_telemetry_events` *(already normalised in Migration `202612180001`)*

## Privacy & Retention Considerations

- Pseudonymise operational survey identifiers and strip passenger names, PNRs, ticket numbers, and raw IATA BCBP strings before database ingestion.
- Hosting in an EU region does **not** by itself constitute GDPR compliance; operators remain responsible for lawful basis, DPIA, processor agreements (DPA), access governance, backup/recovery testing, and configured retention/deletion policies.
