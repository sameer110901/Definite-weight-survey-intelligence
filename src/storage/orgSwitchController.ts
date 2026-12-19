import { DEFAULT_METHODOLOGY_PROFILES } from '../data/seedData';
import type { AppState, UserRole } from '../types/domain';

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
 * Pure, testable controller enforcing atomic organisation switching and strict
 * cross-tenant state isolation. Used directly by unit tests and mirrored by AppProvider.
 */
export interface OrgSwitchSnapshot {
  selectedOrganisationId: string | null;
  activeRole: UserRole | null;
  viewState: WorkspaceViewState;
  state: AppState;
  revision: number;
  hydratedOrgId: string | null;
  lastSyncedState: AppState | null;
  autosaveEnabled: boolean;
  error: string | null;
  pendingSeq: number;
}

export interface OrgSwitchControllerDeps {
  getMemberships: () => SwitchMembershipInfo[];
  getCurrentUser: () => SwitchUserInfo | null;
  loadWorkspace: (organisationId: string) => Promise<OrgSwitchLoadResult>;
  saveWorkspace: (organisationId: string, state: AppState, expectedRevision: number) => Promise<OrgSwitchSaveResult>;
  cancelPendingAutosave: () => void;
  migratePayload?: (payload: AppState) => AppState;
  initialState: AppState;
}

export class OrgSwitchController {
  private selectedOrganisationId: string | null = null;
  private activeRole: UserRole | null = null;
  private viewState: WorkspaceViewState = 'demo_ready';
  private state: AppState;
  private revision = 0;
  private hydratedOrgId: string | null = null;
  private lastSyncedState: AppState | null = null;
  private error: string | null = null;
  private seq = 0;
  private inFlightSave: Promise<OrgSwitchSaveResult> | null = null;
  private readonly deps: OrgSwitchControllerDeps;

  constructor(deps: OrgSwitchControllerDeps) {
    this.deps = deps;
    this.state = deps.initialState;
  }

  getSnapshot(): OrgSwitchSnapshot {
    return {
      selectedOrganisationId: this.selectedOrganisationId,
      activeRole: this.activeRole,
      viewState: this.viewState,
      state: this.state,
      revision: this.revision,
      hydratedOrgId: this.hydratedOrgId,
      lastSyncedState: this.lastSyncedState,
      autosaveEnabled:
        this.viewState === 'loaded' &&
        this.selectedOrganisationId !== null &&
        this.hydratedOrgId === this.selectedOrganisationId,
      error: this.error,
      pendingSeq: this.seq,
    };
  }

  hasUnsavedChanges(): boolean {
    return (
      this.viewState === 'loaded' &&
      this.hydratedOrgId !== null &&
      this.lastSyncedState !== null &&
      this.lastSyncedState !== this.state
    );
  }

  /** Simulate a local user edit on the currently visible loaded workspace. */
  applyLocalEdit(updater: (prev: AppState) => AppState): { ok: boolean; error?: string } {
    if (this.viewState !== 'loaded' || this.hydratedOrgId !== this.selectedOrganisationId) {
      return {
        ok: false,
        error: 'Workspace is not loaded and writable. Initialise or reload the organisation workspace first.',
      };
    }
    this.state = updater(this.state);
    return { ok: true };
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
    this.deps.cancelPendingAutosave();
    const targetOrg = this.selectedOrganisationId;
    const payload = this.state;
    const expectedRev = this.revision;
    const savePromise = this.deps.saveWorkspace(targetOrg, payload, expectedRev);
    this.inFlightSave = savePromise;
    try {
      const res = await savePromise;
      // Only update revision/state references if still targeting the same organisation
      if (this.selectedOrganisationId === targetOrg && this.hydratedOrgId === targetOrg) {
        if (res.ok) {
          this.revision = res.revision;
          this.lastSyncedState = payload;
          this.error = null;
        } else {
          this.error = res.error || 'Failed to save workspace.';
        }
      }
      return res;
    } finally {
      if (this.inFlightSave === savePromise) {
        this.inFlightSave = null;
      }
    }
  }

