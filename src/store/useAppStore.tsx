import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  buildChecklistForSurvey,
  createDemoAppState,
  DEFAULT_METHODOLOGY_PROFILES,
} from '../data/seedData';
import type {
  AppSettings,
  AppState,
  AuditEvent,
  BaggageMeasurement,
  ChecklistStatus,
  DataQualitySummary,
  EvidenceDocument,
  Flight,
  GatewayTelemetryEvent,
  GeneratedReport,
  InclusionStatus,
  IssueOverrideRecord,
  IssueReviewStatus,
  MeasurementDevice,
  MeasurementEligibilityResult,
  MethodologyConfig,
  Organisation,
  PassengerMeasurement,
  RepresentativenessReviewState,
  SamplingPlan,
  SanitisedInboundMeasurement,
  ServerReadinessReport,
  SmartStation,
  StationIngestionLog,
  StationIntegrationSettings,
  StationQueuedRecord,
  StationSamplingEvent,
  StationSamplingRule,
  Survey,
  SurveyStatus,
  UpstreamPullResult,
  User,
  UserRole,
} from '../types/domain';
import { evaluateSurveyDataQuality } from '../engine/dataQuality';
import {
  createWorkspaceRepository,
  type AuthOrganisationMembership,
  type AuthUserSummary,
  type WorkspaceMigrationResponse,
  type WorkspaceSyncState,
} from '../storage/workspaceRepository';
import {
  canCreateInitialWorkspace,
  createEmptyOrganisationWorkspace,
  type UnsavedSwitchStrategy,
  type WorkspaceViewState,
} from '../storage/orgSwitchController';
import {
  evaluateSurveyMeasurementEligibilities,
  groupBySurveyWithStableRefs,
} from '../engine/selectors';
import type { StabilityEvaluationResult } from '../station/loadCell';
import {
  broadcastStationSyncEvent,
  computeExponentialBackoffMs,
  evaluateRealHardwareReadiness,
  type IngestMeasurementResult,
  processStationMeasurementIngestion,
} from '../station/syncService';
import { applySamplingOutcomeToEvents } from '../station/samplingBridge';
import {
  createGatewayEventSource,
  fetchGatewayEvents,
  fetchServerReadiness,
  pullUpstreamStationTelemetry,
  verifyServerEndpoints,
} from '../station/gatewayClient';

export const STORAGE_KEY = 'definite_weight_workspace_v2';
export const LEGACY_STORAGE_KEY = 'definite_weight_workspace_v1';
export const CURRENT_SCHEMA_VERSION = 2;

interface RolePermissions {
  canManageSurveys: boolean;
  canEditSampling: boolean;
  canCollectData: boolean;
  canEditMeasurements: boolean;
  canResolveQuality: boolean;
  canManageCompliance: boolean;
  canGenerateReports: boolean;
  canManageSettings: boolean;
}

export const ROLE_PERMISSIONS: Record<UserRole, RolePermissions> = {
  Administrator: {
    canManageSurveys: true,
    canEditSampling: true,
    canCollectData: true,
    canEditMeasurements: true,
    canResolveQuality: true,
    canManageCompliance: true,
    canGenerateReports: true,
    canManageSettings: true,
  },
  'Survey Manager': {
    canManageSurveys: true,
    canEditSampling: true,
    canCollectData: true,
    canEditMeasurements: true,
    canResolveQuality: true,
    canManageCompliance: true,
    canGenerateReports: true,
    canManageSettings: false,
  },
  'Data Collector': {
    canManageSurveys: false,
    canEditSampling: false,
    canCollectData: true,
    canEditMeasurements: false,
    canResolveQuality: false,
    canManageCompliance: false,
    canGenerateReports: false,
    canManageSettings: false,
  },
  'Data Analyst': {
    canManageSurveys: false,
    canEditSampling: true,
    canCollectData: false,
    canEditMeasurements: false,
    canResolveQuality: true,
    canManageCompliance: true,
    canGenerateReports: true,
    canManageSettings: false,
  },
  Reviewer: {
    canManageSurveys: false,
    canEditSampling: false,
    canCollectData: false,
    canEditMeasurements: false,
    canResolveQuality: true,
    canManageCompliance: true,
    canGenerateReports: true,
    canManageSettings: false,
  },
};

export interface IssueReviewDetails {
  reason?: string;
  resolutionDecision?: string;
  originalIssue?: string;
  surveyId?: string;
}

interface AppContextValue {
  state: AppState;
  currentUser: User;
  permissions: RolePermissions;
  activeSurvey: Survey | undefined;
  qualityBySurvey: Record<string, DataQualitySummary>;
  eligibilityBySurvey: Record<string, Map<string, MeasurementEligibilityResult>>;
  setActiveSurveyId: (id: string) => void;
  setCurrentUserId: (id: string) => void;
  createSurvey: (survey: Survey, newDevices?: MeasurementDevice[]) => void;
  updateSurvey: (survey: Survey) => void;
  duplicateSurvey: (id: string) => void;
  archiveSurvey: (id: string) => void;
  deleteSurvey: (id: string) => void;
  setSurveyStatus: (id: string, status: SurveyStatus) => void;
  saveSamplingPlan: (plan: SamplingPlan) => void;
  addPassengerMeasurement: (measurement: PassengerMeasurement) => void;
  importPassengerMeasurements: (measurements: PassengerMeasurement[], fileName: string) => void;
  editPassengerMeasurement: (
    id: string,
    updates: Partial<PassengerMeasurement>,
    reason: string
  ) => void;
  toggleFlagMeasurement: (id: string) => void;
  toggleExcludeMeasurement: (id: string, reason: string) => void;
  addBaggageMeasurement: (baggage: BaggageMeasurement) => void;
  setIssueReviewStatus: (
    issueId: string,
    status: IssueReviewStatus,
    details?: IssueReviewDetails
  ) => void;
  setRepresentativenessReview: (
    surveyId: string,
    dimensionKey: string,
    reviewed: boolean,
    notes?: string
  ) => void;
  updateChecklistItem: (
    surveyId: string,
    itemId: string,
    status: ChecklistStatus,
    responsiblePerson?: string
  ) => void;
  addChecklistDocument: (surveyId: string, itemId: string, doc: EvidenceDocument) => void;
  syncChecklistFromEvidence: (
    surveyId: string,
    updates: { itemId: string; status: ChecklistStatus }[],
    summaryNote?: string
  ) => number;
  addGeneratedReport: (report: GeneratedReport) => void;
  updateOrganisation: (org: Organisation) => void;
  updateSettings: (settings: AppSettings) => void;
  updateUserRole: (userId: string, role: UserRole) => void;
  addUser: (user: User) => void;
  addDevice: (device: MeasurementDevice) => void;
  exportWorkspaceBackup: () => string;
  importWorkspaceBackup: (jsonText: string) => { ok: boolean; error?: string };
  resetDemoWorkspace: () => void;
  // Smart Measurement Station actions
  addFlight: (flight: Flight) => void;
  registerSmartStation: (station: SmartStation) => void;
  updateSmartStation: (
    stationId: string,
    updates: Partial<SmartStation>,
    auditSummary?: string
  ) => { ok: boolean; error?: string };
  sendStationHeartbeat: (stationId: string, telemetry?: Partial<SmartStation>) => void;
  ingestStationMeasurement: (params: {
    measurement: PassengerMeasurement;
    idempotencyKey: string;
    stationId: string;
    stability: StabilityEvaluationResult;
    forceOffline?: boolean;
  }) => IngestMeasurementResult;
  syncStationQueue: (stationId?: string) => {
    accepted: number;
    duplicateIgnored: number;
    rejected: number;
    remainingOffline: number;
  };
  recordStationSamplingOutcome: (params: {
    surveyId: string;
    flightId: string;
    stationId: string;
    selectionMethod: StationSamplingRule['method'];
    outcome: 'measured' | 'declined' | 'unavailable' | 'excluded' | 'not_selected';
  }) => void;
  runStationDiagnostics: (stationId: string) => {
    ok: boolean;
    summary: string;
    issues: string[];
  };
  updateStationIntegrationSettings: (settings: StationIntegrationSettings) => void;
  purgeExpiredStationData: (retentionDaysOverride?: number) => {
    purgedLogs: number;
    purgedQueue: number;
  };
  // Server-verified gateway readiness & live hardware telemetry
  serverReadiness: ServerReadinessReport | null;
  serverReadinessLoading: boolean;
  serverReadinessError: string | null;
  verifyingEndpoints: boolean;
  pullingUpstream: boolean;
  refreshServerReadiness: () => Promise<ServerReadinessReport | null>;
  verifyStationBackend: () => Promise<ServerReadinessReport | null>;
  pullUpstreamHardwareTelemetry: () => Promise<UpstreamPullResult | null>;
  // Cloud storage, authentication & migration state (optional Supabase backend; Demo preserved)
  storageMode: 'demo' | 'production';
  workspaceViewState: WorkspaceViewState;
  hasUnsavedCloudChanges: boolean;
  canInitializeEmptyWorkspace: boolean;
  supabaseConfigured: boolean;
  authUser: AuthUserSummary | null;
  authOrganisations: AuthOrganisationMembership[];
  selectedOrganisationId: string | null;
  cloudSyncState: WorkspaceSyncState;
  cloudRevision: number;
  cloudLastSavedAt: string | null;
  cloudError: string | null;
  conflictMessage: string | null;
  signIn: (email: string, password: string) => Promise<{ ok: boolean; error?: string }>;
  signOut: () => Promise<void>;
  selectOrganisation: (
    organisationId: string,
    options?: { unsavedStrategy?: UnsavedSwitchStrategy }
  ) => Promise<{ ok: boolean; requiresUnsavedDecision?: boolean; error?: string }>;
  initializeCloudWorkspace: () => Promise<{ ok: boolean; error?: string }>;
  reloadCloudWorkspace: () => Promise<{ ok: boolean; error?: string }>;
  saveCloudWorkspace: () => Promise<{ ok: boolean; conflict?: boolean; error?: string }>;
  migrateLocalWorkspaceToCloud: (params: {
    organisationId: string;
    payload: AppState;
    sourceSchemaVersion: number;
    allowOverwriteExisting?: boolean;
  }) => Promise<WorkspaceMigrationResponse>;
}

const AppContext = createContext<AppContextValue | null>(null);

function migrateInclusionValue(val: unknown): {
  status: InclusionStatus;
  migratedLegacy: boolean;
} {
  if (val === 'Yes' || val === 'No' || val === 'Unknown') {
    return { status: val, migratedLegacy: false };
  }
  if (val === true) {
    return { status: 'Yes', migratedLegacy: true };
  }
  if (val === false) {
    return { status: 'No', migratedLegacy: true };
  }
  return { status: 'Unknown', migratedLegacy: true };
}

function migrateMethodologyConfig(rawMeth: unknown): MethodologyConfig {
  const fallback = DEFAULT_METHODOLOGY_PROFILES[0];
  if (!rawMeth || typeof rawMeth !== 'object') {
    return { ...fallback };
  }
  const m = rawMeth as Partial<MethodologyConfig>;
  const legacyV1Version = m.version === 'EASA-AMC-2026.1';
  return {
    id: m.id || fallback.id,
    profileName: m.profileName || fallback.profileName,
    version: legacyV1Version || !m.version ? fallback.version : m.version,
    regulatorySource: m.regulatorySource || fallback.regulatorySource,
    regulatoryRevision: m.regulatoryRevision || fallback.regulatoryRevision,
    frameworkName: m.frameworkName || fallback.frameworkName,
    dateChecked: m.dateChecked || fallback.dateChecked,
    applicableScope: m.applicableScope || fallback.applicableScope,
    largeAircraftSeatThreshold:
      typeof m.largeAircraftSeatThreshold === 'number'
        ? m.largeAircraftSeatThreshold
        : fallback.largeAircraftSeatThreshold,
    largeAircraftMinSample:
      typeof m.largeAircraftMinSample === 'number'
        ? m.largeAircraftMinSample
        : fallback.largeAircraftMinSample,
    smallAircraftSeatMultiplier:
      typeof m.smallAircraftSeatMultiplier === 'number'
        ? m.smallAircraftSeatMultiplier
        : fallback.smallAircraftSeatMultiplier,
    defaultConfidenceLevel:
      m.defaultConfidenceLevel === 90 ||
      m.defaultConfidenceLevel === 95 ||
      m.defaultConfidenceLevel === 98 ||
      m.defaultConfidenceLevel === 99
        ? m.defaultConfidenceLevel
        : fallback.defaultConfidenceLevel,
    defaultAllAdultRelAccuracy:
      typeof m.defaultAllAdultRelAccuracy === 'number'
        ? m.defaultAllAdultRelAccuracy
        : fallback.defaultAllAdultRelAccuracy,
    defaultGenderRelAccuracy:
      typeof m.defaultGenderRelAccuracy === 'number'
        ? m.defaultGenderRelAccuracy
        : fallback.defaultGenderRelAccuracy,
    baggageMinSample:
      typeof m.baggageMinSample === 'number' ? m.baggageMinSample : fallback.baggageMinSample,
    baggageRelAccuracy:
      typeof m.baggageRelAccuracy === 'number'
        ? m.baggageRelAccuracy
        : fallback.baggageRelAccuracy,
  };
}

/**
 * Safely migrates persisted v1 or partial workspace JSON into v2 without deleting
 * or overwriting existing measurements, originalMassKg, or correction histories.
 */
