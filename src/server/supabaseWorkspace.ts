import { createHash } from 'node:crypto';
import { isConfiguredSecret } from './stationGateway.ts';

export type ServerUserRole =
  | 'Administrator'
  | 'Survey Manager'
  | 'Data Collector'
  | 'Data Analyst'
  | 'Reviewer';

export interface ServerRolePermissions {
  canReadWorkspace: boolean;
  canWriteWorkspace: boolean;
  canMigrateWorkspace: boolean;
  canManageOrganisation: boolean;
  canGenerateReports: boolean;
}

export const ROLE_PERMISSIONS_SERVER: Record<ServerUserRole, ServerRolePermissions> = {
  Administrator: {
    canReadWorkspace: true,
    canWriteWorkspace: true,
    canMigrateWorkspace: true,
    canManageOrganisation: true,
    canGenerateReports: true,
  },
  'Survey Manager': {
    canReadWorkspace: true,
    canWriteWorkspace: true,
    canMigrateWorkspace: true,
    canManageOrganisation: false,
    canGenerateReports: true,
  },
  'Data Analyst': {
    canReadWorkspace: true,
    canWriteWorkspace: true,
    canMigrateWorkspace: false,
    canManageOrganisation: false,
    canGenerateReports: true,
  },
  'Data Collector': {
    canReadWorkspace: true,
    canWriteWorkspace: true,
    canMigrateWorkspace: false,
    canManageOrganisation: false,
    canGenerateReports: false,
  },
  Reviewer: {
    canReadWorkspace: true,
    canWriteWorkspace: false,
    canMigrateWorkspace: false,
    canManageOrganisation: false,
    canGenerateReports: false,
  },
};

export interface SupabaseServerConfig {
  configured: boolean;
  url: string | null;
  urlValid: boolean;
  urlError: string | null;
  anonKeyConfigured: boolean;
  anonKey: string | null;
  serviceRoleKeyConfigured: boolean;
  serviceRoleKey: string | null;
}

export function readSupabaseServerConfig(
  env: Record<string, string | undefined> = process.env
): SupabaseServerConfig {
  const rawUrl = (env.SUPABASE_URL || '').trim();
  const anonKeyRaw = (env.SUPABASE_ANON_KEY || '').trim();
  const serviceKeyRaw = (env.SUPABASE_SERVICE_ROLE_KEY || '').trim();

  let urlValid = false;
  let urlError: string | null = null;
  let normalizedUrl: string | null = null;

  if (rawUrl && isConfiguredSecret(rawUrl)) {
    try {
      const parsed = new URL(rawUrl);
      if (parsed.protocol !== 'https:' && env.SUPABASE_ALLOW_INSECURE_HTTP !== 'true') {
        urlError = 'SUPABASE_URL must use https://.';
      } else if (parsed.username || parsed.password) {
        urlError = 'SUPABASE_URL must not contain embedded credentials.';
      } else {
        normalizedUrl = parsed.origin;
        urlValid = true;
      }
    } catch {
      urlError = 'SUPABASE_URL is not a valid URL.';
    }
  } else {
    urlError = 'SUPABASE_URL is not configured.';
  }

  const anonKeyConfigured = isConfiguredSecret(anonKeyRaw);
  const serviceRoleKeyConfigured = isConfiguredSecret(serviceKeyRaw);
  const configured = Boolean(urlValid && normalizedUrl && (anonKeyConfigured || serviceRoleKeyConfigured));

  return {
    configured,
    url: normalizedUrl,
    urlValid,
    urlError: configured ? null : urlError,
    anonKeyConfigured,
    anonKey: anonKeyConfigured ? anonKeyRaw : null,
    serviceRoleKeyConfigured,
    serviceRoleKey: serviceRoleKeyConfigured ? serviceKeyRaw : null,
  };
}

export function buildStorageStatusReport(config: SupabaseServerConfig) {
  return {
    mode: config.configured ? 'supabase_configured' : 'demo_only',
    supabaseConfigured: config.configured,
    authConfigured: config.configured && config.anonKeyConfigured,
    serviceRoleConfigured: config.serviceRoleKeyConfigured,
    optimisticLocking: true,
    persistenceModel: config.configured
      ? 'workspace_snapshot_jsonb'
      : 'browser_local_storage_demo',
    message: config.configured
      ? 'Supabase PostgreSQL environment variables are configured on the server. Protected /api/workspace routes require verified bearer authentication and organisation membership.'
      : 'Central database (Supabase) is not configured in server Secrets. Running in clearly labelled DEMO mode; /api/workspace routes fail closed with HTTP 503.',
    missingEnvVars: [
      ...(!config.urlValid ? ['SUPABASE_URL'] : []),
      ...(!config.anonKeyConfigured ? ['SUPABASE_ANON_KEY'] : []),
    ],
    checkedAt: new Date().toISOString(),
  };
}