  async switchToOrganisation(
    targetOrgId: string,
    options: { unsavedStrategy?: UnsavedSwitchStrategy } = {}
  ): Promise<OrgSwitchResult> {
    const strategy = options.unsavedStrategy ?? 'prompt';
    const membership = this.deps
      .getMemberships()
      .find((m) => m.organisationId === targetOrgId && m.status === 'active');

    if (!membership) {
      const msg = 'Access denied: user is not an active member of this organisation.';
      this.error = msg;
      return { ok: false, error: msg };
    }

    // Check unsaved changes BEFORE hiding or replacing the active organisation workspace
    if (this.selectedOrganisationId && this.selectedOrganisationId !== targetOrgId && this.hasUnsavedChanges()) {
      if (strategy === 'prompt') {
        return {
          ok: false,
          requiresUnsavedDecision: true,
          organisationId: this.selectedOrganisationId,
          error: 'You have unsaved changes in the current organisation workspace. Save or discard them before switching.',
        };
      }
      if (strategy === 'save_first') {
        const saved = await this.saveCurrentWorkspace();
        if (!saved.ok) {
          return {
            ok: false,
            organisationId: this.selectedOrganisationId,
            error: saved.error || 'Could not save pending changes before switching organisations.',
          };
        }
      }
    }

    // Wait for any already-dispatched in-flight save for A to settle (only if switching away)
    if (this.inFlightSave) {
      try {
        await this.inFlightSave;
      } catch {
        // Error surfaced by save owner; continue clearing state cleanly for B
      }
    }

    // Atomic transition: cancel A's autosave, clear A's visible private data immediately, increment seq
    this.deps.cancelPendingAutosave();
    const reqSeq = ++this.seq;
    const emptyShell = createEmptyOrganisationWorkspace(membership, this.deps.getCurrentUser());

    this.selectedOrganisationId = targetOrgId;
    this.activeRole = membership.role;
    this.viewState = 'loading';
    this.state = emptyShell;
    this.revision = 0;
    this.hydratedOrgId = null;
    this.lastSyncedState = null;
    this.error = null;

    let loaded: OrgSwitchLoadResult;
    try {
      loaded = await this.deps.loadWorkspace(targetOrgId);
    } catch {
      loaded = {
        ok: false,
        state: null,
        revision: 0,
        error: 'Network error while loading organisation workspace.',
      };
    }

    // Drop stale/out-of-order response from a previous switch request
    if (reqSeq !== this.seq) {
      return { ok: false, superseded: true, error: 'Superseded by a newer organisation switch.' };
    }

    if (!loaded.ok) {
      this.viewState = 'error';
      this.state = emptyShell;
      this.revision = 0;
      this.hydratedOrgId = null;
      this.lastSyncedState = null;
      this.error = loaded.error || 'Unable to load organisation workspace.';
      return { ok: false, viewState: 'error', organisationId: targetOrgId, error: this.error };
    }

    // Validate returned organisation identity before applying any payload
    if (loaded.organisationId && loaded.organisationId !== targetOrgId) {
      const mismatchMsg = `Organisation isolation violation blocked: expected '${targetOrgId}', received '${loaded.organisationId}'.`;
      this.viewState = 'error';
      this.state = emptyShell;
      this.revision = 0;
      this.hydratedOrgId = null;
      this.lastSyncedState = null;
      this.error = mismatchMsg;
      return { ok: false, viewState: 'error', organisationId: targetOrgId, error: mismatchMsg };
    }

    if (!loaded.state) {
      // Empty organisation: keep clean empty state and keep autosave strictly DISABLED
      this.viewState = 'empty_org';
      this.state = emptyShell;
      this.revision = 0;
      this.hydratedOrgId = null;
      this.lastSyncedState = null;
      this.error = null;
      return { ok: true, viewState: 'empty_org', organisationId: targetOrgId };
    }

    const hydratedState = this.deps.migratePayload ? this.deps.migratePayload(loaded.state) : loaded.state;
    this.viewState = 'loaded';
    this.state = hydratedState;
    this.revision = loaded.revision;
    this.hydratedOrgId = targetOrgId;
    this.lastSyncedState = hydratedState;
    this.error = null;
    return { ok: true, viewState: 'loaded', organisationId: targetOrgId };
  }

  /**
   * Explicitly create and save the initial empty workspace snapshot for an empty org.
   * Strictly gated to Administrator / Survey Manager.
   */
  async initializeEmptyWorkspace(): Promise<OrgSwitchResult> {
    if (this.viewState !== 'empty_org' || !this.selectedOrganisationId) {
      return { ok: false, error: 'No empty organisation workspace is awaiting initialisation.' };
    }
    const membership = this.deps
      .getMemberships()
      .find((m) => m.organisationId === this.selectedOrganisationId && m.status === 'active');
    if (!membership || !canCreateInitialWorkspace(membership.role)) {
      const msg =
        'Access denied: only an Administrator or Survey Manager may initialise an empty organisation workspace.';
      this.error = msg;
      return { ok: false, error: msg };
    }

    const targetOrg = this.selectedOrganisationId;
    const reqSeq = this.seq;
    const initialWorkspace = createEmptyOrganisationWorkspace(membership, this.deps.getCurrentUser());
    const saved = await this.deps.saveWorkspace(targetOrg, initialWorkspace, 0);

    if (reqSeq !== this.seq || this.selectedOrganisationId !== targetOrg) {
      return { ok: false, superseded: true, error: 'Organisation changed during initialisation.' };
    }
    if (!saved.ok) {
      this.error = saved.error || 'Failed to initialise organisation workspace.';
      return { ok: false, error: this.error };
    }

    this.state = initialWorkspace;
    this.revision = saved.revision;
    this.viewState = 'loaded';
    this.hydratedOrgId = targetOrg;
    this.lastSyncedState = initialWorkspace;
    this.error = null;
    return { ok: true, viewState: 'loaded', organisationId: targetOrg };
  }
}
