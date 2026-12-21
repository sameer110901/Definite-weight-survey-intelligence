import { DEFAULT_METHODOLOGY_PROFILES } from '../data/seedData';
import type { AppState, UserRole } from '../types/domain';
import type { WorkspaceSyncState } from './workspaceRepository';

/**
 * Explicit view lifecycle for workspace isolation across Demo and Cloud modes.
 * In cloud mode, private data is ONLY visible when viewState === 'loaded'.
 */
export type WorkspaceViewState = 'demo_ready' | 'loading' | 'loaded' | 'empty_org' | 'error';

export type UnsavedSwitchStrategy = 'prompt' | 'save_first' | 'discard';

export interface SwitchMembershipInfo {
  organisationId: string;
  organisationName?: string | null;
  role: UserRole;
  status: 'active' | 'invited' | 'revoked';
}

export interface SwitchUserInfo {
  id: string;
  email?: string | null;
}

export interface OrgSwitchLoadResult {
  ok: boolean;
  organisationId?: string | null;
  role?: UserRole | null;
  state: AppState | null;
  revision: number;
  error?: string | null;
}

export interface OrgSwitchSaveResult {
  ok: boolean;
  revision: number;
  conflict?: boolean;
  error?: string | null;
}

export interface OrgSwitchResult {
  ok: boolean;
  superseded?: boolean;
  requiresUnsavedDecision?: boolean;
  viewState?: WorkspaceViewState;
  organisationId?: string | null;
  error?: string;
}

/**
 * Only Administrator and Survey Manager may create the initial workspace snapshot
 * for an empty organisation (matches server canMigrateWorkspace permission).
 */
export function canCreateInitialWorkspace(role?: UserRole | null): boolean {
  return role === 'Administrator' || role === 'Survey Manager';
}

/**
 * Construct a strictly clean, empty organisation workspace containing zero surveys,
 * zero passenger/baggage measurements, zero devices, and zero demo seed data.
 * Never copies records from another organisation or reads localStorage.
 */
export function createEmptyOrganisationWorkspace(
  organisation: { organisationId: string; organisationName?: string | null; role: UserRole },
  user?: SwitchUserInfo | null
): AppState {
  const defaultProfile = DEFAULT_METHODOLOGY_PROFILES[0];
  const actorId = user?.id || 'cloud-user';
  const actorEmail = user?.email || '';
  const actorName = actorEmail ? actorEmail.split('@')[0] : 'Authenticated User';

  return {
    schemaVersion: 2,
    organisation: {
      id: organisation.organisationId,
      name: organisation.organisationName || organisation.organisationId,
      iataCode: '',
      icaoCode: '',
      regulatoryFramework: 'EASA CAT.POL.MAB.100(e)',
      aocReference: '',
      primaryBase: '',
      contactDepartment: '',
    },
    users: [
      {
        id: actorId,
        name: actorName,
        email: actorEmail,
        role: organisation.role,
        department: 'Cloud Organisation Member',
        active: true,
      },
    ],
    currentUserId: actorId,
    surveys: [],
    activeSurveyId: '',
    flights: [],
    aircraftFleet: [],
    devices: [],
    calibrationRecords: [],
    samplingPlans: {},
    passengerMeasurements: [],
    baggageMeasurements: [],
    issueOverrides: {},
    representativenessReviews: {},
    checklistBySurvey: {},
    reports: [],
    auditEvents: [],
    settings: {
      preferredMassUnit: 'kg',
      retentionDays: 365,
      showMethodologyFormulasByDefault: false,
      includeDemoBannerInExports: false,
      defaultExportFormat: 'PDF',
      qualityThresholds: {
        minAdultMassKg: 35,
        maxAdultMassKg: 195,
        minChildMassKg: 12,
        maxChildMassKg: 75,
        minInfantMassKg: 2,
        maxInfantMassKg: 20,
        minBaggageMassKg: 1,
        maxBaggageMassKg: 45,
        maxDecimalPlaces: 2,
        duplicateWindowMinutes: 10,
        requiredResolutionKg: 0.5,
        requiredAccuracyKg: 0.5,
        minRouteSharePct: 10,
        weights: {
          completeness: 25,
          validity: 25,
          uniqueness: 20,
          calibration: 15,
          coverage: 15,
        },
      },
      methodology: { ...defaultProfile },
      methodologyProfiles: DEFAULT_METHODOLOGY_PROFILES.map((p) => ({ ...p })),
    },
    smartStations: [],
    stationSamplingEvents: [],
    stationQueue: [],
    stationIngestionLogs: [],
    stationIntegrationSettings: {
      defaultOperatingMode: 'SIMULATOR',
      backendBaseUrl: '',
      apiKeyConfigured: false,
      requireTls: true,
      pollingIntervalMs: 5000,
      scannerDriverConfigured: false,
      loadCellDriverConfigured: false,
      retentionDays: 90,
      privacyNoticeText:
        'Voluntary aviation weight survey: only combined passenger and carry-on mass plus flight metadata are retained. Passenger names, PNR, ticket numbers, and raw boarding pass barcodes are discarded immediately at the scanner.',
      airlineProtocolName: 'Definite Weight Gate Sampling Protocol v1',
      requireSeatAuthorisation: false,
      allowAircraftRegistration: true,
      realTimeTransport: 'BroadcastChannel + Polling Fallback',
    },
  };
}