export interface StartupEnvValidationResult {
  warnings: string[];
  errors: string[];
}

/**
 * Validates server startup environment variables without ever printing secret values.
 * Distinguishes optional unconfigured demo mode from malformed or weak configuration.
 */
export function validateStartupEnvironment(
  env: Record<string, string | undefined> = process.env
): StartupEnvValidationResult {
  const warnings: string[] = [];
  const errors: string[] = [];

  const rawSupabaseUrl = (env.SUPABASE_URL || '').trim();
  const anonKey = (env.SUPABASE_ANON_KEY || '').trim();
  const serviceKey = (env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (rawSupabaseUrl) {
    const config = readSupabaseServerConfig(env);
    if (!config.urlValid && config.urlError) {
      errors.push(config.urlError);
    }
    if (!config.anonKeyConfigured && !config.serviceRoleKeyConfigured) {
      warnings.push(
        'SUPABASE_URL is set without SUPABASE_ANON_KEY or SUPABASE_SERVICE_ROLE_KEY; /api/workspace routes remain disabled (HTTP 503).'
      );
    }
    if (env.SUPABASE_ALLOW_INSECURE_HTTP === 'true' && env.NODE_ENV === 'production') {
      warnings.push(
        'SUPABASE_ALLOW_INSECURE_HTTP=true is enabled in production; HTTPS is required for live airline deployments.'
      );
    }
  } else if (anonKey || serviceKey) {
    warnings.push(
      'Supabase key is set without SUPABASE_URL; central storage remains unconfigured (HTTP 503).'
    );
  }

  const telemetryOrgId = (env.TELEMETRY_ORGANISATION_ID || '').trim();
  if (telemetryOrgId && !rawSupabaseUrl) {
    warnings.push(
      'TELEMETRY_ORGANISATION_ID is set without SUPABASE_URL; inbound telemetry will remain in-memory only.'
    );
  }

  const ingestKey = (env.SMART_STATION_INGEST_API_KEY || '').trim();
  if (ingestKey && ingestKey.length < 16) {
    warnings.push(
      'SMART_STATION_INGEST_API_KEY is shorter than 16 characters; inbound hardware ingestion stays fail-closed (HTTP 503).'
    );
  }

  const upstreamUrl = (env.SMART_STATION_API_BASE_URL || '').trim();
  if (upstreamUrl && isConfiguredSecret(upstreamUrl)) {
    try {
      const parsed = new URL(upstreamUrl);
      if (parsed.protocol !== 'https:' && env.SMART_STATION_ALLOW_INSECURE_HTTP !== 'true') {
        warnings.push('SMART_STATION_API_BASE_URL does not use https://.');
      }
      if (parsed.username || parsed.password) {
        errors.push('SMART_STATION_API_BASE_URL must not contain embedded credentials.');
      }
    } catch {
      errors.push('SMART_STATION_API_BASE_URL is not a valid URL.');
    }
  }

  return { warnings, errors };
}

export interface TelemetryPersistenceRecord {
  organisationId: string;
  stationId: string;
  eventType: 'register' | 'heartbeat' | 'measurement' | 'diagnostics' | 'upstream_pull';
  seq: number;
  idempotencyKey?: string | null;
  payload: Record<string, unknown>;
  recordedAt: string;
  receivedAt: string;
}

export interface VerifiedAuthUser {
  id: string;
  email: string | null;
}

export function extractBearerToken(authorizationHeader: string | undefined): string | null {
  if (!authorizationHeader) return null;
  const trimmed = authorizationHeader.trim();
  const match = /^Bearer\s+(.+)$/i.exec(trimmed);
  return match && match[1].trim().length > 0 ? match[1].trim() : null;
}

export async function verifySupabaseAccessToken(
  authorizationHeader: string | undefined,
  config: SupabaseServerConfig,
  fetchImpl: typeof fetch = fetch
): Promise<{ ok: true; user: VerifiedAuthUser; token: string } | { ok: false; status: number; error: string }> {
  if (!config.configured || !config.url) {
    return {
      ok: false,
      status: 503,
      error: 'Central database authentication is not configured on the server.',
    };
  }
  const token = extractBearerToken(authorizationHeader);
  if (!token) {
    return { ok: false, status: 401, error: 'Missing Bearer access token.' };
  }
  const apiKey = config.anonKey || config.serviceRoleKey;
  if (!apiKey) {
    return { ok: false, status: 503, error: 'Supabase API key is not configured on the server.' };
  }

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 6_000);
    const response = await fetchImpl(`${config.url}/auth/v1/user`, {
      method: 'GET',
      headers: {
        apikey: apiKey,
        Authorization: `Bearer ${token}`,
      },
      signal: controller.signal,
    });
    clearTimeout(timeout);

    if (!response.ok) {
      return { ok: false, status: 401, error: 'Invalid or expired access token.' };
    }
    const data = (await response.json()) as { id?: unknown; email?: unknown };
    if (typeof data.id !== 'string' || !data.id.trim()) {
      return { ok: false, status: 401, error: 'Authentication provider returned an invalid user identity.' };
    }
    return {
      ok: true,
      user: {
        id: data.id,
        email: typeof data.email === 'string' ? data.email : null,
      },
      token,
    };
  } catch {
    return { ok: false, status: 503, error: 'Authentication provider could not be reached.' };
  }
}

