import type { AppState, UserRole } from '../types/domain';

export type WorkspaceSyncState =
  | 'connected'
  | 'saving'
  | 'saved'
  | 'offline'
  | 'sync_pending'
  | 'conflict'
  | 'error'
  | 'demo_local';

export interface StorageStatusInfo {
  mode: 'demo' | 'production';
  appEnv?: 'demo' | 'local' | 'staging' | 'production';
  supabaseProjectRef?: string | null;
  stagingGuardrailError?: string | null;
  syncState: WorkspaceSyncState;
  backendConfigured: boolean;
  authenticated: boolean;
  organisationId: string | null;
  revision: number | null;
  lastSavedAt: string | null;
  message: string;
}

export interface WorkspaceLoadResult {
  ok: boolean;
  organisationId?: string | null;
  role?: UserRole | null;
  state: AppState | null;
  revision: number;
  schemaVersion: number;
  checksumSha256: string | null;
  source: 'demo_local' | 'cloud_database' | 'none';
  error: string | null;
}

export interface WorkspaceSaveResult {
  ok: boolean;
  revision: number;
  conflict: boolean;
  error: string | null;
}

export interface WorkspaceMigrationResponse {
  ok: boolean;
  status: 'completed' | 'skipped_duplicate' | 'conflict' | 'error';
  revision: number;
  checksumSha256: string | null;
  recordCounts: Record<string, number>;
  message: string;
}

export interface AuthUserSummary {
  id: string;
  email: string | null;
}

export interface AuthOrganisationMembership {
  userId: string;
  organisationId: string;
  organisationName?: string;
  role: 'Administrator' | 'Survey Manager' | 'Data Collector' | 'Data Analyst' | 'Reviewer';
  status: 'active' | 'invited' | 'revoked';
}

export interface AuthSessionResponse {
  configured: boolean;
  authenticated: boolean;
  user: AuthUserSummary | null;
  organisations: AuthOrganisationMembership[];
  error?: string;
}

export interface AuthoritativeAuditEventItem {
  id: string;
  organisationId: string;
  actorId: string | null;
  actorRole: string | null;
  action: string;
  entityType: string;
  entityId: string;
  occurredAt: string;
  surveyId?: string | null;
  summary?: string | null;
  previousValue?: string | null;
  newValue?: string | null;
  correctionOfEventId?: string | null;
  correctionReason?: string | null;
  isLegacyImported: boolean;
  legacyActorName?: string | null;
  legacyActorRole?: string | null;
  metadata?: Record<string, unknown>;
}

export interface AuditMigrationStateInfo {
  status: 'not_started' | 'in_progress' | 'completed' | 'failed';
  sourceEventCount: number;
  existingCanonicalMatches: number;
  newlyImportedCount: number;
  unresolvedCount: number;
  completedAt: string | null;
}

export interface AuditEventsListResponse {
  ok: boolean;
  organisationId: string | null;
  events: AuthoritativeAuditEventItem[];
  total: number;
  page: number;
  pageSize: number;
  hasUnmigratedLegacy: boolean;
  unmigratedLegacyCount: number;
  auditMigrationState?: AuditMigrationStateInfo;
  error?: string;
}

export interface LegacyAuditMigrationResponse {
  ok: boolean;
  status?: 'completed' | 'already_completed' | 'in_progress' | 'failed';
  migratedCount: number;
  skippedExistingCount: number;
  existingCanonicalMatches?: number;
  unresolvedCount?: number;
  totalEmbeddedCount: number;
  sourceChecksum?: string;
  message: string;
}

export interface NormalizedParityCheckResponse {
  ok: boolean;
  organisationId: string | null;
  parityStatus?: 'PASS' | 'FAIL' | 'INCOMPLETE' | 'REVIEW REQUIRED' | 'DENIED';
  parityPassed?: boolean;
  snapshotCounts?: Record<string, number>;
  normalizedCounts?: Record<string, number>;
  snapshotMassSums?: { passengerKg: number; baggageKg: number };
  normalizedMassSums?: { passengerKg: number; baggageKg: number };
  checksumMatches?: {
    surveys: boolean;
    passengerMeasurements: boolean;
    baggageMeasurements: boolean;
  };
  missingOrDuplicateCount?: number;
  crossOrgFkViolations?: number;
  fkIntegrityViolations?: number;
  error?: string;
}