/**
 * Authoritative snapshot emitted by OrgSwitchController and subscribed to by AppProvider.
 */
export interface OrgSwitchSnapshot {
  storageMode: 'demo' | 'production';
  authUser: SwitchUserInfo | null;
  memberships: SwitchMembershipInfo[];
  selectedOrganisationId: string | null;
  activeRole: UserRole | null;
  viewState: WorkspaceViewState;
  syncState: WorkspaceSyncState;
  state: AppState;
  revision: number;
  hydratedOrgId: string | null;
  lastSyncedState: AppState | null;
  lastSavedAt: string | null;
  autosaveEnabled: boolean;
  error: string | null;
  conflictMessage: string | null;
  pendingSeq: number;
}

export interface OrgSwitchControllerDeps {
  getMemberships: () => SwitchMembershipInfo[];
  getCurrentUser: () => SwitchUserInfo | null;
  loadWorkspace: (organisationId: string, signal?: AbortSignal) => Promise<OrgSwitchLoadResult>;
  saveWorkspace: (
    organisationId: string,
    state: AppState,
    expectedRevision: number
  ) => Promise<OrgSwitchSaveResult>;
  saveDemoWorkspace?: (state: AppState) => void;
  cancelPendingAutosave?: () => void;
  migratePayload?: (payload: AppState) => AppState;
  initialState: AppState;
  /** Optional debounce duration (ms) for controller-owned production autosaving. */
  autosaveDebounceMs?: number;
}

/**
 * Single authoritative state machine coordinating:
 *  - Switch intent sequencing (monotonically incremented BEFORE any await)
 *  - Pending save isolation (OLD org + OLD revision only)
 *  - Stale load cancellation & superseding
 *  - Workspace visibility & empty-org isolation
 *  - Cloud hydration & optimistic revision state
 *  - Debounced autosave & demo persistence
 */
export class OrgSwitchController {
  private storageMode: 'demo' | 'production' = 'demo';
  private authUser: SwitchUserInfo | null = null;
  private memberships: SwitchMembershipInfo[] = [];
  private selectedOrganisationId: string | null = null;
  private activeRole: UserRole | null = null;
  private viewState: WorkspaceViewState = 'demo_ready';
  private syncState: WorkspaceSyncState = 'demo_local';
  private state: AppState;
  private revision = 0;
  private hydratedOrgId: string | null = null;
  private lastSyncedState: AppState | null = null;
  private lastSavedAt: string | null = null;
  private error: string | null = null;
  private conflictMessage: string | null = null;
  private seq = 0;
  private inFlightSave: Promise<OrgSwitchSaveResult> | null = null;
  private inFlightSaveOrgId: string | null = null;
  private autosaveTimer: ReturnType<typeof setTimeout> | null = null;
  private activeLoadAbort: AbortController | null = null;
  private readonly listeners = new Set<(snap: OrgSwitchSnapshot) => void>();
  private readonly deps: OrgSwitchControllerDeps;

  constructor(deps: OrgSwitchControllerDeps) {
    this.deps = deps;
    this.state = deps.initialState;
    this.authUser = deps.getCurrentUser();
    this.memberships = deps.getMemberships();
  }

