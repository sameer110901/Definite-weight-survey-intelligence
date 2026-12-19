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

function stableJson(value: unknown): string {
  if (value === undefined) return 'undefined';
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((v) => stableJson(v)).join(',')}]`;
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableJson(obj[k])}`).join(',')}}`;
}

function preservesExistingById(
  existing: unknown,
  next: unknown,
  requireExactMatch = true
): boolean {
  if (!Array.isArray(existing)) return true;
  if (!Array.isArray(next)) return existing.length === 0;
  const nextById = new Map<string, unknown>();
  for (const item of next) {
    if (item && typeof item === 'object' && typeof (item as { id?: unknown }).id === 'string') {
      nextById.set((item as { id: string }).id, item);
    }
  }
  for (const prevItem of existing) {
    if (!prevItem || typeof prevItem !== 'object') continue;
    const prevId = (prevItem as { id?: unknown }).id;
    if (typeof prevId !== 'string' || !prevId) continue;
    if (!nextById.has(prevId)) return false;
    if (requireExactMatch && stableJson(nextById.get(prevId)) !== stableJson(prevItem)) {
      return false;
    }
  }
  return true;
}

/**
 * Enforces section-level RBAC on workspace snapshot writes identically to the PostgreSQL
 * `public.validate_workspace_section_permissions()` function so neither Express callers nor
 * direct RPC callers can bypass organisation isolation, role limits, or append-only audit history.
 */
export function validateWorkspaceWritePermissions(
  role: ServerUserRole,
  existingPayload: unknown,
  nextPayload: unknown,
  expectedOrganisationId?: string
): { allowed: true } | { allowed: false; forbiddenSections: string[]; error: string } {
  if (!nextPayload || typeof nextPayload !== 'object' || Array.isArray(nextPayload)) {
    return {
      allowed: false,
      forbiddenSections: ['payload'],
      error: 'Workspace payload must be an object.',
    };
  }

  const next = nextPayload as Record<string, unknown>;
  const nextOrg = next.organisation as { id?: unknown } | undefined;
  if (
    expectedOrganisationId &&
    nextOrg &&
    typeof nextOrg.id === 'string' &&
    nextOrg.id.trim().length > 0 &&
    nextOrg.id.trim() !== expectedOrganisationId
  ) {
    return {
      allowed: false,
      forbiddenSections: ['organisation.id'],
      error: `Organisation identity mismatch: payload targets '${nextOrg.id.trim()}', expected '${expectedOrganisationId}'.`,
    };
  }

  if (role === 'Reviewer') {
    return {
      allowed: false,
      forbiddenSections: ['workspace'],
      error: "Access denied: role 'Reviewer' is read-only.",
    };
  }
  // Initial workspace creation when no snapshot exists yet is only allowed for Administrator / Survey Manager
  if (!existingPayload || typeof existingPayload !== 'object') {
    if (role === 'Administrator' || role === 'Survey Manager') {
      return { allowed: true };
    }
    return {
      allowed: false,
      forbiddenSections: ['initial_workspace'],
      error: `Access denied: role '${role}' cannot initialise a new organisation workspace.`,
    };
  }

  if (role === 'Administrator') {
    return { allowed: true };
  }

  const prev = existingPayload as Record<string, unknown>;
  const forbidden: string[] = [];

  const checkUnchanged = (keys: string[]) => {
    for (const key of keys) {
      if (stableJson(prev[key]) !== stableJson(next[key])) {
        forbidden.push(key);
      }
    }
  };

  // Non-administrators may never modify organisation metadata, user accounts, or system settings
  checkUnchanged(['organisation', 'users', 'settings', 'stationIntegrationSettings']);

  // Append-only auditEvents for all non-administrators
  if (!preservesExistingById(prev.auditEvents, next.auditEvents, true)) {
    forbidden.push('auditEvents (mutation/deletion)');
  }

  if (role === 'Data Analyst') {
    checkUnchanged([
      'passengerMeasurements',
      'baggageMeasurements',
      'devices',
      'calibrationRecords',
      'smartStations',
    ]);
    if (!preservesExistingById(prev.surveys, next.surveys, false)) {
      forbidden.push('surveys (deletion)');
    }
  }

  if (role === 'Data Collector') {
    checkUnchanged([
      'surveys',
      'devices',
      'calibrationRecords',
      'samplingPlans',
      'checklistBySurvey',
      'reports',
      'issueOverrides',
      'representativenessReviews',
    ]);
    if (!preservesExistingById(prev.passengerMeasurements, next.passengerMeasurements, true)) {
      forbidden.push('passengerMeasurements (overwrite/deletion)');
    }
    if (!preservesExistingById(prev.baggageMeasurements, next.baggageMeasurements, true)) {
      forbidden.push('baggageMeasurements (overwrite/deletion)');
    }
  }

  if (forbidden.length > 0) {
    return {
      allowed: false,
      forbiddenSections: forbidden,
      error: `Access denied: role '${role}' cannot modify protected workspace section(s): ${forbidden.join(', ')}.`,
    };
  }
  return { allowed: true };
}

export interface AuditEventInput {
  organisationId: string;
  actorId?: string | null;
  actorRole?: string | null;
  action: string;
  entityType: string;
  entityId: string;
  correctionOfEventId?: string | null;
  correctionReason?: string | null;
  metadata?: Record<string, unknown>;
}

/**
 * Validates and normalises an append-only audit event using verified session identity
 * and active organisation membership role. Rejects actor/role impersonation and enforces
 * server-side UTC timestamps and correction references.
 */
export function validateAuditEventAppend(
  verifiedUserId: string,
  verifiedActiveRole: ServerUserRole,
  verifiedOrganisationId: string,
  input: AuditEventInput
):
  | {
      ok: true;
      event: {
        organisationId: string;
        actorId: string;
        actorRole: ServerUserRole;
        action: string;
        entityType: string;
        entityId: string;
        occurredAt: string;
        correctionOfEventId: string | null;
        correctionReason: string | null;
        metadata: Record<string, unknown>;
      };
    }
  | { ok: false; status: number; error: string } {
  if (!verifiedUserId || !verifiedOrganisationId) {
    return { ok: false, status: 401, error: 'Verified session and organisation identity required.' };
  }
  if (input.organisationId !== verifiedOrganisationId) {
    return { ok: false, status: 403, error: 'Cross-organisation audit event rejected.' };
  }
  if (input.actorId && input.actorId !== verifiedUserId) {
    return {
      ok: false,
      status: 403,
      error: 'Audit actor impersonation blocked: actorId must match the authenticated user.',
    };
  }
  if (input.actorRole && input.actorRole !== verifiedActiveRole) {
    return {
      ok: false,
      status: 403,
      error: 'Audit role spoofing blocked: actorRole must match active organisation membership.',
    };
  }
  if (!input.action?.trim() || !input.entityType?.trim() || !input.entityId?.trim()) {
    return { ok: false, status: 400, error: 'action, entityType, and entityId are required.' };
  }
  const isCorrection = /(correct|amend|edit|override)/i.test(input.action);
  const correctionOf = input.correctionOfEventId?.trim() || null;
  const correctionReason = input.correctionReason?.trim() || null;
  if (isCorrection && (!correctionOf || !correctionReason)) {
    return {
      ok: false,
      status: 400,
      error: 'Correction/amendment audit events must include correctionOfEventId and correctionReason.',
    };
  }
  return {
    ok: true,
    event: {
      organisationId: verifiedOrganisationId,
      actorId: verifiedUserId,
      actorRole: verifiedActiveRole,
      action: input.action.trim(),
      entityType: input.entityType.trim(),
      entityId: input.entityId.trim(),
      occurredAt: new Date().toISOString(),
      correctionOfEventId: correctionOf,
      correctionReason,
      metadata: input.metadata ?? {},
    },
  };
}

export interface TelemetryDeadLetterEntry {
  record: TelemetryPersistenceRecord;
  dedupeKey: string;
  attempts: number;
  lastError: string;
  failedAt: string;
}

export interface TelemetryPersistenceStatus {
  enabled: boolean;
  persistedCount: number;
  duplicateCount: number;
  failedCount: number;
  pendingCount: number;
  retriedCount: number;
  deadLetterCount: number;
  lastError: string | null;
  lastSuccessAt: string | null;
}

/**
 * Bounded retry queue for persisting Smart Station telemetry events without silent drops.
 * Uses exponential backoff, preserves failed records in an observable dead-letter queue,
 * and supports explicit retry for recovery after transient outages.
 */
export class TelemetryPersistenceQueue {
  private readonly persistFn: (record: TelemetryPersistenceRecord) => Promise<{ ok: boolean; duplicate?: boolean } | unknown>;
  private readonly maxRetries: number;
  private readonly baseDelayMs: number;
  private readonly maxPending: number;
  private readonly maxDeadLetters: number;
  private readonly seenKeys = new Set<string>();
  private readonly deadLetters: TelemetryDeadLetterEntry[] = [];
  private persistedCount = 0;
  private duplicateCount = 0;
  private failedCount = 0;
  private pendingCount = 0;
  private retriedCount = 0;
  private lastError: string | null = null;
  private lastSuccessAt: string | null = null;

  constructor(
    persistFn: (record: TelemetryPersistenceRecord) => Promise<{ ok: boolean; duplicate?: boolean } | unknown>,
    options: { maxRetries?: number; baseDelayMs?: number; maxPending?: number; maxDeadLetters?: number } = {}
  ) {
    this.persistFn = persistFn;
    this.maxRetries = options.maxRetries ?? 3;
    this.baseDelayMs = options.baseDelayMs ?? 150;
    this.maxPending = options.maxPending ?? 250;
    this.maxDeadLetters = options.maxDeadLetters ?? 200;
  }

  private buildDedupeKey(record: TelemetryPersistenceRecord): string {
    return record.idempotencyKey
      ? `${record.organisationId}::${record.idempotencyKey}`
      : `${record.organisationId}::${record.stationId}::${record.eventType}::${record.seq}`;
  }

  private pushDeadLetter(record: TelemetryPersistenceRecord, dedupeKey: string, attempts: number, lastError: string): void {
    const existingIdx = this.deadLetters.findIndex((d) => d.dedupeKey === dedupeKey);
    const entry: TelemetryDeadLetterEntry = {
      record,
      dedupeKey,
      attempts,
      lastError,
      failedAt: new Date().toISOString(),
    };
    if (existingIdx >= 0) {
      this.deadLetters[existingIdx] = entry;
    } else {
      this.deadLetters.push(entry);
      if (this.deadLetters.length > this.maxDeadLetters) {
        this.deadLetters.shift();
      }
    }
  }

  enqueue(record: TelemetryPersistenceRecord): Promise<{ ok: boolean; duplicate: boolean; attempts: number }> {
    const dedupeKey = this.buildDedupeKey(record);
    if (this.seenKeys.has(dedupeKey)) {
      this.duplicateCount += 1;
      return Promise.resolve({ ok: true, duplicate: true, attempts: 0 });
    }
    if (this.pendingCount >= this.maxPending) {
      this.failedCount += 1;
      const errMsg = `Telemetry persistence queue full (${this.maxPending} pending).`;
      this.lastError = errMsg;
      this.pushDeadLetter(record, dedupeKey, 0, errMsg);
      return Promise.resolve({ ok: false, duplicate: false, attempts: 0 });
    }
    this.seenKeys.add(dedupeKey);
    if (this.seenKeys.size > 5000) {
      const oldest = this.seenKeys.values().next().value;
      if (oldest !== undefined) this.seenKeys.delete(oldest);
    }

    this.pendingCount += 1;
    return this.executeWithRetry(record, dedupeKey);
  }

  private async executeWithRetry(
    record: TelemetryPersistenceRecord,
    dedupeKey: string
  ): Promise<{ ok: boolean; duplicate: boolean; attempts: number }> {
    let attempt = 0;
    try {
      while (attempt <= this.maxRetries) {
        attempt += 1;
        try {
          const result = await this.persistFn(record);
          const duplicate =
            typeof result === 'object' &&
            result !== null &&
            Boolean((result as { duplicate?: boolean }).duplicate);
          if (duplicate) {
            this.duplicateCount += 1;
          } else {
            this.persistedCount += 1;
          }
          // Remove from dead-letter list if a previously failed event succeeded on retry
          const dlIdx = this.deadLetters.findIndex((d) => d.dedupeKey === dedupeKey);
          if (dlIdx >= 0) this.deadLetters.splice(dlIdx, 1);
          this.lastSuccessAt = new Date().toISOString();
          return { ok: true, duplicate, attempts: attempt };
        } catch (err) {
          const errMsg = err instanceof Error ? err.message : 'Telemetry persistence failed.';
          this.lastError = errMsg;
          if (attempt > this.maxRetries) {
            this.failedCount += 1;
            this.seenKeys.delete(dedupeKey);
            this.pushDeadLetter(record, dedupeKey, attempt, errMsg);
            return { ok: false, duplicate: false, attempts: attempt };
          }
          this.retriedCount += 1;
          const delay = this.baseDelayMs * Math.pow(2, attempt - 1);
          await new Promise((resolve) => setTimeout(resolve, delay));
        }
      }
      return { ok: false, duplicate: false, attempts: attempt };
    } finally {
      this.pendingCount = Math.max(0, this.pendingCount - 1);
    }
  }

  getDeadLetterEvents(organisationId?: string): Array<{
    organisationId: string;
    stationId: string;
    eventType: TelemetryPersistenceRecord['eventType'];
    seq: number;
    idempotencyKey: string | null;
    recordedAt: string;
    attempts: number;
    lastError: string;
    failedAt: string;
  }> {
    const filtered = organisationId
      ? this.deadLetters.filter((d) => d.record.organisationId === organisationId)
      : this.deadLetters;
    return filtered.map((d) => ({
      organisationId: d.record.organisationId,
      stationId: d.record.stationId,
      eventType: d.record.eventType,
      seq: d.record.seq,
      idempotencyKey: d.record.idempotencyKey ?? null,
      recordedAt: d.record.recordedAt,
      attempts: d.attempts,
      lastError: d.lastError,
      failedAt: d.failedAt,
    }));
  }

  async retryDeadLetterEvents(organisationId?: string): Promise<{
    attempted: number;
    succeeded: number;
    duplicates: number;
    failed: number;
  }> {
    const targets = this.deadLetters
      .filter((d) => !organisationId || d.record.organisationId === organisationId)
      .map((d) => d.record);
    let succeeded = 0;
    let duplicates = 0;
    let failed = 0;
    for (const rec of targets) {
      const res = await this.enqueue(rec);
      if (res.ok) {
        if (res.duplicate) duplicates += 1;
        else succeeded += 1;
      } else {
        failed += 1;
      }
    }
    return { attempted: targets.length, succeeded, duplicates, failed };
  }

  getStatus(): TelemetryPersistenceStatus {
    return {
      enabled: true,
      persistedCount: this.persistedCount,
      duplicateCount: this.duplicateCount,
      failedCount: this.failedCount,
      pendingCount: this.pendingCount,
      retriedCount: this.retriedCount,
      deadLetterCount: this.deadLetters.length,
      lastError: this.lastError,
      lastSuccessAt: this.lastSuccessAt,
    };
  }
}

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

export interface SupabaseAuthSessionResult {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  user: VerifiedAuthUser;
}

export async function signInWithSupabasePassword(
  email: string,
  password: string,
  config: SupabaseServerConfig,
  fetchImpl: typeof fetch = fetch
): Promise<{ ok: true; session: SupabaseAuthSessionResult } | { ok: false; status: number; error: string }> {
  if (!config.configured || !config.url || !config.anonKey) {
    return { ok: false, status: 503, error: 'Supabase authentication is not configured on the server.' };
  }
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8_000);
    const res = await fetchImpl(`${config.url}/auth/v1/token?grant_type=password`, {
      method: 'POST',
      headers: {
        apikey: config.anonKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ email, password }),
      signal: controller.signal,
    });
    clearTimeout(timeout);
    if (!res.ok) {
      return { ok: false, status: 401, error: 'Invalid email or password.' };
    }
    const data = (await res.json()) as {
      access_token?: string;
      refresh_token?: string;
      expires_in?: number;
      user?: { id?: string; email?: string };
    };
    if (!data.access_token || !data.refresh_token || !data.user?.id) {
      return { ok: false, status: 502, error: 'Incomplete session returned by authentication provider.' };
    }
    return {
      ok: true,
      session: {
        accessToken: data.access_token,
        refreshToken: data.refresh_token,
        expiresIn: Number(data.expires_in ?? 3600),
        user: { id: data.user.id, email: data.user.email ?? null },
      },
    };
  } catch {
    return { ok: false, status: 503, error: 'Authentication provider could not be reached.' };
  }
}

export async function refreshSupabaseAccessToken(
  refreshToken: string,
  config: SupabaseServerConfig,
  fetchImpl: typeof fetch = fetch
): Promise<{ ok: true; session: SupabaseAuthSessionResult } | { ok: false; status: number; error: string }> {
  if (!config.configured || !config.url || !config.anonKey) {
    return { ok: false, status: 503, error: 'Supabase authentication is not configured on the server.' };
  }
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8_000);
    const res = await fetchImpl(`${config.url}/auth/v1/token?grant_type=refresh_token`, {
      method: 'POST',
      headers: {
        apikey: config.anonKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ refresh_token: refreshToken }),
      signal: controller.signal,
    });
    clearTimeout(timeout);
    if (!res.ok) {
      return { ok: false, status: 401, error: 'Session refresh failed; please sign in again.' };
    }
    const data = (await res.json()) as {
      access_token?: string;
      refresh_token?: string;
      expires_in?: number;
      user?: { id?: string; email?: string };
    };
    if (!data.access_token || !data.refresh_token || !data.user?.id) {
      return { ok: false, status: 502, error: 'Incomplete refreshed session returned by authentication provider.' };
    }
    return {
      ok: true,
      session: {
        accessToken: data.access_token,
        refreshToken: data.refresh_token,
        expiresIn: Number(data.expires_in ?? 3600),
        user: { id: data.user.id, email: data.user.email ?? null },
      },
    };
  } catch {
    return { ok: false, status: 503, error: 'Authentication provider could not be reached.' };
  }
}

export async function revokeSupabaseSession(
  accessToken: string,
  config: SupabaseServerConfig,
  fetchImpl: typeof fetch = fetch
): Promise<{ ok: boolean }> {
  if (!config.configured || !config.url || !accessToken.trim()) {
    return { ok: false };
  }
  const apiKey = config.anonKey || config.serviceRoleKey;
  if (!apiKey) return { ok: false };
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5_000);
    const res = await fetchImpl(`${config.url}/auth/v1/logout`, {
      method: 'POST',
      headers: {
        apikey: apiKey,
        Authorization: `Bearer ${accessToken}`,
      },
      signal: controller.signal,
    });
    clearTimeout(timeout);
    return { ok: res.ok };
  } catch {
    return { ok: false };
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
  organisationName?: string;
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
  listMemberships?(userId: string, userToken?: string): Promise<OrganisationMembership[]>;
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

  async listMemberships(userId: string, userToken?: string): Promise<OrganisationMembership[]> {
    const url = `${this.config.url}/rest/v1/organisation_memberships?user_id=eq.${encodeURIComponent(userId)}&status=eq.active&select=user_id,organisation_id,role,status,organisations(name)`;
    const res = await this.fetchImpl(url, { headers: this.headers(userToken) });
    if (!res.ok) return [];
    const rows = (await res.json()) as {
      user_id: string;
      organisation_id: string;
      role: ServerUserRole;
      status: 'active' | 'invited' | 'revoked';
      organisations?: { name?: string } | null;
    }[];
    return rows.map((row) => ({
      userId: row.user_id,
      organisationId: row.organisation_id,
      role: row.role,
      status: row.status,
      organisationName: row.organisations?.name || row.organisation_id,
    }));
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

  async listMemberships(userId: string): Promise<OrganisationMembership[]> {
    return Array.from(this.memberships.values()).filter(
      (m) => m.userId === userId && m.status === 'active'
    );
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