export interface WorkspaceRepositoryOptions {
  mode: 'demo' | 'production';
  organisationId?: string | null;
  accessToken?: string | null; // Optional in-memory token for API/tests; browser uses HttpOnly cookies
  useCookieSession?: boolean;
  localStorageKey?: string;
  onSessionExpired?: () => void;
}

const DEFAULT_LOCAL_KEY = 'definite_weight_workspace_v2';

// Single-flight cookie session refresh shared across concurrent 401 responses to avoid retry loops
let inFlightCookieRefresh: Promise<boolean> | null = null;

async function refreshCookieSessionOnce(): Promise<boolean> {
  if (inFlightCookieRefresh) {
    return inFlightCookieRefresh;
  }
  inFlightCookieRefresh = (async () => {
    try {
      const res = await fetch('/api/auth/refresh', {
        method: 'POST',
        credentials: 'include',
        cache: 'no-store',
      });
      if (!res.ok) return false;
      const body = (await res.json().catch(() => ({}))) as { authenticated?: boolean };
      return Boolean(body.authenticated);
    } catch {
      return false;
    } finally {
      inFlightCookieRefresh = null;
    }
  })();
  return inFlightCookieRefresh;
}

export function __resetRefreshStateForTests(): void {
  inFlightCookieRefresh = null;
}

/**
 * Browser-side repository adapter decoupling UI state from persistence backend.
 * Demo mode uses local browser storage; Production mode calls the Express /api/workspace
 * endpoints using HttpOnly session cookies (never localStorage tokens) and NEVER silently
 * falls back to demo seed data on error or unauthenticated state.
 */