export function migrateAppState(rawInput: unknown): AppState {
  if (!rawInput || typeof rawInput !== 'object') {
    return createDemoAppState();
  }
  const raw = rawInput as Partial<AppState> & Record<string, unknown>;
  if (!Array.isArray(raw.surveys) || !raw.organisation) {
    return createDemoAppState();
  }

  const fromVersion = typeof raw.schemaVersion === 'number' ? raw.schemaVersion : 1;
  const defaults = createDemoAppState();
  const nowIso = new Date().toISOString();

  const migratedMethodology = migrateMethodologyConfig(raw.settings?.methodology);
  const existingProfiles = Array.isArray(raw.settings?.methodologyProfiles)
    ? raw.settings!.methodologyProfiles.map(migrateMethodologyConfig)
    : DEFAULT_METHODOLOGY_PROFILES.map((p) => ({ ...p }));

  const migratedSurveys: Survey[] = raw.surveys.map((s) => ({
    ...s,
    methodologyVersion:
      s.methodologyVersion === 'EASA-AMC-2026.1'
        ? migratedMethodology.version
        : s.methodologyVersion || migratedMethodology.version,
    methodologySnapshot: s.methodologySnapshot
      ? migrateMethodologyConfig(s.methodologySnapshot)
      : { ...migratedMethodology },
    requireVerifiedCalibration:
      typeof s.requireVerifiedCalibration === 'boolean' ? s.requireVerifiedCalibration : true,
  }));

  const rawPax = Array.isArray(raw.passengerMeasurements) ? raw.passengerMeasurements : [];
  const migratedPax: PassengerMeasurement[] = rawPax.map((m) => {
    const rawM = m as PassengerMeasurement & {
      personalBelongingsIncluded: unknown;
      handBaggageIncluded: unknown;
    };
    const pb = migrateInclusionValue(rawM.personalBelongingsIncluded);
    const hb = migrateInclusionValue(rawM.handBaggageIncluded);
    const wasLegacyBoolean = pb.migratedLegacy || hb.migratedLegacy;

    return {
      ...rawM,
      originalMassKg:
        typeof rawM.originalMassKg === 'number' && Number.isFinite(rawM.originalMassKg)
          ? rawM.originalMassKg
          : rawM.measuredMassKg,
      personalBelongingsIncluded: pb.status,
      handBaggageIncluded: hb.status,
      inclusionSource: wasLegacyBoolean
        ? 'legacy-unverified'
        : rawM.inclusionSource || 'explicit',
      correctionHistory: Array.isArray(rawM.correctionHistory) ? rawM.correctionHistory : [],
    };
  });

  // Migrate string-based issueOverrides (v1) -> structured IssueOverrideRecord (v2)
  const migratedOverrides: Record<string, IssueOverrideRecord> = {};
  if (raw.issueOverrides && typeof raw.issueOverrides === 'object') {
    for (const [issId, val] of Object.entries(raw.issueOverrides as Record<string, unknown>)) {
      if (typeof val === 'string') {
        migratedOverrides[issId] = {
          issueId: issId,
          status: val as IssueReviewStatus,
          reviewerId: raw.currentUserId || 'usr-1',
          reviewerName: 'Migrated Legacy Reviewer',
          reason: 'Migrated from schema v1 issue override status',
          timestamp: nowIso,
          originalIssue: issId,
          resolutionDecision: `Legacy status: ${val}`,
        };
      } else if (val && typeof val === 'object') {
        migratedOverrides[issId] = val as IssueOverrideRecord;
      }
    }
  }

  const migratedReports: GeneratedReport[] = Array.isArray(raw.reports)
    ? raw.reports.map((r) => ({
        ...r,
        selectedPopulation: r.selectedPopulation || 'all_adults',
        selectedPopulationLabel:
          r.selectedPopulationLabel || 'Adult passengers (Male, Female, Adult (All))',
        confidenceLevel: r.confidenceLevel || 95,
        datasetSnapshotRef: r.datasetSnapshotRef || `${r.surveyId.toUpperCase()}-LEGACY`,
        meanKg: typeof r.meanKg === 'number' ? r.meanKg : null,
      }))
    : [];

  const existingAudit = Array.isArray(raw.auditEvents) ? raw.auditEvents : [];
  const migrationAudit: AuditEvent[] =
    fromVersion < CURRENT_SCHEMA_VERSION
      ? [
          {
            id: `AUD-MIG-${Date.now()}`,
            timestamp: nowIso,
            userId: 'system-migration',
            userName: 'Schema Migration v1→v2',
            userRole: 'Administrator',
            actionType: 'Schema Migrated',
            entityId: 'workspace',
            summary: `Safely migrated ${migratedPax.length} passenger record(s) and ${migratedSurveys.length} survey(s) from schema v${fromVersion} to v${CURRENT_SCHEMA_VERSION}. Legacy inclusion defaults preserved as legacy-unverified.`,
          },
          ...existingAudit,
        ]
      : existingAudit;

  return {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    organisation: raw.organisation,
    users: Array.isArray(raw.users) && raw.users.length > 0 ? raw.users : defaults.users,
    currentUserId: raw.currentUserId || defaults.currentUserId,
    surveys: migratedSurveys,
    activeSurveyId:
      raw.activeSurveyId && migratedSurveys.some((s) => s.id === raw.activeSurveyId)
        ? raw.activeSurveyId
        : migratedSurveys[0]?.id || '',
    flights: Array.isArray(raw.flights)
      ? raw.flights.map((f) => ({
          ...f,
          airline: f.airline || 'BW',
          flightDate: f.flightDate || f.date || '',
        }))
      : defaults.flights,
    aircraftFleet: Array.isArray(raw.aircraftFleet) ? raw.aircraftFleet : defaults.aircraftFleet,
    devices: Array.isArray(raw.devices) ? raw.devices : defaults.devices,
    calibrationRecords: Array.isArray(raw.calibrationRecords)
      ? raw.calibrationRecords
      : defaults.calibrationRecords,
    samplingPlans: raw.samplingPlans || defaults.samplingPlans,
    passengerMeasurements: migratedPax,
    baggageMeasurements: Array.isArray(raw.baggageMeasurements) ? raw.baggageMeasurements : [],
    issueOverrides: migratedOverrides,
    representativenessReviews: raw.representativenessReviews || {},
    checklistBySurvey: raw.checklistBySurvey || defaults.checklistBySurvey,
    reports: migratedReports,
    auditEvents: migrationAudit,
    settings: {
      ...defaults.settings,
      ...(raw.settings || {}),
      methodology: migratedMethodology,
      methodologyProfiles: existingProfiles,
    },
    smartStations: Array.isArray(raw.smartStations) ? raw.smartStations : defaults.smartStations,
    stationSamplingEvents: Array.isArray(raw.stationSamplingEvents)
      ? raw.stationSamplingEvents
      : defaults.stationSamplingEvents,
    stationQueue: Array.isArray(raw.stationQueue) ? raw.stationQueue : [],
    stationIngestionLogs: Array.isArray(raw.stationIngestionLogs)
      ? raw.stationIngestionLogs
      : defaults.stationIngestionLogs,
    stationIntegrationSettings: raw.stationIntegrationSettings
      ? { ...defaults.stationIntegrationSettings, ...raw.stationIntegrationSettings }
      : defaults.stationIntegrationSettings,
  };
}