export function computePayloadChecksumSha256(payload: unknown): string {
  const serialized = JSON.stringify(payload ?? null);
  return createHash('sha256').update(serialized, 'utf8').digest('hex');
}

export function countWorkspaceRecords(payload: unknown): Record<string, number> {
  if (!payload || typeof payload !== 'object') {
    return { surveys: 0, passengerMeasurements: 0, baggageMeasurements: 0, devices: 0 };
  }
  const obj = payload as Record<string, unknown>;
  const len = (key: string) => (Array.isArray(obj[key]) ? (obj[key] as unknown[]).length : 0);
  return {
    surveys: len('surveys'),
    passengerMeasurements: len('passengerMeasurements'),
    baggageMeasurements: len('baggageMeasurements'),
    devices: len('devices'),
    calibrationRecords: len('calibrationRecords'),
    smartStations: len('smartStations'),
  };
}

export interface OrganisationMembership {
  userId: string;
  organisationId: string;
  role: ServerUserRole;
  status: 'active' | 'invited' | 'revoked';
}

export interface WorkspaceSnapshotRecord {
  organisationId: string;
  payload: unknown;
  schemaVersion: number;
  revision: number;
  checksumSha256: string;
  updatedAt: string;
  updatedBy: string | null;
}

export interface OptimisticSaveResult {
  applied: boolean;
  currentRevision: number;
  conflictMessage: string | null;
}

export interface MigrationResult {
  status: 'completed' | 'skipped_duplicate' | 'conflict';
  revision: number;
  checksumSha256: string;
  recordCounts: Record<string, number>;
  message: string;
}

export interface WorkspaceRepositoryBackend {
  getMembership(userId: string, organisationId: string, userToken?: string): Promise<OrganisationMembership | null>;
  getSnapshot(organisationId: string, userToken?: string): Promise<WorkspaceSnapshotRecord | null>;
  getRevision(organisationId: string, userToken?: string): Promise<number>;
  saveSnapshotOptimistic(params: {
    organisationId: string;
    expectedRevision: number;
    payload: unknown;
    schemaVersion: number;
    updatedBy: string;
    userToken?: string;
  }): Promise<OptimisticSaveResult>;
  migrateWorkspace(params: {
    organisationId: string;
    sourceSchemaVersion: number;
    destinationSchemaVersion: number;
    payload: unknown;
    migratedBy: string;
    allowOverwriteExisting?: boolean;
    userToken?: string;
  }): Promise<MigrationResult>;
  persistTelemetryEvent?(record: TelemetryPersistenceRecord): Promise<{ ok: boolean; duplicate: boolean }>;
  loadTelemetryEvents?(organisationId: string, sinceSeq?: number): Promise<TelemetryPersistenceRecord[]>;
}

/**
 * Real Supabase PostgREST + RPC backend adapter.
 * Uses the caller's verified JWT by default so Row Level Security (RLS) remains active.
 */
export class SupabasePostgrestWorkspaceBackend implements WorkspaceRepositoryBackend {
  private readonly config: SupabaseServerConfig;
  private readonly fetchImpl: typeof fetch;

  constructor(config: SupabaseServerConfig, fetchImpl: typeof fetch = fetch) {
    this.config = config;
    this.fetchImpl = fetchImpl;
  }