export function createWorkspaceRepository(options: WorkspaceRepositoryOptions) {
  const localKey = options.localStorageKey || DEFAULT_LOCAL_KEY;
  const hasAuthCredential = () => Boolean(options.accessToken || options.useCookieSession);

  function authHeaders(): Record<string, string> {
    const h: Record<string, string> = { 'Content-Type': 'application/json' };
    if (options.accessToken) {
      h.Authorization = `Bearer ${options.accessToken}`;
    }
    return h;
  }

  async function fetchWithSessionRefresh(url: string, init: RequestInit): Promise<Response> {
    const first = await fetch(url, init);
    if (first.status !== 401 || !options.useCookieSession || options.accessToken) {
      return first;
    }
    const refreshed = await refreshCookieSessionOnce();
    if (!refreshed) {
      options.onSessionExpired?.();
      return first;
    }
    // Retry the original request exactly ONCE after a successful refresh (no loops)
    const retry = await fetch(url, init);
    if (retry.status === 401) {
      options.onSessionExpired?.();
    }
    return retry;
  }

  return {
    async getAuthSession(): Promise<AuthSessionResponse> {
      try {
        const res = await fetch('/api/auth/session', {
          cache: 'no-store',
          credentials: 'include',
        });
        if (!res.ok) {
          return { configured: false, authenticated: false, user: null, organisations: [] };
        }
        return (await res.json()) as AuthSessionResponse;
      } catch {
        return {
          configured: false,
          authenticated: false,
          user: null,
          organisations: [],
          error: 'Unable to reach server authentication endpoint.',
        };
      }
    },

    async signIn(email: string, password: string): Promise<AuthSessionResponse> {
      try {
        const res = await fetch('/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify({ email, password }),
        });
        const json = (await res.json().catch(() => ({}))) as {
          authenticated?: boolean;
          user?: AuthUserSummary | null;
          organisations?: AuthOrganisationMembership[];
          error?: string;
        };
        if (!res.ok) {
          return {
            configured: res.status !== 503,
            authenticated: false,
            user: null,
            organisations: [],
            error: json.error || `Sign-in failed (HTTP ${res.status}).`,
          };
        }
        return {
          configured: true,
          authenticated: Boolean(json.authenticated),
          user: json.user ?? null,
          organisations: json.organisations ?? [],
        };
      } catch {
        return {
          configured: true,
          authenticated: false,
          user: null,
          organisations: [],
          error: 'Network error while signing in.',
        };
      }
    },

    async signOut(): Promise<boolean> {
      try {
        const res = await fetch('/api/auth/logout', {
          method: 'POST',
          credentials: 'include',
        });
        return res.ok;
      } catch {
        return false;
      }
    },

    async listOrganisations(): Promise<AuthOrganisationMembership[]> {
      try {
        const res = await fetchWithSessionRefresh('/api/organisations', {
          headers: authHeaders(),
          credentials: 'include',
          cache: 'no-store',
        });
        if (!res.ok) return [];
        const json = (await res.json()) as { organisations?: AuthOrganisationMembership[] };
        return json.organisations || [];
      } catch {
        return [];
      }
    },
    async getStorageStatus(): Promise<StorageStatusInfo> {
      try {
        const res = await fetch('/api/storage/status', { cache: 'no-store' });
        const json = (await res.json()) as {
          supabaseConfigured?: boolean;
          appEnv?: 'demo' | 'local' | 'staging' | 'production';
          supabaseProjectRef?: string | null;
          stagingGuardrailError?: string | null;
          message?: string;
        };
        if (options.mode === 'demo') {
          return {
            mode: 'demo',
            appEnv: json.appEnv || 'demo',
            supabaseProjectRef: json.supabaseProjectRef ?? null,
            stagingGuardrailError: json.stagingGuardrailError ?? null,
            syncState: 'demo_local',
            backendConfigured: Boolean(json.supabaseConfigured),
            authenticated: false,
            organisationId: null,
            revision: null,
            lastSavedAt: null,
            message: json.supabaseConfigured
              ? 'Demo workspace active (local browser storage). Cloud backend is configured for sign-in.'
              : 'Demo workspace active (local browser storage). Central database is not configured.',
          };
        }
        return {
          mode: 'production',
          appEnv: json.appEnv || 'production',
          supabaseProjectRef: json.supabaseProjectRef ?? null,
          stagingGuardrailError: json.stagingGuardrailError ?? null,
          syncState: json.supabaseConfigured
            ? hasAuthCredential()
              ? 'connected'
              : 'error'
            : 'error',
          backendConfigured: Boolean(json.supabaseConfigured),
          authenticated: hasAuthCredential(),
          organisationId: options.organisationId || null,
          revision: null,
          lastSavedAt: null,
          message: json.message || 'Production storage status verified.',
        };
      } catch {
        return {
          mode: options.mode,
          appEnv: options.mode === 'demo' ? 'demo' : 'production',
          supabaseProjectRef: null,
          stagingGuardrailError: null,
          syncState: options.mode === 'demo' ? 'demo_local' : 'offline',
          backendConfigured: false,
          authenticated: hasAuthCredential(),
          organisationId: options.organisationId || null,
          revision: null,
          lastSavedAt: null,
          message:
            options.mode === 'demo'
              ? 'Demo workspace active (offline browser storage).'
              : 'Offline: unable to reach central storage server.',
        };
      }
    },

    async loadWorkspace(loadOptions?: { signal?: AbortSignal }): Promise<WorkspaceLoadResult> {
      if (options.mode === 'demo') {
        try {
          const raw =
            typeof window !== 'undefined' ? window.localStorage.getItem(localKey) : null;
          if (!raw) {
            return {
              ok: true,
              state: null,
              revision: 0,
              schemaVersion: 2,
              checksumSha256: null,
              source: 'none',
              error: null,
            };
          }
          const parsed = JSON.parse(raw) as AppState;
          return {
            ok: true,
            state: parsed,
            revision: 0,
            schemaVersion: parsed.schemaVersion || 2,
            checksumSha256: null,
            source: 'demo_local',
            error: null,
          };
        } catch {
          return {
            ok: false,
            state: null,
            revision: 0,
            schemaVersion: 2,
            checksumSha256: null,
            source: 'demo_local',
            error: 'Failed to read local demo workspace.',
          };
        }
      }

      // Production mode: NEVER silently fall back to demo/local seed data
      if (!options.organisationId || !hasAuthCredential()) {
        return {
          ok: false,
          state: null,
          revision: 0,
          schemaVersion: 2,
          checksumSha256: null,
          source: 'none',
          error: 'Authentication and organisation selection are required in production mode.',
        };
      }

      try {
        const res = await fetchWithSessionRefresh(
          `/api/workspace?organisationId=${encodeURIComponent(options.organisationId)}`,
          {
            headers: authHeaders(),
            credentials: 'include',
            cache: 'no-store',
            signal: loadOptions?.signal,
          }
        );
        if (!res.ok) {
          const errJson = (await res.json().catch(() => ({}))) as { error?: string };
          return {
            ok: false,
            state: null,
            revision: 0,
            schemaVersion: 2,
            checksumSha256: null,
            source: 'cloud_database',
            error: errJson.error || `Failed to load cloud workspace (HTTP ${res.status}).`,
          };
        }
        const data = (await res.json()) as {
          organisationId?: string;
          role?: UserRole;
          snapshot: {
            payload: AppState;
            revision: number;
            schemaVersion: number;
            checksumSha256: string;
          } | null;
        };
        if (!data.snapshot) {
          return {
            ok: true,
            organisationId: data.organisationId ?? null,
            role: data.role ?? null,
            state: null,
            revision: 0,
            schemaVersion: 2,
            checksumSha256: null,
            source: 'cloud_database',
            error: null,
          };
        }
        return {
          ok: true,
          organisationId: data.organisationId ?? null,
          role: data.role ?? null,
          state: data.snapshot.payload,
          revision: data.snapshot.revision,
          schemaVersion: data.snapshot.schemaVersion,
          checksumSha256: data.snapshot.checksumSha256,
          source: 'cloud_database',
          error: null,
        };
      } catch {
        return {
          ok: false,
          state: null,
          revision: 0,
          schemaVersion: 2,
          checksumSha256: null,
          source: 'cloud_database',
          error: 'Network error while loading production workspace.',
        };
      }
    },

    async saveWorkspace(state: AppState, expectedRevision: number): Promise<WorkspaceSaveResult> {
      if (options.mode === 'demo') {
        try {
          if (typeof window !== 'undefined') {
            window.localStorage.setItem(localKey, JSON.stringify(state));
          }
          return { ok: true, revision: expectedRevision + 1, conflict: false, error: null };
        } catch {
          return {
            ok: false,
            revision: expectedRevision,
            conflict: false,
            error: 'Local browser storage quota exceeded or unavailable.',
          };
        }
      }

      if (!options.organisationId || !hasAuthCredential()) {
        return {
          ok: false,
          revision: expectedRevision,
          conflict: false,
          error: 'Authentication required before saving to production storage.',
        };
      }

      try {
        const res = await fetchWithSessionRefresh('/api/workspace', {
          method: 'PUT',
          headers: authHeaders(),
          credentials: 'include',
          body: JSON.stringify({
            organisationId: options.organisationId,
            expectedRevision,
            schemaVersion: state.schemaVersion || 2,
            payload: state,
          }),
        });
        const data = (await res.json().catch(() => ({}))) as {
          revision?: number;
          currentRevision?: number;
          error?: string;
        };
        if (res.status === 409) {
          return {
            ok: false,
            revision: data.currentRevision ?? expectedRevision,
            conflict: true,
            error:
              data.error ||
              'Workspace changed elsewhere. Reload the latest cloud revision before saving.',
          };
        }
        if (!res.ok) {
          return {
            ok: false,
            revision: expectedRevision,
            conflict: false,
            error: data.error || `Failed to save workspace (HTTP ${res.status}).`,
          };
        }
        return {
          ok: true,
          revision: data.revision ?? expectedRevision + 1,
          conflict: false,
          error: null,
        };
      } catch {
        return {
          ok: false,
          revision: expectedRevision,
          conflict: false,
          error: 'Network error while saving workspace. Local changes remain unsynchronised.',
        };
      }
    },

    async checkWorkspaceRevision(): Promise<{ ok: boolean; revision: number | null; error: string | null }> {
      if (options.mode === 'demo') {
        return { ok: true, revision: null, error: null };
      }
      if (!options.organisationId || !hasAuthCredential()) {
        return { ok: false, revision: null, error: 'Authentication required.' };
      }
      try {
        const res = await fetchWithSessionRefresh(
          `/api/workspace/revision?organisationId=${encodeURIComponent(options.organisationId)}`,
          { headers: authHeaders(), credentials: 'include', cache: 'no-store' }
        );
        if (!res.ok) {
          return { ok: false, revision: null, error: `HTTP ${res.status}` };
        }
        const data = (await res.json()) as { revision: number };
        return { ok: true, revision: data.revision, error: null };
      } catch {
        return { ok: false, revision: null, error: 'Offline' };
      }
    },

    exportWorkspaceBackup(state: AppState): string {
      return JSON.stringify(
        {
          exportedAt: new Date().toISOString(),
          format: 'definite-weight-workspace-backup',
          schemaVersion: state.schemaVersion || 2,
          workspace: state,
        },
        null,
        2
      );
    },

    async migrateLocalWorkspace(params: {
      payload: AppState;
      sourceSchemaVersion: number;
      allowOverwriteExisting?: boolean;
    }): Promise<WorkspaceMigrationResponse> {
      if (options.mode !== 'production' || !options.organisationId || !hasAuthCredential()) {
        return {
          ok: false,
          status: 'error',
          revision: 0,
          checksumSha256: null,
          recordCounts: {},
          message: 'Sign in and select an authorised organisation before migrating local data.',
        };
      }
      try {
        const res = await fetchWithSessionRefresh('/api/workspace/migrate', {
          method: 'POST',
          headers: authHeaders(),
          credentials: 'include',
          body: JSON.stringify({
            organisationId: options.organisationId,
            sourceSchemaVersion: params.sourceSchemaVersion,
            destinationSchemaVersion: params.payload.schemaVersion || 2,
            allowOverwriteExisting: Boolean(params.allowOverwriteExisting),
            payload: params.payload,
          }),
        });
        const data = (await res.json().catch(() => ({}))) as {
          status?: 'completed' | 'skipped_duplicate' | 'conflict';
          revision?: number;
          checksumSha256?: string;
          recordCounts?: Record<string, number>;
          message?: string;
          error?: string;
        };
        if (res.status === 409) {
          return {
            ok: false,
            status: 'conflict',
            revision: data.revision ?? 0,
            checksumSha256: data.checksumSha256 ?? null,
            recordCounts: data.recordCounts ?? {},
            message: data.message || data.error || 'Existing cloud workspace conflict.',
          };
        }
        if (!res.ok) {
          return {
            ok: false,
            status: 'error',
            revision: 0,
            checksumSha256: null,
            recordCounts: {},
            message: data.error || `Migration failed (HTTP ${res.status}).`,
          };
        }
        return {
          ok: true,
          status: data.status || 'completed',
          revision: data.revision ?? 1,
          checksumSha256: data.checksumSha256 ?? null,
          recordCounts: data.recordCounts ?? {},
          message: data.message || 'Migration completed.',
        };
      } catch {
        return {
          ok: false,
          status: 'error',
          revision: 0,
          checksumSha256: null,
          recordCounts: {},
          message: 'Network error during migration. Local workspace was preserved.',
        };
      }
    },

    async listAuditEvents(params: {
      page?: number;
      pageSize?: number;
      surveyId?: string | null;
    } = {}): Promise<AuditEventsListResponse> {
      const page = Math.max(1, Math.floor(params.page ?? 1));
      const pageSize = Math.min(100, Math.max(1, Math.floor(params.pageSize ?? 25)));
      if (options.mode !== 'production' || !options.organisationId || !hasAuthCredential()) {
        return {
          ok: false,
          organisationId: options.organisationId || null,
          events: [],
          total: 0,
          page,
          pageSize,
          hasUnmigratedLegacy: false,
          unmigratedLegacyCount: 0,
          error: 'Authoritative audit ledger is only available in signed-in production mode.',
        };
      }
      try {
        const qs = new URLSearchParams({
          organisationId: options.organisationId,
          page: String(page),
          pageSize: String(pageSize),
        });
        if (params.surveyId) {
          qs.set('surveyId', params.surveyId);
        }
        const res = await fetchWithSessionRefresh(`/api/audit-events?${qs.toString()}`, {
          headers: authHeaders(),
          credentials: 'include',
          cache: 'no-store',
        });
        if (!res.ok) {
          const errJson = (await res.json().catch(() => ({}))) as { error?: string };
          return {
            ok: false,
            organisationId: options.organisationId,
            events: [],
            total: 0,
            page,
            pageSize,
            hasUnmigratedLegacy: false,
            unmigratedLegacyCount: 0,
            error: errJson.error || `Failed to load audit events (HTTP ${res.status}).`,
          };
        }
        const data = (await res.json()) as {
          organisationId: string;
          events: AuthoritativeAuditEventItem[];
          total: number;
          page: number;
          pageSize: number;
          hasUnmigratedLegacy: boolean;
          unmigratedLegacyCount: number;
          auditMigrationState?: AuditMigrationStateInfo;
        };
        return {
          ok: true,
          organisationId: data.organisationId,
          events: data.events || [],
          total: Number(data.total ?? 0),
          page: Number(data.page ?? page),
          pageSize: Number(data.pageSize ?? pageSize),
          hasUnmigratedLegacy: Boolean(data.hasUnmigratedLegacy),
          unmigratedLegacyCount: Number(data.unmigratedLegacyCount ?? 0),
          auditMigrationState: data.auditMigrationState,
        };
      } catch {
        return {
          ok: false,
          organisationId: options.organisationId,
          events: [],
          total: 0,
          page,
          pageSize,
          hasUnmigratedLegacy: false,
          unmigratedLegacyCount: 0,
          error: 'Network error while fetching authoritative audit ledger.',
        };
      }
    },

    async migrateLegacyAuditEvents(): Promise<LegacyAuditMigrationResponse> {
      if (options.mode !== 'production' || !options.organisationId || !hasAuthCredential()) {
        return {
          ok: false,
          migratedCount: 0,
          skippedExistingCount: 0,
          totalEmbeddedCount: 0,
          message: 'Sign in and select an authorised organisation first.',
        };
      }
      try {
        const res = await fetchWithSessionRefresh('/api/audit-events/migrate-legacy', {
          method: 'POST',
          headers: authHeaders(),
          credentials: 'include',
          body: JSON.stringify({ organisationId: options.organisationId }),
        });
        const data = (await res.json().catch(() => ({}))) as Partial<LegacyAuditMigrationResponse> & {
          error?: string;
        };
        if (!res.ok) {
          return {
            ok: false,
            migratedCount: 0,
            skippedExistingCount: 0,
            totalEmbeddedCount: 0,
            message: data.error || `Legacy audit migration failed (HTTP ${res.status}).`,
          };
        }
        return {
          ok: true,
          status: data.status,
          migratedCount: Number(data.migratedCount ?? 0),
          skippedExistingCount: Number(data.skippedExistingCount ?? 0),
          existingCanonicalMatches: data.existingCanonicalMatches,
          unresolvedCount: data.unresolvedCount,
          totalEmbeddedCount: Number(data.totalEmbeddedCount ?? 0),
          sourceChecksum: data.sourceChecksum,
          message: data.message || 'Legacy audit migration completed.',
        };
      } catch {
        return {
          ok: false,
          migratedCount: 0,
          skippedExistingCount: 0,
          totalEmbeddedCount: 0,
          message: 'Network error while migrating legacy audit history.',
        };
      }
    },

    async verifyNormalizedParity(): Promise<NormalizedParityCheckResponse> {
      if (options.mode !== 'production' || !options.organisationId || !hasAuthCredential()) {
        return {
          ok: false,
          organisationId: options.organisationId || null,
          error: 'Signed-in production session required for normalised parity verification.',
        };
      }
      try {
        const res = await fetchWithSessionRefresh('/api/admin/workspaces/verify-normalized-parity', {
          method: 'POST',
          headers: authHeaders(),
          credentials: 'include',
          body: JSON.stringify({ organisationId: options.organisationId }),
        });
        const data = (await res.json().catch(() => ({}))) as Partial<NormalizedParityCheckResponse> & {
          error?: string;
        };
        if (!res.ok) {
          return {
            ok: false,
            organisationId: options.organisationId,
            error: data.error || `Parity verification failed (HTTP ${res.status}).`,
          };
        }
        return {
          ok: true,
          organisationId: data.organisationId ?? options.organisationId,
          parityStatus: data.parityStatus,
          parityPassed: data.parityPassed,
          snapshotCounts: data.snapshotCounts,
          normalizedCounts: data.normalizedCounts,
          snapshotMassSums: data.snapshotMassSums,
          normalizedMassSums: data.normalizedMassSums,
          checksumMatches: data.checksumMatches,
          missingOrDuplicateCount: data.missingOrDuplicateCount,
          crossOrgFkViolations: data.crossOrgFkViolations,
          fkIntegrityViolations: data.fkIntegrityViolations,
        };
      } catch {
        return {
          ok: false,
          organisationId: options.organisationId,
          error: 'Network error while verifying normalised parity.',
        };
      }
    },
  };
}