  subscribe(listener: (snap: OrgSwitchSnapshot) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notify(): void {
    if (this.listeners.size === 0) return;
    const snap = this.getSnapshot();
    for (const listener of this.listeners) {
      listener(snap);
    }
  }

  private currentMemberships(): SwitchMembershipInfo[] {
    return this.deps.getMemberships();
  }

  private currentUser(): SwitchUserInfo | null {
    return this.deps.getCurrentUser();
  }

  private isAutosaveReady(): boolean {
    return (
      this.storageMode === 'production' &&
      this.viewState === 'loaded' &&
      this.selectedOrganisationId !== null &&
      this.hydratedOrgId === this.selectedOrganisationId &&
      this.syncState !== 'conflict' &&
      this.syncState !== 'error'
    );
  }

  cancelPendingAutosave(): void {
    if (this.autosaveTimer) {
      clearTimeout(this.autosaveTimer);
      this.autosaveTimer = null;
    }
    this.deps.cancelPendingAutosave?.();
  }

  private abortActiveLoad(): void {
    if (this.activeLoadAbort) {
      this.activeLoadAbort.abort();
      this.activeLoadAbort = null;
    }
  }

  dispose(): void {
    this.cancelPendingAutosave();
    this.abortActiveLoad();
    this.listeners.clear();
  }

  getSnapshot(): OrgSwitchSnapshot {
    return {
      storageMode: this.storageMode,
      authUser: this.currentUser(),
      memberships: this.currentMemberships(),
      selectedOrganisationId: this.selectedOrganisationId,
      activeRole: this.activeRole,
      viewState: this.viewState,
      syncState: this.syncState,
      state: this.state,
      revision: this.revision,
      hydratedOrgId: this.hydratedOrgId,
      lastSyncedState: this.lastSyncedState,
      lastSavedAt: this.lastSavedAt,
      autosaveEnabled:
        this.viewState === 'loaded' &&
        this.selectedOrganisationId !== null &&
        this.hydratedOrgId === this.selectedOrganisationId,
      error: this.error,
      conflictMessage: this.conflictMessage,
      pendingSeq: this.seq,
    };
  }

  hasUnsavedChanges(): boolean {
    return (
      this.storageMode === 'production' &&
      this.viewState === 'loaded' &&
      this.hydratedOrgId !== null &&
      this.hydratedOrgId === this.selectedOrganisationId &&
      this.lastSyncedState !== null &&
      this.lastSyncedState !== this.state
    );
  }

  setNoMembershipSignedIn(user: SwitchUserInfo, memberships: SwitchMembershipInfo[] = []): void {
    this.cancelPendingAutosave();
    this.abortActiveLoad();
    this.seq += 1;
    this.storageMode = 'demo';
    this.authUser = user;
    this.memberships = memberships;
    this.selectedOrganisationId = null;
    this.activeRole = null;
    this.hydratedOrgId = null;
    this.lastSyncedState = null;
    this.revision = 0;
    this.viewState = 'demo_ready';
    this.syncState = 'demo_local';
    this.conflictMessage = null;
    this.error =
      'Signed in, but no active organisation membership is assigned to this account. Ask an Administrator to grant access.';
    this.notify();
  }

  setCloudError(message: string): void {
    this.error = message;
    this.notify();
  }

  signOutToDemo(demoState: AppState): void {
    this.cancelPendingAutosave();
    this.abortActiveLoad();
    this.seq += 1;
    this.storageMode = 'demo';
    this.authUser = null;
    this.memberships = [];
    this.selectedOrganisationId = null;
    this.activeRole = null;
    this.hydratedOrgId = null;
    this.lastSyncedState = null;
    this.revision = 0;
    this.lastSavedAt = null;
    this.viewState = 'demo_ready';
    this.syncState = 'demo_local';
    this.error = null;
    this.conflictMessage = null;
    this.state = demoState;
    this.notify();
  }

  markSessionExpired(): void {
    this.cancelPendingAutosave();
    this.abortActiveLoad();
    this.seq += 1;
    this.authUser = null;
    this.memberships = [];
    this.selectedOrganisationId = null;
    this.activeRole = null;
    this.hydratedOrgId = null;
    this.lastSyncedState = null;
    this.revision = 0;
    this.lastSavedAt = null;
    this.viewState = 'error';
    this.syncState = 'error';
    this.conflictMessage = null;
    this.error =
      'Your session expired or was revoked. Please sign in again to access organisation data.';
    this.state = createEmptyOrganisationWorkspace(
      {
        organisationId: 'unauthenticated',
        organisationName: 'Session Expired',
        role: 'Reviewer',
      },
      null
    );
    this.notify();
  }

  applyMigratedWorkspace(organisationId: string, payload: AppState, revision: number): void {
    this.cancelPendingAutosave();
    this.abortActiveLoad();
    this.seq += 1;
    const membership = this.currentMemberships().find(
      (m) => m.organisationId === organisationId && m.status === 'active'
    );
    this.storageMode = 'production';
    this.selectedOrganisationId = organisationId;
    this.activeRole = membership?.role ?? this.activeRole;
    this.hydratedOrgId = organisationId;
    this.revision = revision;
    this.lastSyncedState = payload;
    this.state = payload;
    this.viewState = 'loaded';
    this.syncState = 'saved';
    this.lastSavedAt = new Date().toISOString();
    this.error = null;
    this.conflictMessage = null;
    this.notify();
  }

  private scheduleDebouncedAutosave(): void {
    const delayMs = this.deps.autosaveDebounceMs;
    if (typeof delayMs !== 'number' || delayMs < 0) return;
    if (!this.isAutosaveReady() || !this.selectedOrganisationId) return;
    if (this.lastSyncedState === this.state) return;

    if (this.autosaveTimer) {
      clearTimeout(this.autosaveTimer);
      this.autosaveTimer = null;
    }

    const targetOrgId = this.selectedOrganisationId;
    const pendingState = this.state;
    const seqAtSchedule = this.seq;
    this.syncState = 'saving';

    this.autosaveTimer = setTimeout(() => {
      this.autosaveTimer = null;
      if (
        this.storageMode !== 'production' ||
        this.viewState !== 'loaded' ||
        this.hydratedOrgId !== targetOrgId ||
        this.selectedOrganisationId !== targetOrgId ||
        this.seq !== seqAtSchedule ||
        this.syncState === 'conflict'
      ) {
        return;
      }
      void this.executeSave(targetOrgId, pendingState, this.revision, seqAtSchedule);
    }, delayMs);
  }

  /**
   * Apply a local user or simulator edit.
   * In Demo mode, saves locally via deps.saveDemoWorkspace.
   * In Production mode, strictly blocks mutations unless viewState === 'loaded'
   * and hydratedOrgId === selectedOrganisationId.
   */
  applyLocalEdit(
    updater: AppState | ((prev: AppState) => AppState),
    options: { persistDemo?: boolean } = {}
  ): { ok: boolean; error?: string } {
    if (
      this.storageMode === 'production' &&
      (this.viewState !== 'loaded' ||
        !this.selectedOrganisationId ||
        this.hydratedOrgId !== this.selectedOrganisationId)
    ) {
      return {
        ok: false,
        error:
          'Workspace is not loaded and writable. Initialise or reload the organisation workspace first.',
      };
    }

    const rawNextState = typeof updater === 'function' ? updater(this.state) : updater;
    if (rawNextState === this.state) {
      return { ok: true };
    }
    // In Production mode, PostgreSQL audit_events is authoritative and derived server-side;
    // never append new client-side auditEvents into AppState snapshots.
    const nextState =
      this.storageMode === 'production' &&
      typeof updater === 'function' &&
      rawNextState.auditEvents !== this.state.auditEvents
        ? { ...rawNextState, auditEvents: this.state.auditEvents }
        : rawNextState;
    this.state = nextState;

    if (this.storageMode === 'demo') {
      if (options.persistDemo !== false) {
        this.deps.saveDemoWorkspace?.(nextState);
      }
      this.notify();
      return { ok: true };
    }

    this.scheduleDebouncedAutosave();
    this.notify();
    return { ok: true };
  }

  private async executeSave(
    targetOrgId: string,
    payload: AppState,
    expectedRevision: number,
    seqAtSave: number
  ): Promise<OrgSwitchSaveResult> {
    this.syncState = 'saving';
    this.notify();

    const savePromise = this.deps
      .saveWorkspace(targetOrgId, payload, expectedRevision)
      .then((res) => {
        // Strictly ignore late save completion if organisation switch or session expiry occurred
        if (
          this.seq !== seqAtSave ||
          this.selectedOrganisationId !== targetOrgId ||
          this.hydratedOrgId !== targetOrgId ||
          this.storageMode !== 'production'
        ) {
          return res;
        }
        if (res.ok) {
          this.revision = res.revision;
          this.lastSyncedState = payload;
          this.syncState = 'saved';
          this.lastSavedAt = new Date().toISOString();
          this.error = null;
          this.conflictMessage = null;
        } else if (res.conflict) {
          this.syncState = 'conflict';
          this.conflictMessage =
            res.error || 'Workspace changed on server. Reload latest revision before saving.';
          this.error = res.error || 'Revision conflict detected.';
        } else {
          this.syncState = 'error';
          this.error = res.error || 'Failed to save workspace.';
        }
        this.notify();
        return res;
      })
      .catch(() => {
        const fallback: OrgSwitchSaveResult = {
          ok: false,
          revision: expectedRevision,
          conflict: false,
          error: 'Network error while saving workspace.',
        };
        if (
          this.seq === seqAtSave &&
          this.selectedOrganisationId === targetOrgId &&
          this.hydratedOrgId === targetOrgId &&
          this.storageMode === 'production'
        ) {
          this.syncState = 'error';
          this.error = fallback.error || 'Failed to save workspace.';
          this.notify();
        }
        return fallback;
      });

    this.inFlightSave = savePromise;
    this.inFlightSaveOrgId = targetOrgId;
    try {
      return await savePromise;
    } finally {
      if (this.inFlightSave === savePromise) {
        this.inFlightSave = null;
        this.inFlightSaveOrgId = null;
      }
    }
  }

  /** Explicitly flush the current loaded workspace before switching or saving manually. */
  async saveCurrentWorkspace(): Promise<OrgSwitchSaveResult> {
    if (
      this.viewState !== 'loaded' ||
      !this.selectedOrganisationId ||
      this.hydratedOrgId !== this.selectedOrganisationId
    ) {
      return {
        ok: false,
        revision: this.revision,
        conflict: false,
        error: 'No loaded organisation workspace available to save.',
      };
    }
    this.cancelPendingAutosave();
    this.storageMode = 'production';
    return this.executeSave(
      this.selectedOrganisationId,
      this.state,
      this.revision,
      this.seq
    );
  }

  /**
   * Authoritative organisation switch workflow:
   * 1. Validate active membership BEFORE any state mutation.
   * 2. Check unsaved decision if switching away while dirty (`prompt` returns synchronously).
   * 3. IMMEDIATELY increment switch-intent ID BEFORE any `await`.
   * 4. Cancel pending autosave debounce timers & abort prior loads.
   * 5. If `save_first`, flush OLD org with OLD revision and verify intent still current.
   * 6. Clear/hide OLD org state and transition to `loading` before awaiting target fetch.
   * 7. Wait for any in-flight save from OLD org cleanly without leaking outcomes.
   * 8. Fetch target workspace, re-verify membership & response organisationId & intent ID.
   * 9. Hydrate target workspace (`loaded`) or show genuinely empty org (`empty_org`).
   */
  async switchToOrganisation(
    targetOrgId: string,
    options: { unsavedStrategy?: UnsavedSwitchStrategy; membershipOverride?: SwitchMembershipInfo | null } = {}
  ): Promise<OrgSwitchResult> {
    const strategy = options.unsavedStrategy ?? 'prompt';
    const membership =
      options.membershipOverride ??
      this.currentMemberships().find(
        (m) => m.organisationId === targetOrgId && m.status === 'active'
      );

    if (!membership || membership.status !== 'active') {
      const msg = 'Access denied: user is not an active member of this organisation.';
      this.error = msg;
      this.notify();
      return { ok: false, error: msg };
    }

    const isSwitchingAway =
      this.selectedOrganisationId !== null && this.selectedOrganisationId !== targetOrgId;
    const isDirty = isSwitchingAway && this.hasUnsavedChanges();

    if (isDirty && strategy === 'prompt') {
      return {
        ok: false,
        requiresUnsavedDecision: true,
        organisationId: this.selectedOrganisationId,
        error:
          'You have unsaved changes in the current organisation workspace. Save or discard them before switching.',
      };
    }

    // STEP 3: Register monotonically increasing switch-intent ID BEFORE ANY `await`
    const intentId = ++this.seq;
    this.cancelPendingAutosave();
    this.abortActiveLoad();

    const oldOrgId = this.selectedOrganisationId;
    const oldState = this.state;
    const oldRevision = this.revision;
    const priorInFlightSave = this.inFlightSave;
    const priorInFlightOrgId = this.inFlightSaveOrgId;

    // STEP 5: Flush unsaved edits to OLD organisation using OLD orgId and OLD revision
    if (isDirty && strategy === 'save_first' && oldOrgId) {
      if (priorInFlightSave && priorInFlightOrgId === oldOrgId) {
        try {
          await priorInFlightSave;
        } catch {
          // Will re-check dirty state below
        }
        if (intentId !== this.seq) {
          return { ok: false, superseded: true, error: 'Superseded by a newer organisation switch.' };
        }
      }
      // If pending edits still differ from lastSyncedState, execute save for OLD org
      if (this.lastSyncedState !== oldState && this.selectedOrganisationId === oldOrgId) {
        const saved = await this.executeSave(oldOrgId, oldState, this.revision || oldRevision, intentId);
        if (intentId !== this.seq) {
          return { ok: false, superseded: true, error: 'Superseded by a newer organisation switch.' };
        }
        if (!saved.ok) {
          return {
            ok: false,
            organisationId: oldOrgId,
            error: saved.error || 'Could not save pending changes before switching organisations.',
          };
        }
      }
    }

    // Re-check intent before mutating view state
    if (intentId !== this.seq) {
      return { ok: false, superseded: true, error: 'Superseded by a newer organisation switch.' };
    }

    // STEP 6: Immediately clear OLD org data and enter clean loading state for target org
    const emptyShell = createEmptyOrganisationWorkspace(membership, this.currentUser());
    this.storageMode = 'production';
    this.selectedOrganisationId = targetOrgId;
    this.activeRole = membership.role;
    this.viewState = 'loading';
    this.syncState = 'connected';
    this.state = emptyShell;
    this.revision = 0;
    this.hydratedOrgId = null;
    this.lastSyncedState = null;
    this.lastSavedAt = null;
    this.error = null;
    this.conflictMessage = null;
    this.notify();

    // STEP 7: Wait for any earlier non-blocking in-flight save from OLD org to finish
    if (this.inFlightSave) {
      try {
        await this.inFlightSave;
      } catch {
        // Error surfaced on old save; never leaks into new org
      }
      if (intentId !== this.seq) {
        return { ok: false, superseded: true, error: 'Superseded by a newer organisation switch.' };
      }
    }

    // STEP 8: Fetch target organisation workspace
    const loadAbort = new AbortController();
    this.activeLoadAbort = loadAbort;
    let loaded: OrgSwitchLoadResult;
    try {
      loaded = await this.deps.loadWorkspace(targetOrgId, loadAbort.signal);
    } catch {
      loaded = {
        ok: false,
        state: null,
        revision: 0,
        error: 'Network error while loading organisation workspace.',
      };
    } finally {
      if (this.activeLoadAbort === loadAbort) {
        this.activeLoadAbort = null;
      }
    }

    // Drop stale/out-of-order response from any earlier switch request
    if (intentId !== this.seq || this.storageMode !== 'production') {
      return { ok: false, superseded: true, error: 'Superseded by a newer organisation switch.' };
    }

    // Re-verify authenticated user & active membership after async fetch
    if (!this.currentUser()) {
      const expiredMsg = 'Authentication session is no longer active.';
      this.viewState = 'error';
      this.syncState = 'error';
      this.state = emptyShell;
      this.revision = 0;
      this.hydratedOrgId = null;
      this.lastSyncedState = null;
      this.error = expiredMsg;
      this.notify();
      return { ok: false, viewState: 'error', organisationId: targetOrgId, error: expiredMsg };
    }

    const activeMembership =
      options.membershipOverride ??
      this.currentMemberships().find(
        (m) => m.organisationId === targetOrgId && m.status === 'active'
      );
    if (!activeMembership || activeMembership.status !== 'active') {
      const deniedMsg = 'Access denied: organisation membership was revoked or is inactive.';
      this.viewState = 'error';
      this.syncState = 'error';
      this.state = emptyShell;
      this.revision = 0;
      this.hydratedOrgId = null;
      this.lastSyncedState = null;
      this.error = deniedMsg;
      this.notify();
      return { ok: false, viewState: 'error', organisationId: targetOrgId, error: deniedMsg };
    }

    if (!loaded.ok) {
      this.viewState = 'error';
      this.syncState = 'error';
      this.state = emptyShell;
      this.revision = 0;
      this.hydratedOrgId = null;
      this.lastSyncedState = null;
      this.error = loaded.error || 'Unable to load organisation workspace.';
      this.notify();
      return { ok: false, viewState: 'error', organisationId: targetOrgId, error: this.error };
    }

    // Validate returned organisation identity before applying any payload
    if (loaded.organisationId && loaded.organisationId !== targetOrgId) {
      const mismatchMsg = `Organisation isolation violation blocked: expected '${targetOrgId}', received '${loaded.organisationId}'.`;
      this.viewState = 'error';
      this.syncState = 'error';
      this.state = emptyShell;
      this.revision = 0;
      this.hydratedOrgId = null;
      this.lastSyncedState = null;
      this.error = mismatchMsg;
      this.notify();
      return { ok: false, viewState: 'error', organisationId: targetOrgId, error: mismatchMsg };
    }

    // STEP 9a: Empty organisation -> genuinely empty workspace with autosave strictly DISABLED
    if (!loaded.state) {
      this.viewState = 'empty_org';
      this.syncState = 'connected';
      this.state = emptyShell;
      this.revision = 0;
      this.hydratedOrgId = null;
      this.lastSyncedState = null;
      this.error = null;
      this.conflictMessage = null;
      this.notify();
      return { ok: true, viewState: 'empty_org', organisationId: targetOrgId };
    }

    // STEP 9b: Hydrate target workspace and enable target-org autosave
    const hydratedState = this.deps.migratePayload
      ? this.deps.migratePayload(loaded.state)
      : loaded.state;
    this.activeRole = loaded.role ?? activeMembership.role;
    this.viewState = 'loaded';
    this.syncState = 'connected';
    this.state = hydratedState;
    this.revision = loaded.revision;
    this.hydratedOrgId = targetOrgId;
    this.lastSyncedState = hydratedState;
    this.lastSavedAt = new Date().toISOString();
    this.error = null;
    this.conflictMessage = null;
    this.notify();
    return { ok: true, viewState: 'loaded', organisationId: targetOrgId };
  }

  async reloadCurrentOrganisation(): Promise<OrgSwitchResult> {
    if (!this.selectedOrganisationId) {
      return { ok: false, error: 'Not connected to a cloud organisation.' };
    }
    return this.switchToOrganisation(this.selectedOrganisationId, { unsavedStrategy: 'discard' });
  }

  /**
   * Explicitly create and save the initial empty workspace snapshot for an empty org.
   * Strictly gated to Administrator / Survey Manager.
   */
  async initializeEmptyWorkspace(): Promise<OrgSwitchResult> {
    if (this.viewState !== 'empty_org' || !this.selectedOrganisationId) {
      return { ok: false, error: 'No empty organisation workspace is awaiting initialisation.' };
    }
    const membership = this.currentMemberships().find(
      (m) => m.organisationId === this.selectedOrganisationId && m.status === 'active'
    );
    if (!membership || !canCreateInitialWorkspace(membership.role)) {
      const msg =
        'Access denied: only an Administrator or Survey Manager may initialise an empty organisation workspace.';
      this.error = msg;
      this.notify();
      return { ok: false, error: msg };
    }

    const targetOrg = this.selectedOrganisationId;
    const reqSeq = this.seq;
    const initialWorkspace = createEmptyOrganisationWorkspace(membership, this.currentUser());
    this.syncState = 'saving';
    this.notify();

    const saved = await this.deps.saveWorkspace(targetOrg, initialWorkspace, 0);

    if (reqSeq !== this.seq || this.selectedOrganisationId !== targetOrg) {
      return { ok: false, superseded: true, error: 'Organisation changed during initialisation.' };
    }
    if (!saved.ok) {
      this.syncState = 'error';
      this.error = saved.error || 'Failed to initialise organisation workspace.';
      this.notify();
      return { ok: false, error: this.error };
    }

    this.state = initialWorkspace;
    this.revision = saved.revision;
    this.viewState = 'loaded';
    this.syncState = 'saved';
    this.hydratedOrgId = targetOrg;
    this.lastSyncedState = initialWorkspace;
    this.lastSavedAt = new Date().toISOString();
    this.error = null;
    this.conflictMessage = null;
    this.notify();
    return { ok: true, viewState: 'loaded', organisationId: targetOrg };
  }
}