  private headers(userToken?: string): Record<string, string> {
    const apiKey = this.config.anonKey || this.config.serviceRoleKey || '';
    const bearer = userToken || this.config.serviceRoleKey || apiKey;
    return {
      apikey: apiKey,
      Authorization: `Bearer ${bearer}`,
      'Content-Type': 'application/json',
    };
  }

  async getMembership(
    userId: string,
    organisationId: string,
    userToken?: string
  ): Promise<OrganisationMembership | null> {
    const url = `${this.config.url}/rest/v1/organisation_memberships?user_id=eq.${encodeURIComponent(userId)}&organisation_id=eq.${encodeURIComponent(organisationId)}&status=eq.active&select=user_id,organisation_id,role,status`;
    const res = await this.fetchImpl(url, { headers: this.headers(userToken) });
    if (!res.ok) return null;
    const rows = (await res.json()) as {
      user_id: string;
      organisation_id: string;
      role: ServerUserRole;
      status: 'active' | 'invited' | 'revoked';
    }[];
    const row = rows[0];
    if (!row) return null;
    return {
      userId: row.user_id,
      organisationId: row.organisation_id,
      role: row.role,
      status: row.status,
    };
  }

  async getSnapshot(organisationId: string, userToken?: string): Promise<WorkspaceSnapshotRecord | null> {
    const url = `${this.config.url}/rest/v1/workspace_snapshots?organisation_id=eq.${encodeURIComponent(organisationId)}&select=organisation_id,payload,schema_version,revision,checksum_sha256,updated_at,updated_by`;
    const res = await this.fetchImpl(url, { headers: this.headers(userToken) });
    if (!res.ok) {
      throw new Error(`Database read failed (HTTP ${res.status}).`);
    }
    const rows = (await res.json()) as {
      organisation_id: string;
      payload: unknown;
      schema_version: number;
      revision: number;
      checksum_sha256: string;
      updated_at: string;
      updated_by: string | null;
    }[];
    const row = rows[0];
    if (!row) return null;
    return {
      organisationId: row.organisation_id,
      payload: row.payload,
      schemaVersion: row.schema_version,
      revision: Number(row.revision),
      checksumSha256: row.checksum_sha256,
      updatedAt: row.updated_at,
      updatedBy: row.updated_by,
    };
  }

  async getRevision(organisationId: string, userToken?: string): Promise<number> {
    const url = `${this.config.url}/rest/v1/workspace_snapshots?organisation_id=eq.${encodeURIComponent(organisationId)}&select=revision`;
    const res = await this.fetchImpl(url, { headers: this.headers(userToken) });
    if (!res.ok) {
      throw new Error(`Revision lookup failed (HTTP ${res.status}).`);
    }
    const rows = (await res.json()) as { revision: number }[];
    return rows[0] ? Number(rows[0].revision) : 0;
  }

  async saveSnapshotOptimistic(params: {
    organisationId: string;
    expectedRevision: number;
    payload: unknown;
    schemaVersion: number;
    updatedBy: string;
    userToken?: string;
  }): Promise<OptimisticSaveResult> {
    const checksum = computePayloadChecksumSha256(params.payload);
    const url = `${this.config.url}/rest/v1/rpc/save_workspace_snapshot_optimistic`;
    const res = await this.fetchImpl(url, {
      method: 'POST',
      headers: this.headers(params.userToken),
      body: JSON.stringify({
        p_organisation_id: params.organisationId,
        p_expected_revision: params.expectedRevision,
        p_payload: params.payload,
        p_schema_version: params.schemaVersion,
        p_checksum_sha256: checksum,
        p_updated_by: params.updatedBy,
      }),
    });
    if (!res.ok) {
      throw new Error(`Optimistic save RPC failed (HTTP ${res.status}).`);
    }
    const rows = (await res.json()) as {
      applied: boolean;
      current_revision: number;
      conflict_message: string | null;
    }[];
    const row = rows[0];
    return {
      applied: Boolean(row?.applied),
      currentRevision: Number(row?.current_revision ?? 0),
      conflictMessage: row?.conflict_message ?? null,
    };
  }