function loadInitialState(): AppState {
  try {
    const rawV2 = localStorage.getItem(STORAGE_KEY);
    if (rawV2) {
      return migrateAppState(JSON.parse(rawV2));
    }
    const rawV1 = localStorage.getItem(LEGACY_STORAGE_KEY);
    if (rawV1) {
      return migrateAppState(JSON.parse(rawV1));
    }
  } catch {
    // Fallback cleanly to demo dataset if storage JSON is corrupt
  }
  return createDemoAppState();
}

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [state, setState] = useState<AppState>(loadInitialState);
  const [serverReadiness, setServerReadiness] = useState<ServerReadinessReport | null>(null);
  const [serverReadinessLoading, setServerReadinessLoading] = useState<boolean>(true);
  const [serverReadinessError, setServerReadinessError] = useState<string | null>(null);
  const [verifyingEndpoints, setVerifyingEndpoints] = useState<boolean>(false);
  const [pullingUpstream, setPullingUpstream] = useState<boolean>(false);
  const lastGatewaySeqRef = useRef<number>(0);
  const processedGatewaySeqsRef = useRef<Set<number>>(new Set());

  // Cloud auth & workspace repository state (zero tokens stored in localStorage)
  const [supabaseConfigured, setSupabaseConfigured] = useState<boolean>(false);
  const [authUser, setAuthUser] = useState<AuthUserSummary | null>(null);
  const [authOrganisations, setAuthOrganisations] = useState<AuthOrganisationMembership[]>([]);
  const [selectedOrganisationId, setSelectedOrganisationId] = useState<string | null>(null);
  const [storageMode, setStorageMode] = useState<'demo' | 'production'>('demo');
  const [workspaceViewState, setWorkspaceViewState] = useState<WorkspaceViewState>('demo_ready');
  const [cloudSyncState, setCloudSyncState] = useState<WorkspaceSyncState>('demo_local');
  const [cloudRevision, setCloudRevision] = useState<number>(0);
  const [cloudLastSavedAt, setCloudLastSavedAt] = useState<string | null>(null);
  const [cloudError, setCloudError] = useState<string | null>(null);
  const [conflictMessage, setConflictMessage] = useState<string | null>(null);
  const workspaceViewStateRef = useRef<WorkspaceViewState>('demo_ready');
  const cloudRevisionRef = useRef<number>(0);
  const cloudSyncStateRef = useRef<WorkspaceSyncState>('demo_local');
  const cloudHydratedOrgIdRef = useRef<string | null>(null);
  const lastSyncedStateRef = useRef<AppState | null>(null);
  const stateRef = useRef<AppState>(state);
  const orgLoadSeqRef = useRef<number>(0);
  const inFlightSaveRef = useRef<Promise<{ ok: boolean; conflict?: boolean; error?: string }> | null>(null);
  const skipNextDemoSaveRef = useRef<boolean>(false);
  const cloudSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  useEffect(() => {
    workspaceViewStateRef.current = workspaceViewState;
  }, [workspaceViewState]);

  useEffect(() => {
    cloudRevisionRef.current = cloudRevision;
  }, [cloudRevision]);

  useEffect(() => {
    cloudSyncStateRef.current = cloudSyncState;
  }, [cloudSyncState]);

  const clearPendingCloudSave = useCallback(() => {
    if (cloudSaveTimerRef.current) {
      clearTimeout(cloudSaveTimerRef.current);
      cloudSaveTimerRef.current = null;
    }
  }, []);

  const handleSessionExpired = useCallback(() => {
    clearPendingCloudSave();
    orgLoadSeqRef.current += 1;
    lastGatewaySeqRef.current = 0;
    processedGatewaySeqsRef.current.clear();
    cloudHydratedOrgIdRef.current = null;
    lastSyncedStateRef.current = null;
    cloudRevisionRef.current = 0;
    workspaceViewStateRef.current = 'error';
    cloudSyncStateRef.current = 'error';
    setAuthUser(null);
    setAuthOrganisations([]);
    setSelectedOrganisationId(null);
    setWorkspaceViewState('error');
    setCloudSyncState('error');
    setCloudRevision(0);
    setCloudLastSavedAt(null);
    setConflictMessage(null);
    setCloudError(
      'Your session expired or was revoked. Please sign in again to access organisation data.'
    );
    setState(
      createEmptyOrganisationWorkspace(
        {
          organisationId: 'unauthenticated',
          organisationName: 'Session Expired',
          role: 'Reviewer',
        },
        null
      )
    );
  }, [clearPendingCloudSave]);

  const demoRepo = useMemo(
    () => createWorkspaceRepository({ mode: 'demo', localStorageKey: STORAGE_KEY }),
    []
  );

  const loadOrgWorkspaceInternal = useCallback(
    async (
      orgId: string,
      membershipOverride?: AuthOrganisationMembership | null,
      userOverride?: AuthUserSummary | null
    ) => {
      // Wait for any already-dispatched save promise to settle before swapping orgs
      if (inFlightSaveRef.current) {
        try {
          await inFlightSaveRef.current;
        } catch {
          // Handled by the save owner
        }
      }
      clearPendingCloudSave();
      const reqSeq = ++orgLoadSeqRef.current;
      const membership =
        membershipOverride ||
        authOrganisations.find((m) => m.organisationId === orgId && m.status === 'active') ||
        {
          organisationId: orgId,
          organisationName: orgId,
          role: 'Reviewer' as UserRole,
          status: 'active' as const,
        };
      const emptyShell = createEmptyOrganisationWorkspace(membership, userOverride || authUser);

      // Atomic isolation: hide previous organisation's data immediately BEFORE fetching target org
      lastGatewaySeqRef.current = 0;
      processedGatewaySeqsRef.current.clear();
      cloudHydratedOrgIdRef.current = null;
      lastSyncedStateRef.current = null;
      cloudRevisionRef.current = 0;
      workspaceViewStateRef.current = 'loading';
      setWorkspaceViewState('loading');
      setSelectedOrganisationId(orgId);
      setStorageMode('production');
      setState(emptyShell);
      setCloudRevision(0);
      setCloudLastSavedAt(null);
      setConflictMessage(null);
      setCloudError(null);
      cloudSyncStateRef.current = 'connected';
      setCloudSyncState('connected');

      const repo = createWorkspaceRepository({
        mode: 'production',
        organisationId: orgId,
        useCookieSession: true,
        onSessionExpired: handleSessionExpired,
      });
      const loaded = await repo.loadWorkspace();
      if (reqSeq !== orgLoadSeqRef.current) {
        return { ok: false, error: 'Superseded by a newer organisation switch.' };
      }
      if (!loaded.ok) {
        cloudHydratedOrgIdRef.current = null;
        lastSyncedStateRef.current = null;
        workspaceViewStateRef.current = 'error';
        setWorkspaceViewState('error');
        setState(emptyShell);
        cloudSyncStateRef.current = 'error';
        setCloudSyncState('error');
        setCloudError(loaded.error || 'Unable to load organisation workspace.');
        return { ok: false, error: loaded.error || 'Unable to load organisation workspace.' };
      }
      // Strict tenant validation: refuse any response belonging to a different organisation
      if (loaded.organisationId && loaded.organisationId !== orgId) {
        const mismatchErr = `Organisation isolation violation blocked: expected '${orgId}', received '${loaded.organisationId}'.`;
        cloudHydratedOrgIdRef.current = null;
        lastSyncedStateRef.current = null;
        workspaceViewStateRef.current = 'error';
        setWorkspaceViewState('error');
        setState(emptyShell);
        cloudSyncStateRef.current = 'error';
        setCloudSyncState('error');
        setCloudError(mismatchErr);
        return { ok: false, error: mismatchErr };
      }

      if (!loaded.state) {
        // Empty cloud organisation: NEVER reuse prior org state, demo seed data, or localStorage
        cloudHydratedOrgIdRef.current = null;
        lastSyncedStateRef.current = null;
        cloudRevisionRef.current = 0;
        setCloudRevision(0);
        setConflictMessage(null);
        setCloudError(null);
        workspaceViewStateRef.current = 'empty_org';
        setWorkspaceViewState('empty_org');
        setState(emptyShell);
        cloudSyncStateRef.current = 'connected';
        setCloudSyncState('connected');
        return { ok: true };
      }

      const migrated = migrateAppState(loaded.state);
      cloudRevisionRef.current = loaded.revision;
      setCloudRevision(loaded.revision);
      setConflictMessage(null);
      setCloudError(null);
      cloudSyncStateRef.current = 'connected';
      setCloudSyncState('connected');
      cloudHydratedOrgIdRef.current = orgId;
      lastSyncedStateRef.current = migrated;
      workspaceViewStateRef.current = 'loaded';
      setWorkspaceViewState('loaded');
      setState(migrated);
      setCloudLastSavedAt(new Date().toISOString());
      return { ok: true };
    },
    [authOrganisations, authUser, clearPendingCloudSave, handleSessionExpired]
  );

  // Restore HttpOnly cookie auth session once on mount and hydrate the active org workspace
  useEffect(() => {
    let cancelled = false;
    void demoRepo.getAuthSession().then(async (session) => {
      if (cancelled) return;
      setSupabaseConfigured(Boolean(session.configured));
      if (session.authenticated && session.user) {
        setAuthUser(session.user);
        const orgs = session.organisations || [];
        setAuthOrganisations(orgs);
        if (orgs.length > 0) {
          const initialMembership = orgs[0];
          await loadOrgWorkspaceInternal(
            initialMembership.organisationId,
            initialMembership,
            session.user
          );
        } else {
          setStorageMode('demo');
          workspaceViewStateRef.current = 'demo_ready';
          setWorkspaceViewState('demo_ready');
          setCloudSyncState('demo_local');
          setCloudError(
            'Signed in, but no active organisation membership is assigned to this account. Ask an Administrator to grant access.'
          );
        }
      }
    });
    return () => {
      cancelled = true;
    };
    // Run session restoration once on mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [demoRepo]);

  // Persist Demo mode via repository; persist Production mode only when loaded, hydrated & genuinely edited
  useEffect(() => {
    if (storageMode === 'demo') {
      if (skipNextDemoSaveRef.current) {
        skipNextDemoSaveRef.current = false;
        return;
      }
      void demoRepo.saveWorkspace(state, 0);
      return;
    }
    if (!authUser || !selectedOrganisationId) return;
    if (
      workspaceViewStateRef.current !== 'loaded' ||
      cloudHydratedOrgIdRef.current !== selectedOrganisationId
    ) {
      // Strictly block autosave during loading, empty_org, error, or mismatched hydration
      return;
    }
    if (lastSyncedStateRef.current === state) {
      return;
    }
    if (cloudSyncStateRef.current === 'conflict' || cloudSyncStateRef.current === 'error') {
      return;
    }
    clearPendingCloudSave();
    const pendingState = state;
    const targetOrgId = selectedOrganisationId;
    const seqAtSchedule = orgLoadSeqRef.current;
    cloudSyncStateRef.current = 'saving';
    setCloudSyncState('saving');
    cloudSaveTimerRef.current = setTimeout(() => {
      cloudSaveTimerRef.current = null;
      if (
        workspaceViewStateRef.current !== 'loaded' ||
        cloudHydratedOrgIdRef.current !== targetOrgId ||
        orgLoadSeqRef.current !== seqAtSchedule
      ) {
        return;
      }
      const repo = createWorkspaceRepository({
        mode: 'production',
        organisationId: targetOrgId,
        useCookieSession: true,
        onSessionExpired: handleSessionExpired,
      });
      const savePromise = repo.saveWorkspace(pendingState, cloudRevisionRef.current).then((res) => {
        if (
          workspaceViewStateRef.current !== 'loaded' ||
          cloudHydratedOrgIdRef.current !== targetOrgId ||
          orgLoadSeqRef.current !== seqAtSchedule
        ) {
          return { ok: false, error: 'Superseded by organisation switch.' };
        }
        if (res.ok) {
          cloudRevisionRef.current = res.revision;
          lastSyncedStateRef.current = pendingState;
          setCloudRevision(res.revision);
          cloudSyncStateRef.current = 'saved';
          setCloudSyncState('saved');
          setCloudLastSavedAt(new Date().toISOString());
          setCloudError(null);
          setConflictMessage(null);
          return { ok: true };
        }
        if (res.conflict) {
          cloudSyncStateRef.current = 'conflict';
          setCloudSyncState('conflict');
          setConflictMessage(
            res.error || 'Workspace changed on server. Reload latest revision before saving.'
          );
          setCloudError(res.error || 'Revision conflict');
          return { ok: false, conflict: true, error: res.error || 'Revision conflict' };
        }
        cloudSyncStateRef.current = 'error';
        setCloudSyncState('error');
        setCloudError(res.error || 'Failed to save workspace to cloud.');
        return { ok: false, error: res.error || 'Failed to save workspace to cloud.' };
      });
      inFlightSaveRef.current = savePromise;
      void savePromise.finally(() => {
        if (inFlightSaveRef.current === savePromise) {
          inFlightSaveRef.current = null;
        }
      });
    }, 650);

    return () => {
      clearPendingCloudSave();
    };
  }, [state, storageMode, authUser, selectedOrganisationId, demoRepo, clearPendingCloudSave, handleSessionExpired]);

  const signIn = useCallback(
    async (email: string, password: string) => {
      const res = await demoRepo.signIn(email, password);
      setSupabaseConfigured(Boolean(res.configured));
      if (!res.authenticated || !res.user) {
        setCloudError(res.error || 'Sign-in failed.');
        return { ok: false, error: res.error || 'Sign-in failed.' };
      }
      const orgs = res.organisations || [];
      setAuthUser(res.user);
      setAuthOrganisations(orgs);
      if (orgs.length > 0) {
        setCloudError(null);
        const firstMembership = orgs[0];
        await loadOrgWorkspaceInternal(
          firstMembership.organisationId,
          firstMembership,
          res.user
        );
      } else {
        setSelectedOrganisationId(null);
        setStorageMode('demo');
        workspaceViewStateRef.current = 'demo_ready';
        setWorkspaceViewState('demo_ready');
        setCloudSyncState('demo_local');
        setCloudError(
          'Signed in, but no active organisation membership is assigned to this account. Ask an Administrator to grant access.'
        );
      }
      return { ok: true };
    },
    [demoRepo, loadOrgWorkspaceInternal]
  );

  const signOut = useCallback(async () => {
    clearPendingCloudSave();
    orgLoadSeqRef.current += 1;
    cloudHydratedOrgIdRef.current = null;
    lastSyncedStateRef.current = null;
    cloudRevisionRef.current = 0;
    cloudSyncStateRef.current = 'demo_local';
    workspaceViewStateRef.current = 'demo_ready';
    await demoRepo.signOut();
    // Restore the untouched local Demo workspace so private cloud org data never leaks into localStorage
    skipNextDemoSaveRef.current = true;
    setState(loadInitialState());
    setAuthUser(null);
    setAuthOrganisations([]);
    setSelectedOrganisationId(null);
    setStorageMode('demo');
    setWorkspaceViewState('demo_ready');
    setCloudSyncState('demo_local');
    setCloudRevision(0);
    setCloudLastSavedAt(null);
    setCloudError(null);
    setConflictMessage(null);
  }, [demoRepo, clearPendingCloudSave]);

  const hasUnsavedCloudChanges =
    storageMode === 'production' &&
    workspaceViewState === 'loaded' &&
    cloudHydratedOrgIdRef.current !== null &&
    lastSyncedStateRef.current !== null &&
    lastSyncedStateRef.current !== state;

  const activeCloudMembership = useMemo(
    () =>
      selectedOrganisationId
        ? authOrganisations.find(
            (m) => m.organisationId === selectedOrganisationId && m.status === 'active'
          ) || null
        : null,
    [authOrganisations, selectedOrganisationId]
  );

  const canInitializeEmptyWorkspace =
    storageMode === 'production' &&
    workspaceViewState === 'empty_org' &&
    canCreateInitialWorkspace(activeCloudMembership?.role);

  const saveCloudWorkspace = useCallback(async () => {
    if (!authUser || !selectedOrganisationId) {
      return { ok: false, error: 'Sign in and select an organisation first.' };
    }
    if (
      workspaceViewStateRef.current !== 'loaded' ||
      cloudHydratedOrgIdRef.current !== selectedOrganisationId
    ) {
      return { ok: false, error: 'Workspace is not loaded and writable. Initialise or reload first.' };
    }
    clearPendingCloudSave();
    const targetOrgId = selectedOrganisationId;
    const seqAtSave = orgLoadSeqRef.current;
    const payloadToSave = state;
    const repo = createWorkspaceRepository({
      mode: 'production',
      organisationId: targetOrgId,
      useCookieSession: true,
      onSessionExpired: handleSessionExpired,
    });
    cloudSyncStateRef.current = 'saving';
    setCloudSyncState('saving');
    const savePromise = repo.saveWorkspace(payloadToSave, cloudRevisionRef.current).then((res) => {
      if (orgLoadSeqRef.current !== seqAtSave || cloudHydratedOrgIdRef.current !== targetOrgId) {
        return { ok: false, error: 'Organisation changed during save.' };
      }
      if (res.ok) {
        cloudHydratedOrgIdRef.current = targetOrgId;
        cloudRevisionRef.current = res.revision;
        lastSyncedStateRef.current = payloadToSave;
        setCloudRevision(res.revision);
        cloudSyncStateRef.current = 'saved';
        setCloudSyncState('saved');
        setCloudLastSavedAt(new Date().toISOString());
        setCloudError(null);
        setConflictMessage(null);
        return { ok: true };
      }
      if (res.conflict) {
        cloudSyncStateRef.current = 'conflict';
        setCloudSyncState('conflict');
        setConflictMessage(res.error || 'Revision conflict detected.');
        setCloudError(res.error || 'Revision conflict detected.');
        return { ok: false, conflict: true, error: res.error || 'Revision conflict detected.' };
      }
      cloudSyncStateRef.current = 'error';
      setCloudSyncState('error');
      setCloudError(res.error || 'Save failed.');
      return { ok: false, error: res.error || 'Save failed.' };
    });
    inFlightSaveRef.current = savePromise;
    try {
      return await savePromise;
    } finally {
      if (inFlightSaveRef.current === savePromise) {
        inFlightSaveRef.current = null;
      }
    }
  }, [authUser, selectedOrganisationId, state, clearPendingCloudSave, handleSessionExpired]);

  const selectOrganisation = useCallback(
    async (organisationId: string, options: { unsavedStrategy?: UnsavedSwitchStrategy } = {}) => {
      if (!authUser) {
        return { ok: false, error: 'Sign in required before selecting an organisation.' };
      }
      const targetMembership = authOrganisations.find(
        (m) => m.organisationId === organisationId && m.status === 'active'
      );
      if (!targetMembership) {
        const msg = 'Access denied: user is not an active member of this organisation.';
        setCloudError(msg);
        return { ok: false, error: msg };
      }
      const strategy = options.unsavedStrategy ?? 'prompt';
      const dirty =
        storageMode === 'production' &&
        selectedOrganisationId !== null &&
        selectedOrganisationId !== organisationId &&
        workspaceViewStateRef.current === 'loaded' &&
        cloudHydratedOrgIdRef.current !== null &&
        lastSyncedStateRef.current !== null &&
        lastSyncedStateRef.current !== stateRef.current;

      if (dirty) {
        if (strategy === 'prompt') {
          return {
            ok: false,
            requiresUnsavedDecision: true,
            error:
              'You have unsaved changes in the current organisation workspace. Save or discard them before switching.',
          };
        }
        if (strategy === 'save_first') {
          const saved = await saveCloudWorkspace();
          if (!saved.ok) {
            return {
              ok: false,
              error: saved.error || 'Could not save pending changes before switching organisations.',
            };
          }
        }
      }

      return loadOrgWorkspaceInternal(organisationId, targetMembership, authUser);
    },
    [authUser, authOrganisations, storageMode, selectedOrganisationId, loadOrgWorkspaceInternal, saveCloudWorkspace]
  );

  const initializeCloudWorkspace = useCallback(async () => {
    if (!authUser || !selectedOrganisationId || workspaceViewStateRef.current !== 'empty_org') {
      return { ok: false, error: 'No empty organisation workspace is awaiting initialisation.' };
    }
    const membership = authOrganisations.find(
      (m) => m.organisationId === selectedOrganisationId && m.status === 'active'
    );
    if (!membership || !canCreateInitialWorkspace(membership.role)) {
      const msg =
        'Access denied: only an Administrator or Survey Manager may initialise an empty organisation workspace.';
      setCloudError(msg);
      return { ok: false, error: msg };
    }
    const targetOrgId = selectedOrganisationId;
    const seqAtInit = orgLoadSeqRef.current;
    const initialWorkspace = createEmptyOrganisationWorkspace(membership, authUser);
    const repo = createWorkspaceRepository({
      mode: 'production',
      organisationId: targetOrgId,
      useCookieSession: true,
      onSessionExpired: handleSessionExpired,
    });
    cloudSyncStateRef.current = 'saving';
    setCloudSyncState('saving');
    const saved = await repo.saveWorkspace(initialWorkspace, 0);
    if (orgLoadSeqRef.current !== seqAtInit || selectedOrganisationId !== targetOrgId) {
      return { ok: false, error: 'Organisation changed during initialisation.' };
    }
    if (!saved.ok) {
      cloudSyncStateRef.current = 'error';
      setCloudSyncState('error');
      setCloudError(saved.error || 'Failed to initialise organisation workspace.');
      return { ok: false, error: saved.error || 'Failed to initialise organisation workspace.' };
    }
    cloudHydratedOrgIdRef.current = targetOrgId;
    cloudRevisionRef.current = saved.revision;
    lastSyncedStateRef.current = initialWorkspace;
    workspaceViewStateRef.current = 'loaded';
    setWorkspaceViewState('loaded');
    setState(initialWorkspace);
    setCloudRevision(saved.revision);
    cloudSyncStateRef.current = 'saved';
    setCloudSyncState('saved');
    setCloudLastSavedAt(new Date().toISOString());
    setCloudError(null);
    setConflictMessage(null);
    return { ok: true };
  }, [authUser, authOrganisations, selectedOrganisationId, handleSessionExpired]);

  const reloadCloudWorkspace = useCallback(async () => {
    if (!authUser || !selectedOrganisationId) {
      return { ok: false, error: 'Not connected to a cloud organisation.' };
    }
    const membership = authOrganisations.find(
      (m) => m.organisationId === selectedOrganisationId && m.status === 'active'
    );
    return loadOrgWorkspaceInternal(selectedOrganisationId, membership || null, authUser);
  }, [authUser, authOrganisations, selectedOrganisationId, loadOrgWorkspaceInternal]);

  const migrateLocalWorkspaceToCloud = useCallback(
    async (params: {
      organisationId: string;
      payload: AppState;
      sourceSchemaVersion: number;
      allowOverwriteExisting?: boolean;
    }): Promise<WorkspaceMigrationResponse> => {
      const repo = createWorkspaceRepository({
        mode: 'production',
        organisationId: params.organisationId,
        useCookieSession: true,
        onSessionExpired: handleSessionExpired,
      });
      const result = await repo.migrateLocalWorkspace({
        payload: params.payload,
        sourceSchemaVersion: params.sourceSchemaVersion,
        allowOverwriteExisting: params.allowOverwriteExisting,
      });
      if (result.ok) {
        clearPendingCloudSave();
        orgLoadSeqRef.current += 1;
        cloudHydratedOrgIdRef.current = params.organisationId;
        cloudRevisionRef.current = result.revision;
        lastSyncedStateRef.current = params.payload;
        cloudSyncStateRef.current = 'saved';
        workspaceViewStateRef.current = 'loaded';
        setWorkspaceViewState('loaded');
        setSelectedOrganisationId(params.organisationId);
        setStorageMode('production');
        setCloudRevision(result.revision);
        setCloudSyncState('saved');
        setCloudLastSavedAt(new Date().toISOString());
        setCloudError(null);
        setConflictMessage(null);
        const refreshedOrgs = await demoRepo.listOrganisations();
        if (refreshedOrgs.length > 0) {
          setAuthOrganisations(refreshedOrgs);
        }
      }
      return result;
    },
    [clearPendingCloudSave, demoRepo, handleSessionExpired]
  );

  const currentUser: User = useMemo(() => {
    const found = state.users.find((u) => u.id === state.currentUserId) || state.users[0];
    if (found) return found;
    return {
      id: authUser?.id || 'cloud-user',
      name: authUser?.email ? authUser.email.split('@')[0] : 'Authenticated User',
      email: authUser?.email || '',
      role: activeCloudMembership?.role || 'Reviewer',
      department: 'Cloud Organisation Member',
      active: true,
    };
  }, [state.users, state.currentUserId, authUser, activeCloudMembership]);

  const permissions = ROLE_PERMISSIONS[currentUser.role];

  const activeSurvey = useMemo(
    () => state.surveys.find((s) => s.id === state.activeSurveyId) || state.surveys[0],
    [state.surveys, state.activeSurveyId]
  );

  const paxBySurveyCacheRef = useRef<Map<string, PassengerMeasurement[]>>(new Map());
  const bagBySurveyCacheRef = useRef<Map<string, BaggageMeasurement[]>>(new Map());
  const qualityCacheRef = useRef<
    Map<
      string,
      {
        survey: Survey;
        pax: PassengerMeasurement[];
        bag: BaggageMeasurement[];
        devices: MeasurementDevice[];
        calibrationRecords: AppState['calibrationRecords'];
        thresholds: AppState['settings']['qualityThresholds'];
        issueOverrides: AppState['issueOverrides'];
        repReviews: Record<string, RepresentativenessReviewState> | undefined;
        result: DataQualitySummary;
      }
    >
  >(new Map());
  const eligibilityCacheRef = useRef<
    Map<
      string,
      {
        survey: Survey;
        pax: PassengerMeasurement[];
        devices: MeasurementDevice[];
        calibrationRecords: AppState['calibrationRecords'];
        thresholds: AppState['settings']['qualityThresholds'];
        issueOverrides: AppState['issueOverrides'];
        qaResult: DataQualitySummary | undefined;
        result: Map<string, MeasurementEligibilityResult>;
      }
    >
  >(new Map());

  const paxBySurvey = useMemo(() => {
    const grouped = groupBySurveyWithStableRefs(
      state.passengerMeasurements,
      paxBySurveyCacheRef.current
    );
    paxBySurveyCacheRef.current = grouped;
    return grouped;
  }, [state.passengerMeasurements]);

  const bagBySurvey = useMemo(() => {
    const grouped = groupBySurveyWithStableRefs(
      state.baggageMeasurements,
      bagBySurveyCacheRef.current
    );
    bagBySurveyCacheRef.current = grouped;
    return grouped;
  }, [state.baggageMeasurements]);

  const qualityBySurvey = useMemo(() => {
    const map: Record<string, DataQualitySummary> = {};
    const activeIds = new Set<string>();
    const emptyPax: PassengerMeasurement[] = [];
    const emptyBag: BaggageMeasurement[] = [];
    for (const srv of state.surveys) {
      activeIds.add(srv.id);
      const surveyPax = paxBySurvey.get(srv.id) || emptyPax;
      const surveyBag = bagBySurvey.get(srv.id) || emptyBag;
      const repReviews = state.representativenessReviews[srv.id];
      const cached = qualityCacheRef.current.get(srv.id);
      if (
        cached &&
        cached.survey === srv &&
        cached.pax === surveyPax &&
        cached.bag === surveyBag &&
        cached.devices === state.devices &&
        cached.calibrationRecords === state.calibrationRecords &&
        cached.thresholds === state.settings.qualityThresholds &&
        cached.issueOverrides === state.issueOverrides &&
        cached.repReviews === repReviews
      ) {
        map[srv.id] = cached.result;
        continue;
      }
      const result = evaluateSurveyDataQuality(
        srv,
        surveyPax,
        surveyBag,
        state.devices,
        state.calibrationRecords,
        state.settings.qualityThresholds,
        state.issueOverrides,
        repReviews || {}
      );
      qualityCacheRef.current.set(srv.id, {
        survey: srv,
        pax: surveyPax,
        bag: surveyBag,
        devices: state.devices,
        calibrationRecords: state.calibrationRecords,
        thresholds: state.settings.qualityThresholds,
        issueOverrides: state.issueOverrides,
        repReviews,
        result,
      });
      map[srv.id] = result;
    }
    for (const id of Array.from(qualityCacheRef.current.keys())) {
      if (!activeIds.has(id)) qualityCacheRef.current.delete(id);
    }
    return map;
  }, [
    state.surveys,
    paxBySurvey,
    bagBySurvey,
    state.devices,
    state.calibrationRecords,
    state.settings.qualityThresholds,
    state.issueOverrides,
    state.representativenessReviews,
  ]);

  // Central Eligibility Map per survey — incrementally cached per survey
  const eligibilityBySurvey = useMemo(() => {
    const map: Record<string, Map<string, MeasurementEligibilityResult>> = {};
    const activeIds = new Set<string>();
    const emptyPax: PassengerMeasurement[] = [];
    for (const srv of state.surveys) {
      activeIds.add(srv.id);
      const surveyPax = paxBySurvey.get(srv.id) || emptyPax;
      const qaResult = qualityBySurvey[srv.id];
      const cached = eligibilityCacheRef.current.get(srv.id);
      if (
        cached &&
        cached.survey === srv &&
        cached.pax === surveyPax &&
        cached.devices === state.devices &&
        cached.calibrationRecords === state.calibrationRecords &&
        cached.thresholds === state.settings.qualityThresholds &&
        cached.issueOverrides === state.issueOverrides &&
        cached.qaResult === qaResult
      ) {
        map[srv.id] = cached.result;
        continue;
      }
      const result = evaluateSurveyMeasurementEligibilities(surveyPax, {
        survey: srv,
        devices: state.devices,
        calibrationRecords: state.calibrationRecords,
        thresholds: state.settings.qualityThresholds,
        issueOverrides: state.issueOverrides,
        issues: qaResult?.issues || [],
      });
      eligibilityCacheRef.current.set(srv.id, {
        survey: srv,
        pax: surveyPax,
        devices: state.devices,
        calibrationRecords: state.calibrationRecords,
        thresholds: state.settings.qualityThresholds,
        issueOverrides: state.issueOverrides,
        qaResult,
        result,
      });
      map[srv.id] = result;
    }
    for (const id of Array.from(eligibilityCacheRef.current.keys())) {
      if (!activeIds.has(id)) eligibilityCacheRef.current.delete(id);
    }
    return map;
  }, [
    state.surveys,
    paxBySurvey,
    state.devices,
    state.calibrationRecords,
    state.settings.qualityThresholds,
    state.issueOverrides,
    qualityBySurvey,
  ]);

  const makeAuditEvent = useCallback(
    (
      user: User,
      actionType: AuditEvent['actionType'],
      entityId: string,
      summary: string,
      surveyId?: string,
      previousValue?: string,
      newValue?: string
    ): AuditEvent => ({
      id: `AUD-${Date.now()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
      timestamp: new Date().toISOString(),
      userId: user.id,
      userName: user.name,
      userRole: user.role,
      surveyId,
      actionType,
      entityId,
      summary,
      previousValue,
      newValue,
    }),
    []
  );

  const setActiveSurveyId = useCallback((id: string) => {
    setState((prev) => ({ ...prev, activeSurveyId: id }));
  }, []);

  const setCurrentUserId = useCallback((id: string) => {
    setState((prev) => ({ ...prev, currentUserId: id }));
  }, []);

  const createSurvey = useCallback(
    (survey: Survey, newDevices: MeasurementDevice[] = []) => {
      setState((prev) => {
        const checklist = buildChecklistForSurvey(survey.id, survey.owner, 'new');
        const existingDeviceIds = new Set(prev.devices.map((d) => d.deviceId));
        const addedDevices = newDevices.filter((d) => !existingDeviceIds.has(d.deviceId));
        const snapshot = survey.methodologySnapshot || { ...prev.settings.methodology };
        const enrichedSurvey: Survey = {
          ...survey,
          methodologyVersion: survey.methodologyVersion || snapshot.version,
          methodologySnapshot: snapshot,
          requireVerifiedCalibration: survey.requireVerifiedCalibration ?? true,
        };
        const defaultPlan: SamplingPlan = {
          id: `SP-${survey.id}`,
          surveyId: survey.id,
          seatingCapacity: survey.seatingCapacity,
          expectedPassengerCount: Math.round(survey.seatingCapacity * 0.85),
          estimatedMeanKg: 82.0,
          estimatedStdDevKg: 17.0,
          confidenceLevel: snapshot.defaultConfidenceLevel,
          targetRelativeAccuracy: snapshot.defaultAllAdultRelAccuracy,
          genderRelativeAccuracy: snapshot.defaultGenderRelAccuracy,
          includeSeparateGenderTargets: survey.categoryConfig.requireGenderCollection,
          maleEstimatedMeanKg: 86.0,
          maleEstimatedStdDevKg: 16.0,
          femaleEstimatedMeanKg: 70.0,
          femaleEstimatedStdDevKg: 14.5,
          surveyPopulation: `Adult passengers on ${survey.routes.map((r) => r.routeCode).join(', ') || 'configured routes'}`,
          primaryCategory: 'Adult (All)',
          numberOfRoutes: Math.max(1, survey.routes.length),
          expectedFlights: survey.routes.reduce((s, r) => s + r.plannedFlights, 0) || 16,
          expectedPassengersPerFlight: 150,
          baggageEstimatedMeanKg: 19.0,
          baggageEstimatedStdDevKg: 5.0,
          baggageTargetRelAccuracy: snapshot.baggageRelAccuracy,
          baggageMinimumSample: snapshot.baggageMinSample,
          allocations: survey.routes.map((r, idx) => ({
            id: `AL-${survey.id}-${idx + 1}`,
            flightGroup: `${r.routeCode} Operations`,
            routeCode: r.routeCode,
            direction: r.directionScope,
            season: r.season,
            airportLocation: `${r.originAirport} Gate`,
            passengerCategory: 'Adult (All)',
            plannedFlights: r.plannedFlights || 10,
            targetPassengers: r.targetPassengers || 1000,
            dateWindow: `${survey.startDate} to ${survey.endDate}`,
          })),
          updatedAt: new Date().toISOString(),
        };

        const evt = makeAuditEvent(
          currentUser,
          'Survey Created',
          survey.id,
          `Created survey "${survey.name}" (${survey.referenceId})`,
          survey.id
        );

        return {
          ...prev,
          surveys: [enrichedSurvey, ...prev.surveys],
          activeSurveyId: survey.id,
          devices: [...prev.devices, ...addedDevices],
          samplingPlans: { ...prev.samplingPlans, [survey.id]: defaultPlan },
          checklistBySurvey: { ...prev.checklistBySurvey, [survey.id]: checklist },
          auditEvents: [evt, ...prev.auditEvents],
        };
      });
    },
    [currentUser, makeAuditEvent]
  );

  const updateSurvey = useCallback(
    (survey: Survey) => {
      setState((prev) => {
        const evt = makeAuditEvent(
          currentUser,
          'Survey Updated',
          survey.id,
          `Updated survey configuration for "${survey.name}"`,
          survey.id
        );
        return {
          ...prev,
          surveys: prev.surveys.map((s) => (s.id === survey.id ? survey : s)),
          auditEvents: [evt, ...prev.auditEvents],
        };
      });
    },
    [currentUser, makeAuditEvent]
  );

  const duplicateSurvey = useCallback(
    (id: string) => {
      setState((prev) => {
        const source = prev.surveys.find((s) => s.id === id);
        if (!source) return prev;
        const newId = `srv-${Date.now()}`;
        const copy: Survey = {
          ...source,
          id: newId,
          referenceId: `${source.referenceId}-COPY`,
          name: `${source.name} (Copy)`,
          status: 'Planning',
          routes: source.routes.map((r, i) => ({ ...r, id: `rt-${newId}-${i}`, surveyId: newId })),
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        };
        const sourcePlan = prev.samplingPlans[id];
        const nextPlan: SamplingPlan | undefined = sourcePlan
          ? { ...sourcePlan, id: `SP-${newId}`, surveyId: newId, updatedAt: new Date().toISOString() }
          : undefined;
        const evt = makeAuditEvent(
          currentUser,
          'Survey Duplicated',
          newId,
          `Duplicated survey "${source.name}" into "${copy.name}"`,
          newId
        );
        return {
          ...prev,
          surveys: [copy, ...prev.surveys],
          activeSurveyId: newId,
          samplingPlans: nextPlan ? { ...prev.samplingPlans, [newId]: nextPlan } : prev.samplingPlans,
          checklistBySurvey: {
            ...prev.checklistBySurvey,
            [newId]: buildChecklistForSurvey(newId, copy.owner, 'new'),
          },
          auditEvents: [evt, ...prev.auditEvents],
        };
      });
    },
    [currentUser, makeAuditEvent]
  );

  const archiveSurvey = useCallback(
    (id: string) => {
      setState((prev) => {
        const target = prev.surveys.find((s) => s.id === id);
        const evt = makeAuditEvent(
          currentUser,
          'Survey Archived',
          id,
          `Archived survey "${target?.name || id}"`,
          id
        );
        return {
          ...prev,
          surveys: prev.surveys.map((s) =>
            s.id === id ? { ...s, status: 'Archived', updatedAt: new Date().toISOString() } : s
          ),
          auditEvents: [evt, ...prev.auditEvents],
        };
      });
    },
    [currentUser, makeAuditEvent]
  );

  const deleteSurvey = useCallback(
    (id: string) => {
      setState((prev) => {
        const target = prev.surveys.find((s) => s.id === id);
        const remaining = prev.surveys.filter((s) => s.id !== id);
        const nextActive = prev.activeSurveyId === id ? remaining[0]?.id || '' : prev.activeSurveyId;
        const evt = makeAuditEvent(
          currentUser,
          'Survey Deleted',
          id,
          `Deleted survey "${target?.name || id}" and its associated measurements`,
          id
        );
        return {
          ...prev,
          surveys: remaining,
          activeSurveyId: nextActive,
          passengerMeasurements: prev.passengerMeasurements.filter((m) => m.surveyId !== id),
          baggageMeasurements: prev.baggageMeasurements.filter((b) => b.surveyId !== id),
          auditEvents: [evt, ...prev.auditEvents],
        };
      });
    },
    [currentUser, makeAuditEvent]
  );

  const setSurveyStatus = useCallback((id: string, status: SurveyStatus) => {
    setState((prev) => ({
      ...prev,
      surveys: prev.surveys.map((s) =>
        s.id === id ? { ...s, status, updatedAt: new Date().toISOString() } : s
      ),
    }));
  }, []);

  const saveSamplingPlan = useCallback(
    (plan: SamplingPlan) => {
      setState((prev) => {
        const evt = makeAuditEvent(
          currentUser,
          'Sampling Plan Saved',
          plan.id,
          `Saved sampling plan for survey ${plan.surveyId} (mean ${plan.estimatedMeanKg} kg, SD ${plan.estimatedStdDevKg} kg, ${plan.confidenceLevel}% CI)`,
          plan.surveyId
        );
        return {
          ...prev,
          samplingPlans: {
            ...prev.samplingPlans,
            [plan.surveyId]: { ...plan, updatedAt: new Date().toISOString() },
          },
          auditEvents: [evt, ...prev.auditEvents],
        };
      });
    },
    [currentUser, makeAuditEvent]
  );

  const addPassengerMeasurement = useCallback(
    (measurement: PassengerMeasurement) => {
      setState((prev) => {
        const evt = makeAuditEvent(
          currentUser,
          'Measurement Added',
          measurement.id,
          `Added measurement ${measurement.id} (${measurement.measuredMassKg} kg, ${measurement.flightNumber}, inclusion: ${measurement.personalBelongingsIncluded}/${measurement.handBaggageIncluded})`,
          measurement.surveyId
        );
        return {
          ...prev,
          passengerMeasurements: [measurement, ...prev.passengerMeasurements],
          auditEvents: [evt, ...prev.auditEvents],
        };
      });
    },
    [currentUser, makeAuditEvent]
  );

  const importPassengerMeasurements = useCallback(
    (measurements: PassengerMeasurement[], fileName: string) => {
      setState((prev) => {
        const surveyId = measurements[0]?.surveyId || prev.activeSurveyId;
        const evt = makeAuditEvent(
          currentUser,
          'Data Imported',
          surveyId,
          `Imported ${measurements.length} passenger measurement(s) from "${fileName}"`,
          surveyId
        );
        return {
          ...prev,
          passengerMeasurements: [...measurements, ...prev.passengerMeasurements],
          auditEvents: [evt, ...prev.auditEvents],
        };
      });
    },
    [currentUser, makeAuditEvent]
  );

  const editPassengerMeasurement = useCallback(
    (id: string, updates: Partial<PassengerMeasurement>, reason: string) => {
      setState((prev) => {
        const existing = prev.passengerMeasurements.find((m) => m.id === id);
        if (!existing) return prev;

        const changedFields: string[] = [];
        const prevVals: string[] = [];
        const newVals: string[] = [];
        const newCorrections = [...existing.correctionHistory];

        (Object.keys(updates) as (keyof PassengerMeasurement)[]).forEach((key) => {
          if (key === 'correctionHistory' || key === 'originalMassKg') return;
          const oldVal = existing[key];
          const nextVal = updates[key];
          if (nextVal !== undefined && String(oldVal) !== String(nextVal)) {
            changedFields.push(key);
            prevVals.push(`${key}:${String(oldVal)}`);
            newVals.push(`${key}:${String(nextVal)}`);
            newCorrections.unshift({
              id: `COR-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
              timestamp: new Date().toISOString(),
              userId: currentUser.id,
              userName: currentUser.name,
              field: key,
              previousValue: String(oldVal),
              newValue: String(nextVal),
              reason: reason || 'Manual QA correction',
            });
          }
        });

        const updated: PassengerMeasurement = {
          ...existing,
          ...updates,
          originalMassKg: existing.originalMassKg,
          correctionHistory: newCorrections,
        };

        const evt = makeAuditEvent(
          currentUser,
          'Measurement Edited',
          id,
          `Edited ${id} (${changedFields.join(', ') || 'metadata'}). Original mass preserved (${existing.originalMassKg} kg). Reason: ${reason}`,
          existing.surveyId,
          prevVals.join('; '),
          newVals.join('; ')
        );

        return {
          ...prev,
          passengerMeasurements: prev.passengerMeasurements.map((m) => (m.id === id ? updated : m)),
          auditEvents: [evt, ...prev.auditEvents],
        };
      });
    },
    [currentUser, makeAuditEvent]
  );

  const toggleFlagMeasurement = useCallback(
    (id: string) => {
      setState((prev) => {
        const existing = prev.passengerMeasurements.find((m) => m.id === id);
        if (!existing) return prev;
        const nextFlagged = !existing.isFlagged;
        const evt = makeAuditEvent(
          currentUser,
          'Measurement Flagged',
          id,
          `${nextFlagged ? 'Flagged' : 'Cleared flag on'} measurement ${id}`,
          existing.surveyId
        );
        return {
          ...prev,
          passengerMeasurements: prev.passengerMeasurements.map((m) =>
            m.id === id
              ? {
                  ...m,
                  isFlagged: nextFlagged,
                  qualityStatus: nextFlagged ? 'Flagged' : m.isExcluded ? 'Excluded' : 'Valid',
                }
              : m
          ),
          auditEvents: [evt, ...prev.auditEvents],
        };
      });
    },
    [currentUser, makeAuditEvent]
  );

  const toggleExcludeMeasurement = useCallback(
    (id: string, reason: string) => {
      setState((prev) => {
        const existing = prev.passengerMeasurements.find((m) => m.id === id);
        if (!existing) return prev;
        const nextExcluded = !existing.isExcluded;
        const evt = makeAuditEvent(
          currentUser,
          'Measurement Edited',
          id,
          `${nextExcluded ? 'Excluded' : 'Restored'} measurement ${id} (${reason})`,
          existing.surveyId,
          String(existing.isExcluded),
          String(nextExcluded)
        );
        return {
          ...prev,
          passengerMeasurements: prev.passengerMeasurements.map((m) =>
            m.id === id
              ? {
                  ...m,
                  isExcluded: nextExcluded,
                  qualityStatus: nextExcluded ? 'Excluded' : m.isFlagged ? 'Flagged' : 'Valid',
                  correctionHistory: [
                    {
                      id: `COR-${Date.now()}`,
                      timestamp: new Date().toISOString(),
                      userId: currentUser.id,
                      userName: currentUser.name,
                      field: 'isExcluded',
                      previousValue: String(existing.isExcluded),
                      newValue: String(nextExcluded),
                      reason,
                    },
                    ...m.correctionHistory,
                  ],
                }
              : m
          ),
          auditEvents: [evt, ...prev.auditEvents],
        };
      });
    },
    [currentUser, makeAuditEvent]
  );

  const addBaggageMeasurement = useCallback(
    (baggage: BaggageMeasurement) => {
      setState((prev) => {
        const evt = makeAuditEvent(
          currentUser,
          'Measurement Added',
          baggage.baggageId,
          `Added checked baggage ${baggage.baggageId} (${baggage.weightKg} kg, ${baggage.flightNumber})`,
          baggage.surveyId
        );
        return {
          ...prev,
          baggageMeasurements: [baggage, ...prev.baggageMeasurements],
          auditEvents: [evt, ...prev.auditEvents],
        };
      });
    },
    [currentUser, makeAuditEvent]
  );

  const setIssueReviewStatus = useCallback(
    (issueId: string, status: IssueReviewStatus, details?: IssueReviewDetails) => {
      setState((prev) => {
        const existing = prev.issueOverrides[issueId];
        const prevStatus = existing?.status || 'Open';
        const overrideRecord: IssueOverrideRecord = {
          issueId,
          status,
          reviewerId: currentUser.id,
          reviewerName: currentUser.name,
          reason: details?.reason?.trim() || `Status changed to ${status}`,
          timestamp: new Date().toISOString(),
          originalIssue: details?.originalIssue || existing?.originalIssue || issueId,
          resolutionDecision: details?.resolutionDecision?.trim() || status,
        };
        const evt = makeAuditEvent(
          currentUser,
          'Quality Review Updated',
          issueId,
          `Updated quality issue ${issueId} status to ${status} (${overrideRecord.reason})`,
          details?.surveyId || prev.activeSurveyId,
          prevStatus,
          status
        );
        return {
          ...prev,
          issueOverrides: { ...prev.issueOverrides, [issueId]: overrideRecord },
          auditEvents: [evt, ...prev.auditEvents],
        };
      });
    },
    [currentUser, makeAuditEvent]
  );

  const setRepresentativenessReview = useCallback(
    (surveyId: string, dimensionKey: string, reviewed: boolean, notes = '') => {
      setState((prev) => {
        const currentSurveyMap = prev.representativenessReviews[surveyId] || {};
        const nextState: RepresentativenessReviewState = {
          reviewed,
          reviewerName: currentUser.name,
          reviewedAt: new Date().toISOString(),
          notes,
        };
        const evt = makeAuditEvent(
          currentUser,
          'Representativeness Reviewed',
          `${surveyId}:${dimensionKey}`,
          `Marked representativeness dimension '${dimensionKey}' as ${reviewed ? 'Reviewed' : 'Pending Review'}${notes ? ` (${notes})` : ''}`,
          surveyId
        );
        return {
          ...prev,
          representativenessReviews: {
            ...prev.representativenessReviews,
            [surveyId]: {
              ...currentSurveyMap,
              [dimensionKey]: nextState,
            },
          },
          auditEvents: [evt, ...prev.auditEvents],
        };
      });
    },
    [currentUser, makeAuditEvent]
  );

  const updateChecklistItem = useCallback(
    (surveyId: string, itemId: string, status: ChecklistStatus, responsiblePerson?: string) => {
      setState((prev) => {
        const list = prev.checklistBySurvey[surveyId] || [];
        const target = list.find((i) => i.id === itemId);
        const updatedList = list.map((item) =>
          item.id === itemId
            ? {
                ...item,
                status,
                responsiblePerson:
                  responsiblePerson !== undefined ? responsiblePerson : item.responsiblePerson,
                updatedAt: new Date().toISOString(),
              }
            : item
        );
        const evt = makeAuditEvent(
          currentUser,
          'Checklist Updated',
          itemId,
          `Updated compliance item "${target?.title || itemId}" to ${status}`,
          surveyId,
          target?.status,
          status
        );
        return {
          ...prev,
          checklistBySurvey: { ...prev.checklistBySurvey, [surveyId]: updatedList },
          auditEvents: [evt, ...prev.auditEvents],
        };
      });
    },
    [currentUser, makeAuditEvent]
  );

  const addChecklistDocument = useCallback(
    (surveyId: string, itemId: string, doc: EvidenceDocument) => {
      setState((prev) => {
        const list = prev.checklistBySurvey[surveyId] || [];
        const updatedList = list.map((item) =>
          item.id === itemId ? { ...item, documents: [...item.documents, doc] } : item
        );
        const evt = makeAuditEvent(
          currentUser,
          'Checklist Updated',
          itemId,
          `Attached evidence document "${doc.title}" (${doc.referenceCode})`,
          surveyId
        );
        return {
          ...prev,
          checklistBySurvey: { ...prev.checklistBySurvey, [surveyId]: updatedList },
          auditEvents: [evt, ...prev.auditEvents],
        };
      });
    },
    [currentUser, makeAuditEvent]
  );

  const syncChecklistFromEvidence = useCallback(
    (
      surveyId: string,
      updates: { itemId: string; status: ChecklistStatus }[],
      summaryNote?: string
    ): number => {
      const updateMap = new Map(updates.map((u) => [u.itemId, u.status]));
      const currentList = state.checklistBySurvey[surveyId] || [];
      const changedTitles: string[] = [];
      for (const item of currentList) {
        const nextStatus = updateMap.get(item.id);
        if (nextStatus && nextStatus !== item.status) {
          changedTitles.push(`#${String(item.order).padStart(2, '0')} (${item.status} → ${nextStatus})`);
        }
      }
      if (changedTitles.length === 0) return 0;

      const nowIso = new Date().toISOString();
      setState((prev) => {
        const list = prev.checklistBySurvey[surveyId] || [];
        const updatedList = list.map((item) => {
          const nextStatus = updateMap.get(item.id);
          return nextStatus && nextStatus !== item.status
            ? { ...item, status: nextStatus, updatedAt: nowIso }
            : item;
        });
        const evt = makeAuditEvent(
          currentUser,
          'Checklist Updated',
          surveyId,
          summaryNote ||
            `Reconciled ${changedTitles.length} checklist item(s) against automated CAT.POL.MAB.100(e) evidence: ${changedTitles.join(', ')}`,
          surveyId
        );
        return {
          ...prev,
          checklistBySurvey: { ...prev.checklistBySurvey, [surveyId]: updatedList },
          auditEvents: [evt, ...prev.auditEvents],
        };
      });
      return changedTitles.length;
    },
    [currentUser, makeAuditEvent, state.checklistBySurvey]
  );

  const addGeneratedReport = useCallback(
    (report: GeneratedReport) => {
      setState((prev) => {
        const isEvidencePkg = report.packageType === 'CAT.POL.MAB.100(e) Evidence Package';
        const evt = makeAuditEvent(
          currentUser,
          isEvidencePkg ? 'Evidence Package Generated' : 'Report Generated',
          report.id,
          isEvidencePkg
            ? `Generated CAT.POL.MAB.100(e) evidence package v${report.versionNumber} for ${report.surveyName} (${report.selectedPopulationLabel}, ${report.confidenceLevel}% CI, n=${report.totalObservations}, SHA-256:${report.packageIntegrityDigest?.slice(0, 12) || 'N/A'})`
            : `Generated survey report v${report.versionNumber} for ${report.surveyName} (${report.selectedPopulationLabel}, ${report.confidenceLevel}% CI, n=${report.totalObservations})`,
          report.surveyId
        );
        return {
          ...prev,
          reports: [report, ...prev.reports],
          auditEvents: [evt, ...prev.auditEvents],
        };
      });
    },
    [currentUser, makeAuditEvent]
  );

  const updateOrganisation = useCallback(
    (organisation: Organisation) => {
      setState((prev) => {
        const evt = makeAuditEvent(
          currentUser,
          'Settings Updated',
          organisation.id,
          `Updated organisation profile (${organisation.name})`
        );
        return {
          ...prev,
          organisation,
          auditEvents: [evt, ...prev.auditEvents],
        };
      });
    },
    [currentUser, makeAuditEvent]
  );

  const updateSettings = useCallback(
    (settings: AppSettings) => {
      setState((prev) => {
        const evt = makeAuditEvent(
          currentUser,
          'Settings Updated',
          'settings',
          `Updated methodology (${settings.methodology.version}) and quality threshold settings`
        );
        return {
          ...prev,
          settings,
          auditEvents: [evt, ...prev.auditEvents],
        };
      });
    },
    [currentUser, makeAuditEvent]
  );

  const updateUserRole = useCallback(
    (userId: string, role: UserRole) => {
      setState((prev) => {
        const target = prev.users.find((u) => u.id === userId);
        const evt = makeAuditEvent(
          currentUser,
          'Settings Updated',
          userId,
          `Changed role for ${target?.name || userId} to ${role}`
        );
        return {
          ...prev,
          users: prev.users.map((u) => (u.id === userId ? { ...u, role } : u)),
          auditEvents: [evt, ...prev.auditEvents],
        };
      });
    },
    [currentUser, makeAuditEvent]
  );

  const addUser = useCallback((user: User) => {
    setState((prev) => ({
      ...prev,
      users: [...prev.users, user],
    }));
  }, []);

  const addDevice = useCallback((device: MeasurementDevice) => {
    setState((prev) => ({
      ...prev,
      devices: [...prev.devices, device],
    }));
  }, []);

  const exportWorkspaceBackup = useCallback((): string => {
    return JSON.stringify(
      {
        exportedAt: new Date().toISOString(),
        application: 'Definite Weight Survey Intelligence Engine',
        schemaVersion: state.schemaVersion,
        workspace: state,
      },
      null,
      2
    );
  }, [state]);

  const importWorkspaceBackup = useCallback(
    (jsonText: string): { ok: boolean; error?: string } => {
      try {
        const parsed = JSON.parse(jsonText) as Record<string, unknown>;
        const candidate = (parsed.workspace || parsed) as Partial<AppState>;
        if (!candidate || !Array.isArray(candidate.surveys) || !candidate.organisation) {
          return {
            ok: false,
            error: 'Invalid backup file: missing surveys array or organisation profile.',
          };
        }
        const migrated = migrateAppState(candidate);
        const evt = makeAuditEvent(
          currentUser,
          'Workspace Imported',
          'workspace',
          `Restored workspace backup (${migrated.surveys.length} surveys, ${migrated.passengerMeasurements.length} passenger records).`
        );
        setState({ ...migrated, auditEvents: [evt, ...migrated.auditEvents] });
        return { ok: true };
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : 'Unable to parse workspace backup JSON.',
        };
      }
    },
    [currentUser, makeAuditEvent]
  );

  const resetDemoWorkspace = useCallback(() => {
    const fresh = createDemoAppState();
    const evt = makeAuditEvent(
      fresh.users[0],
      'Demo Reset',
      'workspace',
      'Reset demonstration dataset to factory defaults'
    );
    setState({ ...fresh, auditEvents: [evt, ...fresh.auditEvents] });
  }, [makeAuditEvent]);

  const addFlight = useCallback(
    (flight: Flight) => {
      setState((prev) => {
        const evt = makeAuditEvent(
          currentUser,
          'Survey Updated',
          flight.id,
          `Added scheduled flight ${flight.flightNumber} (${flight.routeCode}, aircraft ${flight.actualAircraftType || flight.aircraftType})`,
          flight.surveyId
        );
        return {
          ...prev,
          flights: [flight, ...prev.flights],
          auditEvents: [evt, ...prev.auditEvents],
        };
      });
    },
    [currentUser, makeAuditEvent]
  );

  const registerSmartStation = useCallback(
    (station: SmartStation) => {
      setState((prev) => {
        const nowIso = new Date().toISOString();
        const evt = makeAuditEvent(
          currentUser,
          'Station Registered',
          station.stationId,
          `Registered Smart Station ${station.stationId} at ${station.airport} Gate ${station.boardingGate} (linked device ${station.deviceId})`,
          station.currentSurveyId
        );
        const log: StationIngestionLog = {
          id: `LOG-${Date.now()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
          timestamp: nowIso,
          stationId: station.stationId,
          endpoint: '/api/v1/stations/register',
          method: 'POST',
          idempotencyKey: `REG-${station.stationId}-${Date.now()}`,
          httpStatus: 201,
          outcome: 'Accepted',
          message: `Station ${station.stationId} registered (${station.operatingMode} mode).`,
          simulated: station.simulated,
        };
        return {
          ...prev,
          smartStations: [station, ...prev.smartStations],
          stationIngestionLogs: [log, ...prev.stationIngestionLogs].slice(0, 250),
          auditEvents: [evt, ...prev.auditEvents],
        };
      });
    },
    [currentUser, makeAuditEvent]
  );

  const updateSmartStation = useCallback(
    (
      stationId: string,
      updates: Partial<SmartStation>,
      auditSummary?: string
    ): { ok: boolean; error?: string } => {
      if (updates.operatingMode === 'REAL_HARDWARE') {
        const readiness = evaluateRealHardwareReadiness(
          state.stationIntegrationSettings,
          serverReadiness
        );
        if (!readiness.allowed) {
          return {
            ok: false,
            error: `Cannot switch ${stationId} to REAL_HARDWARE mode: ${readiness.missingRequirements.join(' ')}`,
          };
        }
      }

      setState((prev) => {
        const existing = prev.smartStations.find((s) => s.stationId === stationId);
        if (!existing) return prev;
        const nextStation: SmartStation = {
          ...existing,
          ...updates,
          simulated: (updates.operatingMode || existing.operatingMode) === 'SIMULATOR',
        };
        const evt = makeAuditEvent(
          currentUser,
          'Station Updated',
          stationId,
          auditSummary ||
            `Updated configuration for Smart Station ${stationId} (status: ${nextStation.operationalStatus}, survey: ${nextStation.currentSurveyId || 'unassigned'})`,
          nextStation.currentSurveyId
        );
        return {
          ...prev,
          smartStations: prev.smartStations.map((s) => (s.stationId === stationId ? nextStation : s)),
          auditEvents: [evt, ...prev.auditEvents],
        };
      });
      return { ok: true };
    },
    [currentUser, makeAuditEvent, serverReadiness, state.stationIntegrationSettings]
  );

  const sendStationHeartbeat = useCallback(
    (stationId: string, telemetry: Partial<SmartStation> = {}) => {
      const nowIso = new Date().toISOString();
      setState((prev) => {
        const existing = prev.smartStations.find((s) => s.stationId === stationId);
        if (!existing) return prev;
        const updated: SmartStation = {
          ...existing,
          ...telemetry,
          lastHeartbeat: nowIso,
        };
        const log: StationIngestionLog = {
          id: `LOG-${Date.now()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
          timestamp: nowIso,
          stationId,
          endpoint: '/api/v1/stations/heartbeat',
          method: 'POST',
          idempotencyKey: `HB-${stationId}-${Date.now()}`,
          httpStatus: 200,
          outcome: 'Heartbeat',
          message: `Heartbeat (${updated.connectivityStatus} / ${updated.operationalStatus}); zero offset ${updated.zeroOffsetKg.toFixed(2)} kg.`,
          simulated: updated.simulated,
        };
        return {
          ...prev,
          smartStations: prev.smartStations.map((s) => (s.stationId === stationId ? updated : s)),
          stationIngestionLogs: [log, ...prev.stationIngestionLogs].slice(0, 250),
        };
      });
      broadcastStationSyncEvent({ type: 'HEARTBEAT', stationId, timestamp: nowIso });
    },
    []
  );

  const ingestStationMeasurement = useCallback(
    (params: {
      measurement: PassengerMeasurement;
      idempotencyKey: string;
      stationId: string;
      stability: StabilityEvaluationResult;
      forceOffline?: boolean;
    }): IngestMeasurementResult => {
      const station =
        state.smartStations.find((s) => s.stationId === params.stationId) || state.smartStations[0];
      const device = state.devices.find((d) => d.deviceId === station?.deviceId);
      const flight = state.flights.find(
        (f) => f.id === (params.measurement.flightId || station?.currentFlightId)
      );
      const survey = state.surveys.find((s) => s.id === params.measurement.surveyId);

      const res = processStationMeasurementIngestion({
        measurement: params.measurement,
        idempotencyKey: params.idempotencyKey,
        station,
        device,
        calibrationRecords: state.calibrationRecords,
        stability: params.stability,
        flight,
        survey,
        thresholds: state.settings.qualityThresholds,
        existingMeasurements: state.passengerMeasurements,
        existingQueue: state.stationQueue,
        existingLogs: state.stationIngestionLogs,
        forceOffline: params.forceOffline,
      });

      const nowIso = new Date().toISOString();
      setState((prev) => {
        const nextPax = res.acceptedMeasurement
          ? [res.acceptedMeasurement, ...prev.passengerMeasurements]
          : prev.passengerMeasurements;

        const nextQueue = res.queuedRecord
          ? [res.queuedRecord, ...prev.stationQueue]
          : prev.stationQueue;

        const nextEvents = res.acceptedMeasurement
          ? applySamplingOutcomeToEvents(prev.stationSamplingEvents, {
              surveyId: res.acceptedMeasurement.surveyId,
              flightId: res.acceptedMeasurement.flightId || station.currentFlightId,
              stationId: station.stationId,
              selectionMethod: station.samplingRule.method,
              outcome: 'measured',
              timestamp: nowIso,
            })
          : prev.stationSamplingEvents;

        const auditAction: AuditEvent['actionType'] =
          res.outcome === 'Accepted'
            ? 'Station Synced'
            : res.outcome === 'Rejected' || res.outcome === 'Duplicate'
            ? 'Station Rejected'
            : 'Station Updated';

        const evt = makeAuditEvent(
          currentUser,
          auditAction,
          params.measurement.id,
          res.message,
          params.measurement.surveyId
        );

        const nextStations = prev.smartStations.map((s) => {
          if (s.stationId !== station.stationId) return s;
          if (res.outcome === 'Accepted' || res.outcome === 'Offline-Queued') {
            return {
              ...s,
              lastSuccessfulSync: res.outcome === 'Accepted' ? nowIso : s.lastSuccessfulSync,
              lastHeartbeat: nowIso,
              lastError: null,
              operationalStatus:
                s.connectivityStatus === 'Offline'
                  ? ('OFFLINE' as const)
                  : ('WAITING FOR PASSENGER' as const),
            };
          }
          if (res.outcome === 'Rejected') {
            return {
              ...s,
              lastError: res.rejectionReasons[0] || res.message,
            };
          }
          return s;
        });

        return {
          ...prev,
          passengerMeasurements: nextPax,
          stationQueue: nextQueue,
          stationSamplingEvents: nextEvents,
          stationIngestionLogs: [res.logEntry, ...prev.stationIngestionLogs].slice(0, 250),
          smartStations: nextStations,
          auditEvents: [evt, ...prev.auditEvents],
        };
      });

      if (res.outcome === 'Accepted') {
        broadcastStationSyncEvent({
          type: 'MEASUREMENT_SYNCED',
          stationId: station.stationId,
          timestamp: nowIso,
        });
      }

      return res;
    },
    [
      currentUser,
      makeAuditEvent,
      state.calibrationRecords,
      state.devices,
      state.flights,
      state.passengerMeasurements,
      state.settings.qualityThresholds,
      state.smartStations,
      state.stationIngestionLogs,
      state.stationQueue,
      state.surveys,
    ]
  );

  const syncStationQueue = useCallback(
    (stationId?: string) => {
      const nowIso = new Date().toISOString();
      const targetQueue = state.stationQueue.filter(
        (q) =>
          (!stationId || q.stationId === stationId) &&
          (q.status === 'Pending' || q.status === 'Retrying')
      );

      let accepted = 0;
      let duplicateIgnored = 0;
      let rejected = 0;
      let remainingOffline = 0;

      const acceptedMeasurements: PassengerMeasurement[] = [];
      const newLogs: StationIngestionLog[] = [];
      const updatedQueueMap = new Map<string, StationQueuedRecord>();
      let updatedEvents = [...state.stationSamplingEvents];

      for (const item of targetQueue) {
        const station = state.smartStations.find((s) => s.stationId === item.stationId);
        if (!station || station.connectivityStatus === 'Offline') {
          remainingOffline++;
          const nextAttempts = item.attempts + 1;
          const nextRetryAt = new Date(
            Date.now() + computeExponentialBackoffMs(nextAttempts)
          ).toISOString();
          updatedQueueMap.set(item.idempotencyKey, {
            ...item,
            attempts: nextAttempts,
            nextRetryAt,
            status: 'Retrying',
            lastError: 'Station still offline — backoff scheduled.',
          });
          continue;
        }

        const device = state.devices.find((d) => d.deviceId === station.deviceId);
        const flight = state.flights.find((f) => f.id === item.flightId);
        const survey = state.surveys.find((s) => s.id === item.surveyId);
        const syntheticStability: StabilityEvaluationResult = {
          stable: true,
          status: 'Stable',
          reason: 'Previously verified stable capture from offline queue.',
          measuredMassKg: item.payload.measuredMassKg,
          spreadKg: 0.08,
          slopeKgPerSec: 0.01,
          elapsedMs: station.stabilityConfig.windowMs,
          sampleCount: 22,
          cornerLoadsKg: [
            item.payload.measuredMassKg * 0.25,
            item.payload.measuredMassKg * 0.25,
            item.payload.measuredMassKg * 0.25,
            item.payload.measuredMassKg * 0.25,
          ],
          bagOverhang: false,
          overload: false,
          zeroDriftError: false,
          sensorDisconnected: false,
        };

        const res = processStationMeasurementIngestion({
          measurement: item.payload,
          idempotencyKey: item.idempotencyKey,
          station,
          device,
          calibrationRecords: state.calibrationRecords,
          stability: syntheticStability,
          flight,
          survey,
          thresholds: state.settings.qualityThresholds,
          existingMeasurements: [...acceptedMeasurements, ...state.passengerMeasurements],
          existingQueue: [],
          existingLogs: [...newLogs, ...state.stationIngestionLogs],
          forceOffline: false,
        });

        newLogs.unshift(res.logEntry);

        if (res.outcome === 'Accepted' && res.acceptedMeasurement) {
          accepted++;
          acceptedMeasurements.unshift({
            ...res.acceptedMeasurement,
            synchronisationStatus: 'Synced',
          });
          updatedQueueMap.set(item.idempotencyKey, {
            ...item,
            attempts: item.attempts + 1,
            status: 'Synced',
            lastError: null,
          });
          updatedEvents = applySamplingOutcomeToEvents(updatedEvents, {
            surveyId: item.surveyId,
            flightId: item.flightId,
            stationId: item.stationId,
            selectionMethod: station.samplingRule.method,
            outcome: 'measured',
            timestamp: nowIso,
          });
        } else if (res.outcome === 'Duplicate') {
          duplicateIgnored++;
          updatedQueueMap.set(item.idempotencyKey, {
            ...item,
            attempts: item.attempts + 1,
            status: 'Duplicate-Ignored',
            lastError: res.message,
          });
        } else {
          rejected++;
          updatedQueueMap.set(item.idempotencyKey, {
            ...item,
            attempts: item.attempts + 1,
            status: 'Rejected',
            lastError: res.rejectionReasons[0] || res.message,
          });
        }
      }

      if (targetQueue.length > 0) {
        setState((prev) => {
          const evt = makeAuditEvent(
            currentUser,
            'Station Synced',
            stationId || 'all-stations',
            `Batch queue flush (${stationId || 'all stations'}): ${accepted} accepted, ${duplicateIgnored} duplicate ignored, ${rejected} rejected, ${remainingOffline} still offline.`
          );
          return {
            ...prev,
            passengerMeasurements: [...acceptedMeasurements, ...prev.passengerMeasurements],
            stationQueue: prev.stationQueue.map(
              (q) => updatedQueueMap.get(q.idempotencyKey) || q
            ),
            stationSamplingEvents: updatedEvents,
            stationIngestionLogs: [...newLogs, ...prev.stationIngestionLogs].slice(0, 250),
            smartStations: prev.smartStations.map((s) =>
              (!stationId || s.stationId === stationId) && accepted > 0
                ? {
                    ...s,
                    lastSuccessfulSync: nowIso,
                    lastHeartbeat: nowIso,
                    operationalStatus:
                      s.maintenanceStatus !== 'Operational'
                        ? ('MAINTENANCE' as const)
                        : s.connectivityStatus === 'Offline'
                        ? ('OFFLINE' as const)
                        : ('WAITING FOR PASSENGER' as const),
                  }
                : s
            ),
            auditEvents: [evt, ...prev.auditEvents],
          };
        });
        broadcastStationSyncEvent({
          type: 'QUEUE_FLUSHED',
          stationId: stationId || 'all',
          timestamp: nowIso,
        });
      }

      return { accepted, duplicateIgnored, rejected, remainingOffline };
    },
    [
      currentUser,
      makeAuditEvent,
      state.calibrationRecords,
      state.devices,
      state.flights,
      state.passengerMeasurements,
      state.settings.qualityThresholds,
      state.smartStations,
      state.stationIngestionLogs,
      state.stationQueue,
      state.stationSamplingEvents,
      state.surveys,
    ]
  );

  const recordStationSamplingOutcome = useCallback(
    (params: {
      surveyId: string;
      flightId: string;
      stationId: string;
      selectionMethod: StationSamplingRule['method'];
      outcome: 'measured' | 'declined' | 'unavailable' | 'excluded' | 'not_selected';
    }) => {
      setState((prev) => ({
        ...prev,
        stationSamplingEvents: applySamplingOutcomeToEvents(prev.stationSamplingEvents, params),
      }));
    },
    []
  );

  const runStationDiagnostics = useCallback(
    (stationId: string) => {
      const station = state.smartStations.find((s) => s.stationId === stationId);
      if (!station) {
        return { ok: false, summary: 'Station not found.', issues: ['Unknown station ID'] };
      }
      const device = state.devices.find((d) => d.deviceId === station.deviceId);
      const todayStr = new Date().toISOString().slice(0, 10);
      const issues: string[] = [];
      if (!station.sensorConnected) issues.push('Load-cell bridge sensor disconnected.');
      if (!station.scannerConnected) issues.push('2D BCBP optical scanner offline.');
      if (!station.cpuHealthy) issues.push('Station edge controller CPU fault.');
      if (Math.abs(station.zeroOffsetKg) > station.stabilityConfig.zeroToleranceKg) {
        issues.push(`Zero offset ${station.zeroOffsetKg.toFixed(2)} kg exceeds tolerance.`);
      }
      if (!device) {
        issues.push(`Linked MeasurementDevice '${station.deviceId}' is missing from registry.`);
      } else {
        if (!device.calibrationCertRef) {
          issues.push(`Calibration certificate missing for ${device.deviceId}.`);
        }
        if (device.calibrationExpiryDate && todayStr > device.calibrationExpiryDate) {
          issues.push(`Calibration expired on ${device.calibrationExpiryDate} for ${device.deviceId}.`);
        }
      }

      const ok = issues.length === 0;
      const summary = ok
        ? `Self-test PASSED on ${stationId}: 4-cell load bridge, 2D BCBP scanner, and calibration verified.`
        : `Self-test detected ${issues.length} issue(s) on ${stationId}: ${issues.join(' ')}`;

      const nowIso = new Date().toISOString();
      setState((prev) => {
        const evt = makeAuditEvent(
          currentUser,
          'Station Diagnostics',
          stationId,
          summary,
          station.currentSurveyId
        );
        const log: StationIngestionLog = {
          id: `LOG-${Date.now()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
          timestamp: nowIso,
          stationId,
          endpoint: '/api/v1/stations/diagnostics',
          method: 'POST',
          idempotencyKey: `DIAG-${stationId}-${Date.now()}`,
          httpStatus: 201,
          outcome: ok ? 'Accepted' : 'Error',
          message: summary,
          simulated: station.simulated,
        };
        return {
          ...prev,
          smartStations: prev.smartStations.map((s) =>
            s.stationId === stationId
              ? {
                  ...s,
                  lastHeartbeat: nowIso,
                  lastError: ok ? null : issues[0],
                  operationalStatus: !ok && s.maintenanceStatus === 'Operational' ? 'ERROR' : s.operationalStatus,
                }
              : s
          ),
          stationIngestionLogs: [log, ...prev.stationIngestionLogs].slice(0, 250),
          auditEvents: [evt, ...prev.auditEvents],
        };
      });

      return { ok, summary, issues };
    },
    [currentUser, makeAuditEvent, state.devices, state.smartStations]
  );

  const updateStationIntegrationSettings = useCallback(
    (settings: StationIntegrationSettings) => {
      const readinessCheck = evaluateRealHardwareReadiness(settings, serverReadiness);
      const safeMode =
        settings.defaultOperatingMode === 'REAL_HARDWARE' && !readinessCheck.allowed
          ? 'SIMULATOR'
          : settings.defaultOperatingMode;
      const serverApiKeyConfigured = Boolean(
        serverReadiness &&
          (serverReadiness.inbound.configured || serverReadiness.outbound.apiKeyConfigured)
      );
      const nextSettings: StationIntegrationSettings = {
        ...settings,
        defaultOperatingMode: safeMode,
        apiKeyConfigured: serverReadiness ? serverApiKeyConfigured : false,
        backendBaseUrl: serverReadiness?.outbound.baseUrlOrigin || '',
      };

      setState((prev) => {
        const evt = makeAuditEvent(
          currentUser,
          'Settings Updated',
          'station-integration',
          `Updated Smart Station integration settings (mode: ${nextSettings.defaultOperatingMode}, retention: ${nextSettings.retentionDays}d, protocol: ${nextSettings.airlineProtocolName})`
        );
        return {
          ...prev,
          stationIntegrationSettings: nextSettings,
          auditEvents: [evt, ...prev.auditEvents],
        };
      });
    },
    [currentUser, makeAuditEvent, serverReadiness]
  );

  const applyGatewayEvent = useCallback((event: GatewayTelemetryEvent) => {
    if (processedGatewaySeqsRef.current.has(event.seq)) return;
    processedGatewaySeqsRef.current.add(event.seq);
    if (event.seq > lastGatewaySeqRef.current) {
      lastGatewaySeqRef.current = event.seq;
    }
    if (processedGatewaySeqsRef.current.size > 1000) {
      const first = processedGatewaySeqsRef.current.values().next().value;
      if (first !== undefined) processedGatewaySeqsRef.current.delete(first);
    }

    const nowIso = event.receivedAt || new Date().toISOString();

    if (event.kind === 'heartbeat') {
      const p = event.payload;
      setState((prev) => {
        const idx = prev.smartStations.findIndex((s) => s.stationId === event.stationId);
        const log: StationIngestionLog = {
          id: `LOG-GW-${event.seq}-${Date.now().toString(36)}`,
          timestamp: nowIso,
          stationId: event.stationId,
          endpoint: '/api/v1/stations/heartbeat',
          method: 'POST',
          idempotencyKey: `GW-HB-${event.seq}`,
          httpStatus: 200,
          outcome: 'Heartbeat',
          message: `Hardware heartbeat received (${String(p.operationalStatus || 'ONLINE')})${
            typeof p.zeroOffsetKg === 'number' ? `; zero offset ${p.zeroOffsetKg.toFixed(2)} kg.` : '.'
          }`,
          simulated: false,
        };
        if (idx === -1) {
          return {
            ...prev,
            stationIngestionLogs: [log, ...prev.stationIngestionLogs].slice(0, 250),
          };
        }
        const updatedStations = prev.smartStations.map((s) =>
          s.stationId === event.stationId
            ? {
                ...s,
                connectivityStatus: 'Online' as const,
                sensorConnected: typeof p.sensorConnected === 'boolean' ? p.sensorConnected : s.sensorConnected,
                scannerConnected: typeof p.scannerConnected === 'boolean' ? p.scannerConnected : s.scannerConnected,
                cpuHealthy: typeof p.cpuHealthy === 'boolean' ? p.cpuHealthy : s.cpuHealthy,
                zeroOffsetKg: typeof p.zeroOffsetKg === 'number' ? p.zeroOffsetKg : s.zeroOffsetKg,
                lastHeartbeat: nowIso,
              }
            : s
        );
        return {
          ...prev,
          smartStations: updatedStations,
          stationIngestionLogs: [log, ...prev.stationIngestionLogs].slice(0, 250),
        };
      });
      broadcastStationSyncEvent({ type: 'HEARTBEAT', stationId: event.stationId, timestamp: nowIso });
      return;
    }

    if (event.kind === 'measurement') {
      const m = event.payload as unknown as SanitisedInboundMeasurement;
      setState((prev) => {
        const foundStation = prev.smartStations.find((s) => s.stationId === m.stationId);
        if (!foundStation) {
          const log: StationIngestionLog = {
            id: `LOG-GW-${event.seq}-${Date.now().toString(36)}`,
            timestamp: nowIso,
            stationId: m.stationId,
            endpoint: '/api/v1/stations/measurements',
            method: 'POST',
            idempotencyKey: m.idempotencyKey,
            measurementId: m.measurementId,
            httpStatus: 422,
            outcome: 'Rejected',
            message: `Hardware measurement ${m.measurementId} received from unregistered station "${m.stationId}". Register the station first.`,
            simulated: false,
          };
          return {
            ...prev,
            stationIngestionLogs: [log, ...prev.stationIngestionLogs].slice(0, 250),
          };
        }

        const surveyId = m.surveyId || foundStation.currentSurveyId;
        const survey = prev.surveys.find((sv) => sv.id === surveyId);
        const flight =
          prev.flights.find((f) => f.id === (m.flightId || foundStation.currentFlightId)) ||
          prev.flights.find((f) => f.surveyId === surveyId && f.flightNumber === m.flightNumber);
        const device = prev.devices.find((d) => d.deviceId === (m.deviceId || foundStation.deviceId));
        const route = survey?.routes[0];

        const overload = m.combinedMassKg > foundStation.stabilityConfig.overloadKg;
        const hardwareStability: StabilityEvaluationResult = {
          stable: !overload && m.combinedMassKg > 0,
          status: overload ? 'Fault' : 'Stable',
          reason: overload
            ? `Hardware reading ${m.combinedMassKg.toFixed(2)} kg exceeds station overload limit (${foundStation.stabilityConfig.overloadKg} kg).`
            : 'Stabilised reading reported by authenticated hardware gateway.',
          measuredMassKg: m.combinedMassKg,
          spreadKg: 0,
          slopeKgPerSec: 0,
          elapsedMs: foundStation.stabilityConfig.windowMs,
          sampleCount: Math.max(
            1,
            Math.round(
              (foundStation.stabilityConfig.windowMs / 1000) *
                foundStation.stabilityConfig.samplingRateHz
            )
          ),
          cornerLoadsKg: [
            m.combinedMassKg * 0.25,
            m.combinedMassKg * 0.25,
            m.combinedMassKg * 0.25,
            m.combinedMassKg * 0.25,
          ],
          bagOverhang: false,
          overload,
          zeroDriftError:
            Math.abs(foundStation.zeroOffsetKg) > foundStation.stabilityConfig.zeroToleranceKg,
          sensorDisconnected: !foundStation.sensorConnected,
        };

        const measurement: PassengerMeasurement = {
          id: m.measurementId,
          surveyId,
          flightId: flight?.id || m.flightId,
          stationId: foundStation.stationId,
          sessionId: m.sessionId,
          date: flight?.flightDate || flight?.date || survey?.startDate || m.capturedAt.slice(0, 10),
          time: m.capturedAt.slice(11, 16),
          flightNumber: flight?.flightNumber || m.flightNumber || 'UNASSIGNED',
          originAirport: flight?.originAirport || route?.originAirport || foundStation.airport,
          destinationAirport: flight?.destinationAirport || route?.destinationAirport || 'UNK',
          routeCode: flight?.routeCode || route?.routeCode || `${foundStation.airport}-UNK`,
          direction: flight?.direction || 'Outbound',
          season: flight?.season || survey?.operatingSeason || 'Winter',
          aircraftType:
            flight?.actualAircraftType || flight?.aircraftType || survey?.aircraftType || 'Unknown',
          passengerCategory: m.passengerCategory,
          measuredMassKg: m.combinedMassKg,
          originalMassKg: m.originalMass,
          combinedMassKg: m.combinedMassKg,
          unit: m.unit,
          personalBelongingsIncluded: m.personalBelongingsIncluded,
          handBaggageIncluded: m.handBaggageIncluded,
          inclusionSource:
            m.personalBelongingsIncluded === 'Unknown' || m.handBaggageIncluded === 'Unknown'
              ? 'legacy-unverified'
              : 'explicit',
          deviceId: device?.deviceId || m.deviceId || foundStation.deviceId,
          operatorId: foundStation.stationId,
          measurementLocation: `${foundStation.airport} Gate ${foundStation.boardingGate}`,
          calibrationStatus: 'Unverified',
          notes:
            m.notes ||
            `Ingested via authenticated ${event.source === 'upstream_api' ? 'upstream API' : 'inbound hardware gateway'}.`,
          qualityStatus: 'Valid',
          isFlagged: false,
          isExcluded: false,
          correctionHistory: [],
          createdAt: nowIso,
          measurementTimestamp: m.capturedAt,
          captureSource: 'smart-station-hardware',
          sensorStatus: overload ? 'Overload' : 'Connected',
          stabilityStatus: overload ? 'Unstable' : 'Stable',
          samplingStatus: 'Selected',
          hardwareVersion: m.hardwareVersion || foundStation.hardwareVersion,
          firmwareVersion: m.firmwareVersion || foundStation.firmwareVersion,
          softwareVersion: foundStation.softwareVersion,
        };

        const hwStationView: SmartStation = {
          ...foundStation,
          operatingMode: 'REAL_HARDWARE',
          simulated: false,
          connectivityStatus: 'Online',
        };

        const res = processStationMeasurementIngestion({
          measurement,
          idempotencyKey: m.idempotencyKey,
          station: hwStationView,
          device,
          calibrationRecords: prev.calibrationRecords,
          stability: hardwareStability,
          flight,
          survey,
          thresholds: prev.settings.qualityThresholds,
          existingMeasurements: prev.passengerMeasurements,
          existingQueue: prev.stationQueue,
          existingLogs: prev.stationIngestionLogs,
          forceOffline: false,
        });

        const nextPax = res.acceptedMeasurement
          ? [res.acceptedMeasurement, ...prev.passengerMeasurements]
          : prev.passengerMeasurements;

        const nextEvents = res.acceptedMeasurement
          ? applySamplingOutcomeToEvents(prev.stationSamplingEvents, {
              surveyId: res.acceptedMeasurement.surveyId,
              flightId: res.acceptedMeasurement.flightId || foundStation.currentFlightId,
              stationId: foundStation.stationId,
              selectionMethod: foundStation.samplingRule.method,
              outcome: 'measured',
              timestamp: nowIso,
            })
          : prev.stationSamplingEvents;

        const evt: AuditEvent = {
          id: `AUD-GW-${event.seq}-${Date.now().toString(36)}`,
          timestamp: nowIso,
          userId: foundStation.stationId,
          userName: `Gateway (${foundStation.stationId})`,
          userRole: 'Data Collector',
          surveyId: surveyId || undefined,
          actionType:
            res.outcome === 'Accepted'
              ? 'Station Synced'
              : res.outcome === 'Rejected' || res.outcome === 'Duplicate'
              ? 'Station Rejected'
              : 'Station Updated',
          entityId: measurement.id,
          summary: res.message,
        };

        return {
          ...prev,
          passengerMeasurements: nextPax,
          stationSamplingEvents: nextEvents,
          stationIngestionLogs: [{ ...res.logEntry, simulated: false }, ...prev.stationIngestionLogs].slice(
            0,
            250
          ),
          smartStations: prev.smartStations.map((s) =>
            s.stationId === foundStation.stationId
              ? {
                  ...s,
                  lastHeartbeat: nowIso,
                  lastSuccessfulSync: res.outcome === 'Accepted' ? nowIso : s.lastSuccessfulSync,
                  lastError: res.outcome === 'Rejected' ? res.rejectionReasons[0] || res.message : null,
                }
              : s
          ),
          auditEvents: [evt, ...prev.auditEvents],
        };
      });
      broadcastStationSyncEvent({
        type: 'MEASUREMENT_SYNCED',
        stationId: event.stationId,
        timestamp: nowIso,
      });
      return;
    }

    if (event.kind === 'register' || event.kind === 'diagnostics') {
      setState((prev) => {
        const log: StationIngestionLog = {
          id: `LOG-GW-${event.seq}-${Date.now().toString(36)}`,
          timestamp: nowIso,
          stationId: event.stationId,
          endpoint:
            event.kind === 'register'
              ? '/api/v1/stations/register'
              : '/api/v1/stations/diagnostics',
          method: 'POST',
          idempotencyKey: `GW-${event.kind.toUpperCase()}-${event.seq}`,
          httpStatus: 201,
          outcome: 'Accepted',
          message:
            event.kind === 'register'
              ? `Hardware station ${event.stationId} registered over /api/v1.`
              : `Hardware diagnostics report received for ${event.stationId}.`,
          simulated: false,
        };
        return {
          ...prev,
          stationIngestionLogs: [log, ...prev.stationIngestionLogs].slice(0, 250),
        };
      });
    }
  }, []);

  const refreshServerReadiness = useCallback(async (): Promise<ServerReadinessReport | null> => {
    setServerReadinessLoading(true);
    try {
      const report = await fetchServerReadiness();
      setServerReadiness(report);
      setServerReadinessError(null);
      return report;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to reach server readiness endpoint.';
      setServerReadinessError(msg);
      return null;
    } finally {
      setServerReadinessLoading(false);
    }
  }, []);

  const verifyStationBackend = useCallback(async (): Promise<ServerReadinessReport | null> => {
    setVerifyingEndpoints(true);
    try {
      const report = await verifyServerEndpoints(selectedOrganisationId);
      setServerReadiness(report);
      setServerReadinessError(null);
      setState((prev) => {
        const evt = makeAuditEvent(
          currentUser,
          'Settings Updated',
          'station-gateway',
          `Verified Smart Station backend readiness: topology=${report.activeTopology}, ready=${report.readyForHardwareIngestion}, inbound=${report.inbound.configured}, outboundProbe=${report.outbound.probe.status}.`
        );
        return { ...prev, auditEvents: [evt, ...prev.auditEvents] };
      });
      return report;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Endpoint verification failed.';
      setServerReadinessError(msg);
      return null;
    } finally {
      setVerifyingEndpoints(false);
    }
  }, [currentUser, makeAuditEvent, selectedOrganisationId]);

  const pullUpstreamHardwareTelemetry = useCallback(async (): Promise<UpstreamPullResult | null> => {
    setPullingUpstream(true);
    try {
      const result = await pullUpstreamStationTelemetry(selectedOrganisationId);
      const { events } = await fetchGatewayEvents(
        lastGatewaySeqRef.current,
        selectedOrganisationId
      );
      for (const ev of events) {
        applyGatewayEvent(ev);
      }
      await refreshServerReadiness();
      return result;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Upstream telemetry pull failed.';
      setServerReadinessError(msg);
      return null;
    } finally {
      setPullingUpstream(false);
    }
  }, [applyGatewayEvent, refreshServerReadiness, selectedOrganisationId]);

  useEffect(() => {
    void refreshServerReadiness();
  }, [refreshServerReadiness]);

  // Keep SSE stream connected only when server hardware ingestion is actively configured
  // and (when Supabase is configured) an authenticated user has selected an organisation
  useEffect(() => {
    if (!serverReadiness?.inbound.configured) return;
    if (supabaseConfigured && (!authUser || !selectedOrganisationId)) return;
    const es = createGatewayEventSource(lastGatewaySeqRef.current, selectedOrganisationId);
    if (!es) return;
    const onTelemetry = (msg: MessageEvent) => {
      try {
        const parsed = JSON.parse(String(msg.data)) as GatewayTelemetryEvent;
        if (parsed && typeof parsed.seq === 'number') {
          applyGatewayEvent(parsed);
        }
      } catch {
        // Ignore malformed SSE frames
      }
    };
    es.addEventListener('telemetry', onTelemetry as EventListener);
    return () => {
      es.removeEventListener('telemetry', onTelemetry as EventListener);
      es.close();
    };
  }, [
    applyGatewayEvent,
    serverReadiness?.inbound.configured,
    supabaseConfigured,
    authUser,
    selectedOrganisationId,
  ]);

  const purgeExpiredStationData = useCallback(
    (retentionDaysOverride?: number) => {
      const days = retentionDaysOverride ?? state.stationIntegrationSettings.retentionDays;
      const cutoffMs = Date.now() - Math.max(1, days) * 24 * 60 * 60 * 1000;
      const expiredLogs = state.stationIngestionLogs.filter(
        (l) => Date.parse(l.timestamp) < cutoffMs
      ).length;
      const expiredQueue = state.stationQueue.filter(
        (q) => q.status !== 'Pending' && q.status !== 'Retrying' && Date.parse(q.queuedAt) < cutoffMs
      ).length;

      setState((prev) => {
        const evt = makeAuditEvent(
          currentUser,
          'Station Data Purged',
          'station-retention',
          `Purged ${expiredLogs} telemetry log(s) and ${expiredQueue} completed queue record(s) older than ${days} day(s). Survey statistical baselines preserved.`
        );
        return {
          ...prev,
          stationIngestionLogs: prev.stationIngestionLogs.filter(
            (l) => Date.parse(l.timestamp) >= cutoffMs
          ),
          stationQueue: prev.stationQueue.filter(
            (q) => q.status === 'Pending' || q.status === 'Retrying' || Date.parse(q.queuedAt) >= cutoffMs
          ),
          auditEvents: [evt, ...prev.auditEvents],
        };
      });

      return { purgedLogs: expiredLogs, purgedQueue: expiredQueue };
    },
    [
      currentUser,
      makeAuditEvent,
      state.stationIngestionLogs,
      state.stationIntegrationSettings.retentionDays,
      state.stationQueue,
    ]
  );

  return (
    <AppContext.Provider
      value={{
        state,
        currentUser,
        permissions,
        activeSurvey,
        qualityBySurvey,
        eligibilityBySurvey,
        setActiveSurveyId,
        setCurrentUserId,
        createSurvey,
        updateSurvey,
        duplicateSurvey,
        archiveSurvey,
        deleteSurvey,
        setSurveyStatus,
        saveSamplingPlan,
        addPassengerMeasurement,
        importPassengerMeasurements,
        editPassengerMeasurement,
        toggleFlagMeasurement,
        toggleExcludeMeasurement,
        addBaggageMeasurement,
        setIssueReviewStatus,
        setRepresentativenessReview,
        updateChecklistItem,
        addChecklistDocument,
        syncChecklistFromEvidence,
        addGeneratedReport,
        updateOrganisation,
        updateSettings,
        updateUserRole,
        addUser,
        addDevice,
        exportWorkspaceBackup,
        importWorkspaceBackup,
        resetDemoWorkspace,
        addFlight,
        registerSmartStation,
        updateSmartStation,
        sendStationHeartbeat,
        ingestStationMeasurement,
        syncStationQueue,
        recordStationSamplingOutcome,
        runStationDiagnostics,
        updateStationIntegrationSettings,
        purgeExpiredStationData,
        serverReadiness,
        serverReadinessLoading,
        serverReadinessError,
        verifyingEndpoints,
        pullingUpstream,
        refreshServerReadiness,
        verifyStationBackend,
        pullUpstreamHardwareTelemetry,
        storageMode,
        workspaceViewState,
        hasUnsavedCloudChanges,
        canInitializeEmptyWorkspace,
        supabaseConfigured,
        authUser,
        authOrganisations,
        selectedOrganisationId,
        cloudSyncState,
        cloudRevision,
        cloudLastSavedAt,
        cloudError,
        conflictMessage,
        signIn,
        signOut,
        selectOrganisation,
        initializeCloudWorkspace,
        reloadCloudWorkspace,
        saveCloudWorkspace,
        migrateLocalWorkspaceToCloud,
      }}
    >
      {children}
    </AppContext.Provider>
  );
};

export function useAppStore(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useAppStore must be used inside AppProvider');
  return ctx;
}