  async migrateWorkspace(params: {
    organisationId: string;
    sourceSchemaVersion: number;
    destinationSchemaVersion: number;
    payload: unknown;
    migratedBy: string;
    allowOverwriteExisting?: boolean;
    userToken?: string;
  }): Promise<MigrationResult> {
    const checksum = computePayloadChecksumSha256(params.payload);
    const recordCounts = countWorkspaceRecords(params.payload);

    // Idempotency check against migration_history
    const histUrl = `${this.config.url}/rest/v1/migration_history?organisation_id=eq.${encodeURIComponent(params.organisationId)}&checksum_sha256=eq.${encodeURIComponent(checksum)}&status=eq.completed&select=id`;
    const histRes = await this.fetchImpl(histUrl, { headers: this.headers(params.userToken) });
    if (histRes.ok) {
      const existing = (await histRes.json()) as { id: string }[];
      if (existing.length > 0) {
        const rev = await this.getRevision(params.organisationId, params.userToken);
        return {
          status: 'skipped_duplicate',
          revision: rev,
          checksumSha256: checksum,
          recordCounts,
          message: 'Identical workspace checksum was already migrated for this organisation.',
        };
      }
    }

    const currentRev = await this.getRevision(params.organisationId, params.userToken);
    if (currentRev > 0 && !params.allowOverwriteExisting) {
      return {
        status: 'conflict',
        revision: currentRev,
        checksumSha256: checksum,
        recordCounts,
        message: `Organisation workspace already exists at revision ${currentRev}. Explicit overwrite confirmation is required.`,
      };
    }

    const saveResult = await this.saveSnapshotOptimistic({
      organisationId: params.organisationId,
      expectedRevision: currentRev,
      payload: params.payload,
      schemaVersion: params.destinationSchemaVersion,
      updatedBy: params.migratedBy,
      userToken: params.userToken,
    });

    if (!saveResult.applied) {
      return {
        status: 'conflict',
        revision: saveResult.currentRevision,
        checksumSha256: checksum,
        recordCounts,
        message: saveResult.conflictMessage || 'Workspace revision changed during migration.',
      };
    }

    await this.fetchImpl(`${this.config.url}/rest/v1/migration_history`, {
      method: 'POST',
      headers: this.headers(params.userToken),
      body: JSON.stringify({
        id: `MIG-${Date.now().toString(36).toUpperCase()}`,
        organisation_id: params.organisationId,
        source_schema_version: params.sourceSchemaVersion,
        destination_schema_version: params.destinationSchemaVersion,
        status: 'completed',
        checksum_sha256: checksum,
        record_counts: recordCounts,
        migrated_by: params.migratedBy,
      }),
    });

    return {
      status: 'completed',
      revision: saveResult.currentRevision,
      checksumSha256: checksum,
      recordCounts,
      message: `Workspace migrated to revision ${saveResult.currentRevision}.`,
    };
  }

  async persistTelemetryEvent(
    record: TelemetryPersistenceRecord
  ): Promise<{ ok: boolean; duplicate: boolean }> {
    const url = `${this.config.url}/rest/v1/station_telemetry_events`;
    const body = {
      organisation_id: record.organisationId,
      station_id: record.stationId,
      event_type: record.eventType,
      seq: record.seq,
      idempotency_key: record.idempotencyKey ?? null,
      payload: record.payload,
      recorded_at: record.recordedAt,
      received_at: record.receivedAt,
    };
    const res = await this.fetchImpl(url, {
      method: 'POST',
      headers: {
        ...this.headers(),
        Prefer: 'resolution=ignore-duplicates,return=minimal',
      },
      body: JSON.stringify(body),
    });
    if (res.status === 409) {
      return { ok: true, duplicate: true };
    }
    if (!res.ok) {
      throw new Error(`Telemetry persistence failed (HTTP ${res.status}).`);
    }
    return { ok: true, duplicate: false };
  }

  async loadTelemetryEvents(
    organisationId: string,
    sinceSeq = 0
  ): Promise<TelemetryPersistenceRecord[]> {
    const safeSince = Number.isFinite(sinceSeq) && sinceSeq > 0 ? Math.floor(sinceSeq) : 0;
    const url = `${this.config.url}/rest/v1/station_telemetry_events?organisation_id=eq.${encodeURIComponent(organisationId)}&seq=gt.${safeSince}&order=seq.asc&limit=500&select=organisation_id,station_id,event_type,seq,idempotency_key,payload,recorded_at,received_at`;
    const res = await this.fetchImpl(url, { headers: this.headers() });
    if (!res.ok) {
      throw new Error(`Telemetry load failed (HTTP ${res.status}).`);
    }
    const rows = (await res.json()) as {
      organisation_id: string;
      station_id: string;
      event_type: TelemetryPersistenceRecord['eventType'];
      seq: number;
      idempotency_key: string | null;
      payload: Record<string, unknown>;
      recorded_at: string;
      received_at: string;
    }[];
    return rows.map((row) => ({
      organisationId: row.organisation_id,
      stationId: row.station_id,
      eventType: row.event_type,
      seq: Number(row.seq),
      idempotencyKey: row.idempotency_key,
      payload: row.payload,
      recordedAt: row.recorded_at,
      receivedAt: row.received_at,
    }));
  }
}

/**
 * Contract-compatible in-memory backend used ONLY in automated unit tests.
 * Never used as a silent fallback for production persistence.
 */
export class InMemoryTestWorkspaceBackend implements WorkspaceRepositoryBackend {
  private readonly memberships = new Map<string, OrganisationMembership>();
  private readonly snapshots = new Map<string, WorkspaceSnapshotRecord>();
  private readonly completedMigrationChecksums = new Set<string>();

  seedMembership(membership: OrganisationMembership) {
    this.memberships.set(`${membership.userId}::${membership.organisationId}`, membership);
  }

  async getMembership(userId: string, organisationId: string): Promise<OrganisationMembership | null> {
    const m = this.memberships.get(`${userId}::${organisationId}`);
    return m && m.status === 'active' ? m : null;
  }

  async getSnapshot(organisationId: string): Promise<WorkspaceSnapshotRecord | null> {
    return this.snapshots.get(organisationId) || null;
  }

  async getRevision(organisationId: string): Promise<number> {
    return this.snapshots.get(organisationId)?.revision ?? 0;
  }

  async saveSnapshotOptimistic(params: {
    organisationId: string;
    expectedRevision: number;
    payload: unknown;
    schemaVersion: number;
    updatedBy: string;
  }): Promise<OptimisticSaveResult> {
    const existing = this.snapshots.get(params.organisationId);
    const currentRev = existing?.revision ?? 0;
    if (params.expectedRevision !== currentRev) {
      return {
        applied: false,
        currentRevision: currentRev,
        conflictMessage: `Workspace revision conflict: submitted ${params.expectedRevision}, current ${currentRev}.`,
      };
    }
    const nextRev = currentRev + 1;
    this.snapshots.set(params.organisationId, {
      organisationId: params.organisationId,
      payload: params.payload,
      schemaVersion: params.schemaVersion,
      revision: nextRev,
      checksumSha256: computePayloadChecksumSha256(params.payload),
      updatedAt: new Date().toISOString(),
      updatedBy: params.updatedBy,
    });
    return { applied: true, currentRevision: nextRev, conflictMessage: null };
  }

  async migrateWorkspace(params: {
    organisationId: string;
    sourceSchemaVersion: number;
    destinationSchemaVersion: number;
    payload: unknown;
    migratedBy: string;
    allowOverwriteExisting?: boolean;
  }): Promise<MigrationResult> {
    const checksum = computePayloadChecksumSha256(params.payload);
    const recordCounts = countWorkspaceRecords(params.payload);
    const key = `${params.organisationId}::${checksum}`;
    if (this.completedMigrationChecksums.has(key)) {
      return {
        status: 'skipped_duplicate',
        revision: await this.getRevision(params.organisationId),
        checksumSha256: checksum,
        recordCounts,
        message: 'Identical workspace checksum was already migrated.',
      };
    }
    const currentRev = await this.getRevision(params.organisationId);
    if (currentRev > 0 && !params.allowOverwriteExisting) {
      return {
        status: 'conflict',
        revision: currentRev,
        checksumSha256: checksum,
        recordCounts,
        message: `Organisation workspace already exists at revision ${currentRev}.`,
      };
    }
    const saved = await this.saveSnapshotOptimistic({
      organisationId: params.organisationId,
      expectedRevision: currentRev,
      payload: params.payload,
      schemaVersion: params.destinationSchemaVersion,
      updatedBy: params.migratedBy,
    });
    if (!saved.applied) {
      return {
        status: 'conflict',
        revision: saved.currentRevision,
        checksumSha256: checksum,
        recordCounts,
        message: saved.conflictMessage || 'Revision conflict during migration.',
      };
    }
    this.completedMigrationChecksums.add(key);
    return {
      status: 'completed',
      revision: saved.currentRevision,
      checksumSha256: checksum,
      recordCounts,
      message: `Workspace migrated to revision ${saved.currentRevision}.`,
    };
  }
}
