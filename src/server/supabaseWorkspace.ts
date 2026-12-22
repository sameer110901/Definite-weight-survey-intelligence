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

  // STRICT: Embedded auditEvents immutability applies to ALL roles, INCLUDING Administrator.
  // An Administrator manages organisation resources, but must never rewrite historical audit evidence.
  if (
    existingPayload &&
    typeof existingPayload === 'object' &&
    !preservesExistingById(
      (existingPayload as Record<string, unknown>).auditEvents,
      next.auditEvents,
      true
    )
  ) {
    return {
      allowed: false,
      forbiddenSections: ['auditEvents (mutation/deletion)'],
      error: `Access denied: role '${role}' cannot modify or delete existing audit events.`,
    };
  }

  // Only Administrator and Survey Manager may transition a survey to 'Approved'
  if (role !== 'Administrator' && role !== 'Survey Manager') {
    const prevSurveys = indexById((existingPayload as Record<string, unknown>).surveys);
    const nextSurveys = indexById(next.surveys);
    for (const [id, srv] of nextSurveys.entries()) {
      const prevSrv = prevSurveys.get(id);
      if (srv.status === 'Approved' && (!prevSrv || prevSrv.status !== 'Approved')) {
        return {
          allowed: false,
          forbiddenSections: ['surveys (approval)'],
          error: `Access denied: role '${role}' cannot approve a survey.`,
        };
      }
    }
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

export interface AuthoritativeAuditEvent {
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
  metadata: Record<string, unknown>;
}

export interface DerivedAuditEventInput {
  id: string;
  action: string;
  entityType: string;
  entityId: string;
  surveyId?: string | null;
  summary: string;
  previousValue?: string | null;
  newValue?: string | null;
  correctionOfEventId?: string | null;
  correctionReason?: string | null;
  metadata?: Record<string, unknown>;
}

export interface AuditMigrationStateSummary {
  status: 'not_started' | 'in_progress' | 'completed' | 'failed';
  sourceEventCount: number;
  existingCanonicalMatches: number;
  newlyImportedCount: number;
  unresolvedCount: number;
  completedAt: string | null;
}

export interface AuditEventsPageResult {
  organisationId: string;
  events: AuthoritativeAuditEvent[];
  total: number;
  page: number;
  pageSize: number;
  hasUnmigratedLegacy: boolean;
  unmigratedLegacyCount: number;
  auditMigrationState?: AuditMigrationStateSummary;
}

export interface LegacyAuditMigrationResult {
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

export interface NormalizedParityReport {
  organisationId: string;
  parityStatus: 'PASS' | 'FAIL' | 'INCOMPLETE' | 'REVIEW REQUIRED' | 'DENIED';
  parityPassed: boolean;
  snapshotCounts: {
    surveys: number;
    passengerMeasurements: number;
    baggageMeasurements: number;
    devices: number;
    calibrationRecords: number;
    samplingPlans: number;
  };
  normalizedCounts: {
    surveys: number;
    passengerMeasurements: number;
    baggageMeasurements: number;
    devices: number;
    calibrationRecords: number;
    samplingPlans: number;
  };
  snapshotMassSums: {
    passengerKg: number;
    baggageKg: number;
  };
  normalizedMassSums: {
    passengerKg: number;
    baggageKg: number;
  };
  checksumMatches: {
    surveys: boolean;
    passengerMeasurements: boolean;
    baggageMeasurements: boolean;
  };
  missingOrDuplicateCount: number;
  crossOrgFkViolations: number;
  fkIntegrityViolations: number;
  details: Record<string, unknown>;
}

function makeServerAuditId(seedSuffix: number): string {
  return `AUD-SRV-${Date.now().toString(36).toUpperCase()}-${Math.random()
    .toString(36)
    .slice(2, 7)
    .toUpperCase()}-${seedSuffix}`;
}

function indexById(arr: unknown): Map<string, Record<string, unknown>> {
  const map = new Map<string, Record<string, unknown>>();
  if (!Array.isArray(arr)) return map;
  for (const item of arr) {
    if (item && typeof item === 'object' && typeof (item as { id?: unknown }).id === 'string') {
      map.set((item as { id: string }).id, item as Record<string, unknown>);
    }
  }
  return map;
}

/**
 * Derives authoritative server-verified audit events directly from the validated
 * domain diff between existing and next workspace snapshots. Never trusts
 * browser-supplied actor IDs, actor roles, or timestamps.
 */
export function deriveAuditEventsFromWorkspaceDiff(params: {
  organisationId: string;
  existingPayload: unknown;
  nextPayload: unknown;
  existingAuditEvents?: AuthoritativeAuditEvent[];
  actorRole?: ServerUserRole;
}): DerivedAuditEventInput[] {
  const {
    organisationId,
    existingPayload,
    nextPayload,
    existingAuditEvents = [],
    actorRole,
  } = params;
  const derived: DerivedAuditEventInput[] = [];
  let seq = 1;
  const nextObj = (nextPayload && typeof nextPayload === 'object'
    ? nextPayload
    : {}) as Record<string, unknown>;

  const findLatestEventForEntity = (entityId: string): string | null => {
    const match = existingAuditEvents.find((ev) => ev.entityId === entityId);
    if (match) return match.id;
    const anyOrg = existingAuditEvents[0];
    return anyOrg ? anyOrg.id : `AUD-BASE-${organisationId}`;
  };

  if (!existingPayload || typeof existingPayload !== 'object') {
    const surveys = Array.isArray(nextObj.surveys) ? nextObj.surveys.length : 0;
    const pax = Array.isArray(nextObj.passengerMeasurements)
      ? nextObj.passengerMeasurements.length
      : 0;
    const bags = Array.isArray(nextObj.baggageMeasurements)
      ? nextObj.baggageMeasurements.length
      : 0;
    derived.push({
      id: makeServerAuditId(seq++),
      action: 'Workspace Created',
      entityType: 'workspace',
      entityId: organisationId,
      summary: `Initialised cloud workspace for ${organisationId} (${surveys} survey(s), ${pax} passenger, ${bags} baggage measurement(s)).`,
      newValue: `surveys=${surveys};pax=${pax};bags=${bags}`,
      metadata: { surveys, passengerMeasurements: pax, baggageMeasurements: bags },
    });
    return derived;
  }

  const prevObj = existingPayload as Record<string, unknown>;

  // 1. Surveys created / updated / approved / archived / deleted
  const prevSurveys = indexById(prevObj.surveys);
  const nextSurveys = indexById(nextObj.surveys);
  for (const [id, srv] of nextSurveys.entries()) {
    const oldSrv = prevSurveys.get(id);
    if (!oldSrv) {
      if (srv.status === 'Approved' && actorRole && actorRole !== 'Administrator' && actorRole !== 'Survey Manager') {
        throw new Error(`Access denied: role '${actorRole}' cannot create an already-approved survey.`);
      }
      derived.push({
        id: makeServerAuditId(seq++),
        action: 'Survey Created',
        entityType: 'survey',
        entityId: id,
        surveyId: id,
        summary: `Created survey "${String(srv.name || id)}"`,
        newValue: String(srv.status || 'Planning'),
      });
    } else if (stableJson(oldSrv) !== stableJson(srv)) {
      const approved = oldSrv.status !== 'Approved' && srv.status === 'Approved';
      if (approved && actorRole && actorRole !== 'Administrator' && actorRole !== 'Survey Manager') {
        throw new Error(`Access denied: role '${actorRole}' cannot approve survey '${id}'.`);
      }
      const archived = oldSrv.status !== 'Archived' && srv.status === 'Archived';
      derived.push({
        id: makeServerAuditId(seq++),
        action: approved ? 'Survey Approved' : archived ? 'Survey Archived' : 'Survey Updated',
        entityType: 'survey',
        entityId: id,
        surveyId: id,
        summary: approved
          ? `Approved survey "${String(srv.name || id)}"`
          : archived
          ? `Archived survey "${String(srv.name || id)}"`
          : `Updated survey "${String(srv.name || id)}"`,
        previousValue: String(oldSrv.status || ''),
        newValue: String(srv.status || ''),
      });
    }
  }
  for (const [id, oldSrv] of prevSurveys.entries()) {
    if (!nextSurveys.has(id)) {
      derived.push({
        id: makeServerAuditId(seq++),
        action: 'Survey Deleted',
        entityType: 'survey',
        entityId: id,
        surveyId: id,
        summary: `Deleted survey "${String(oldSrv.name || id)}"`,
        previousValue: String(oldSrv.name || id),
      });
    }
  }

  // 2. Passenger & baggage measurements (added / edited / excluded)
  const prevPax = indexById(prevObj.passengerMeasurements);
  const nextPax = indexById(nextObj.passengerMeasurements);
  const addedPaxIds: string[] = [];
  let addedPaxSurveyId: string | null = null;
  for (const [id, m] of nextPax.entries()) {
    const oldM = prevPax.get(id);
    if (!oldM) {
      addedPaxIds.push(id);
      if (!addedPaxSurveyId && typeof m.surveyId === 'string') addedPaxSurveyId = m.surveyId;
    } else if (stableJson(oldM) !== stableJson(m)) {
      const corrList = Array.isArray(m.correctionHistory) ? m.correctionHistory : [];
      const latestCorr = corrList[corrList.length - 1] as { reason?: string } | undefined;
      const reason =
        (typeof latestCorr?.reason === 'string' && latestCorr.reason.trim()) ||
        (typeof m.exclusionReason === 'string' && m.exclusionReason.trim()) ||
        'Measurement record updated by authorised user';
      derived.push({
        id: makeServerAuditId(seq++),
        action: 'Measurement Corrected',
        entityType: 'passenger_measurement',
        entityId: id,
        surveyId: typeof m.surveyId === 'string' ? m.surveyId : null,
        summary: `Amended passenger measurement ${id}`,
        previousValue: `${String(oldM.measuredMassKg ?? '')} kg (excluded=${Boolean(oldM.isExcluded)})`,
        newValue: `${String(m.measuredMassKg ?? '')} kg (excluded=${Boolean(m.isExcluded)})`,
        correctionOfEventId: findLatestEventForEntity(id),
        correctionReason: reason,
      });
    }
  }
  if (addedPaxIds.length === 1) {
    const rec = nextPax.get(addedPaxIds[0])!;
    derived.push({
      id: makeServerAuditId(seq++),
      action: 'Measurement Added',
      entityType: 'passenger_measurement',
      entityId: addedPaxIds[0],
      surveyId: addedPaxSurveyId,
      summary: `Recorded passenger measurement ${addedPaxIds[0]} (${String(rec.measuredMassKg ?? '')} kg)`,
      newValue: `${String(rec.measuredMassKg ?? '')} kg`,
    });
  } else if (addedPaxIds.length > 1) {
    derived.push({
      id: makeServerAuditId(seq++),
      action: 'Data Imported',
      entityType: 'passenger_measurement_batch',
      entityId: addedPaxSurveyId || organisationId,
      surveyId: addedPaxSurveyId,
      summary: `Appended ${addedPaxIds.length} passenger measurement record(s)`,
      newValue: `count=${addedPaxIds.length}`,
    });
  }

  const prevBag = indexById(prevObj.baggageMeasurements);
  const nextBag = indexById(nextObj.baggageMeasurements);
  let addedBags = 0;
  let bagSurveyId: string | null = null;
  for (const [id, b] of nextBag.entries()) {
    if (!prevBag.has(id)) {
      addedBags += 1;
      if (!bagSurveyId && typeof b.surveyId === 'string') bagSurveyId = b.surveyId;
    } else if (stableJson(prevBag.get(id)) !== stableJson(b)) {
      derived.push({
        id: makeServerAuditId(seq++),
        action: 'Baggage Measurement Corrected',
        entityType: 'baggage_measurement',
        entityId: id,
        surveyId: typeof b.surveyId === 'string' ? b.surveyId : null,
        summary: `Updated checked baggage measurement ${id}`,
        previousValue: String(prevBag.get(id)?.measuredMassKg ?? ''),
        newValue: String(b.measuredMassKg ?? ''),
        correctionOfEventId: findLatestEventForEntity(id),
        correctionReason: 'Checked baggage record amended',
      });
    }
  }
  if (addedBags > 0) {
    derived.push({
      id: makeServerAuditId(seq++),
      action: 'Baggage Measurement Added',
      entityType: 'baggage_measurement',
      entityId: bagSurveyId || organisationId,
      surveyId: bagSurveyId,
      summary: `Recorded ${addedBags} checked baggage measurement(s)`,
      newValue: `count=${addedBags}`,
    });
  }

  // 3. Sampling plans, reports, quality overrides, devices, settings, users, org
  if (stableJson(prevObj.samplingPlans) !== stableJson(nextObj.samplingPlans)) {
    derived.push({
      id: makeServerAuditId(seq++),
      action: 'Sampling Plan Updated',
      entityType: 'sampling_plan',
      entityId: typeof nextObj.activeSurveyId === 'string' ? nextObj.activeSurveyId : organisationId,
      surveyId: typeof nextObj.activeSurveyId === 'string' ? nextObj.activeSurveyId : null,
      summary: 'Updated survey sampling plan parameters',
    });
  }
  if (stableJson(prevObj.reports) !== stableJson(nextObj.reports)) {
    const prevReps = indexById(prevObj.reports);
    const nextReps = indexById(nextObj.reports);
    const newRepIds = Array.from(nextReps.keys()).filter((k) => !prevReps.has(k));
    const repId = newRepIds[0] || organisationId;
    const rep = newRepIds[0] ? nextReps.get(newRepIds[0]) : undefined;
    derived.push({
      id: makeServerAuditId(seq++),
      action: 'Report Archived',
      entityType: 'report',
      entityId: repId,
      surveyId: typeof rep?.surveyId === 'string' ? rep.surveyId : null,
      summary: `Archived evidence package / report ${repId}`,
    });
  }
  if (stableJson(prevObj.issueOverrides) !== stableJson(nextObj.issueOverrides)) {
    derived.push({
      id: makeServerAuditId(seq++),
      action: 'Quality Review Override',
      entityType: 'quality_issue',
      entityId: typeof nextObj.activeSurveyId === 'string' ? nextObj.activeSurveyId : organisationId,
      surveyId: typeof nextObj.activeSurveyId === 'string' ? nextObj.activeSurveyId : null,
      summary: 'Updated data-quality issue review decision',
      correctionOfEventId: findLatestEventForEntity(
        typeof nextObj.activeSurveyId === 'string' ? nextObj.activeSurveyId : organisationId
      ),
      correctionReason: 'Data quality review decision recorded',
    });
  }
  if (
    stableJson(prevObj.devices) !== stableJson(nextObj.devices) ||
    stableJson(prevObj.calibrationRecords) !== stableJson(nextObj.calibrationRecords)
  ) {
    derived.push({
      id: makeServerAuditId(seq++),
      action: 'Equipment Calibration Updated',
      entityType: 'device_calibration',
      entityId: organisationId,
      summary: 'Updated weighing device inventory or calibration certificates',
    });
  }
  if (
    stableJson(prevObj.organisation) !== stableJson(nextObj.organisation) ||
    stableJson(prevObj.users) !== stableJson(nextObj.users) ||
    stableJson(prevObj.settings) !== stableJson(nextObj.settings) ||
    stableJson(prevObj.stationIntegrationSettings) !== stableJson(nextObj.stationIntegrationSettings)
  ) {
    derived.push({
      id: makeServerAuditId(seq++),
      action: 'Organisation Settings Updated',
      entityType: 'settings',
      entityId: organisationId,
      summary: 'Updated organisation profile, user roles, or regulatory configuration',
    });
  }
  if (
    stableJson(prevObj.checklistBySurvey) !== stableJson(nextObj.checklistBySurvey) ||
    stableJson(prevObj.representativenessReviews) !== stableJson(nextObj.representativenessReviews)
  ) {
    derived.push({
      id: makeServerAuditId(seq++),
      action: 'Compliance Review Updated',
      entityType: 'compliance',
      entityId: typeof nextObj.activeSurveyId === 'string' ? nextObj.activeSurveyId : organisationId,
      surveyId: typeof nextObj.activeSurveyId === 'string' ? nextObj.activeSurveyId : null,
      summary: 'Updated compliance checklist or representativeness sign-off',
    });
  }
  if (
    stableJson(prevObj.smartStations) !== stableJson(nextObj.smartStations) ||
    stableJson(prevObj.stationSamplingEvents) !== stableJson(nextObj.stationSamplingEvents) ||
    stableJson(prevObj.stationIngestionLogs) !== stableJson(nextObj.stationIngestionLogs)
  ) {
    derived.push({
      id: makeServerAuditId(seq++),
      action: 'Smart Station Updated',
      entityType: 'smart_station',
      entityId: organisationId,
      summary: 'Updated Smart Station configuration or telemetry ledger',
    });
  }

  if (derived.length === 0) {
    derived.push({
      id: makeServerAuditId(seq++),
      action: 'Workspace Saved',
      entityType: 'workspace',
      entityId: organisationId,
      surveyId: typeof nextObj.activeSurveyId === 'string' ? nextObj.activeSurveyId : null,
      summary: 'Synchronised workspace snapshot state',
    });
  }

  return derived;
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

export type AppEnvironmentKind = 'demo' | 'local' | 'staging' | 'production';

export interface SupabaseServerConfig {
  configured: boolean;
  url: string | null;
  urlValid: boolean;
  urlError: string | null;
  anonKeyConfigured: boolean;
  anonKey: string | null;
  serviceRoleKeyConfigured: boolean;
  serviceRoleKey: string | null;
  publishableKeyConfigured?: boolean;
  secretKeyConfigured?: boolean;
  keyConfiguration?: 'publishable_secret' | 'legacy_jwt' | 'hybrid' | 'none';
  appEnv?: AppEnvironmentKind;
  supabaseProjectRef?: string | null;
  allowedStagingProjectRef?: string | null;
  prohibitedProductionProjectRef?: string | null;
  stagingGuardrailOk?: boolean;
  stagingGuardrailError?: string | null;
}

export function isJwtFormat(token: string | null | undefined): boolean {
  if (!token) return false;
  const trimmed = token.trim();
  return trimmed.startsWith('eyJ') && trimmed.split('.').length === 3;
}

/**
 * Extracts Supabase project ref from SUPABASE_PROJECT_REF or a standard https://<ref>.supabase.co URL.
 */
export function extractSupabaseProjectRef(
  url: string | null,
  explicitRef?: string | undefined
): string | null {
  const cleaned = (explicitRef || '').trim();
  if (cleaned && isConfiguredSecret(cleaned)) return cleaned;
  if (!url) return null;
  try {
    const parsed = new URL(url);
    const match = /^([a-z0-9-]+)\.supabase\.co$/i.exec(parsed.hostname);
    return match ? match[1].toLowerCase() : null;
  } catch {
    return null;
  }
}

/**
 * Builds PostgREST headers for browser-delegated RLS calls using Supabase publishable/anon keys.
 */
export function buildSupabasePublicHeaders(
  config: SupabaseServerConfig,
  userToken?: string
): Record<string, string> {
  const apiKey = config.anonKey || config.serviceRoleKey || '';
  const bearer = userToken || (isJwtFormat(apiKey) ? apiKey : '');
  const headers: Record<string, string> = {
    apikey: apiKey,
    'Content-Type': 'application/json',
  };
  if (bearer) {
    headers.Authorization = `Bearer ${bearer}`;
  }
  return headers;
}

/**
 * Builds official PostgREST/RPC headers for trusted backend privileged operations.
 * - Legacy JWT service_role key (`eyJ...`): sets `apikey` + `Authorization: Bearer <jwt>`.
 * - Modern `sb_secret_*` key (non-JWT): sets `apikey: sb_secret_...` ONLY (omits Bearer JWT per Supabase API-key docs).
 */
export function buildSupabasePrivilegedHeaders(
  config: SupabaseServerConfig
): Record<string, string> {
  const secretKey = config.serviceRoleKey;
  if (!secretKey) {
    throw new Error(
      'Server privileged Supabase key (SUPABASE_SECRET_KEY or SUPABASE_SERVICE_ROLE_KEY) is required for server-only operations.'
    );
  }
  const headers: Record<string, string> = {
    apikey: secretKey,
    'Content-Type': 'application/json',
  };
  if (isJwtFormat(secretKey)) {
    headers.Authorization = `Bearer ${secretKey}`;
  }
  return headers;
}

export function readSupabaseServerConfig(
  env: Record<string, string | undefined> = process.env
): SupabaseServerConfig {
  const rawUrl = (env.SUPABASE_URL || '').trim();
  const publishableRaw = (env.SUPABASE_PUBLISHABLE_KEY || '').trim();
  const legacyAnonRaw = (env.SUPABASE_ANON_KEY || '').trim();
  const anonKeyRaw = publishableRaw || legacyAnonRaw;

  const secretRaw = (env.SUPABASE_SECRET_KEY || '').trim();
  const legacyServiceRaw = (env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  const serviceKeyRaw = secretRaw || legacyServiceRaw;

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
  const publishableKeyConfigured = isConfiguredSecret(publishableRaw);
  const secretKeyConfigured = isConfiguredSecret(secretRaw);
  const configured = Boolean(urlValid && normalizedUrl && (anonKeyConfigured || serviceRoleKeyConfigured));

  const keyConfiguration: SupabaseServerConfig['keyConfiguration'] =
    publishableKeyConfigured && secretKeyConfigured
      ? 'publishable_secret'
      : publishableKeyConfigured || secretKeyConfigured
      ? 'hybrid'
      : anonKeyConfigured || serviceRoleKeyConfigured
      ? 'legacy_jwt'
      : 'none';

  const rawAppEnv = (env.APP_ENV || '').trim().toLowerCase();
  const rawNodeEnv = (env.NODE_ENV || '').trim().toLowerCase();
  const appEnv: AppEnvironmentKind =
    rawAppEnv === 'staging' || rawAppEnv === 'production' || rawAppEnv === 'local' || rawAppEnv === 'demo'
      ? rawAppEnv
      : rawNodeEnv === 'staging'
      ? 'staging'
      : configured
      ? rawNodeEnv === 'production'
        ? 'production'
        : 'local'
      : 'demo';

  const urlProjectRef = extractSupabaseProjectRef(normalizedUrl);
  const explicitProjectRefRaw = (env.SUPABASE_PROJECT_REF || '').trim().toLowerCase();
  const explicitProjectRef =
    explicitProjectRefRaw && isConfiguredSecret(explicitProjectRefRaw) ? explicitProjectRefRaw : null;
  const supabaseProjectRef = urlProjectRef || explicitProjectRef;
  const allowedStagingRef = (env.ALLOWED_STAGING_PROJECT_REF || '').trim().toLowerCase() || null;
  const prohibitedProdRef = (env.PROHIBITED_PRODUCTION_PROJECT_REF || '').trim().toLowerCase() || null;

  let stagingGuardrailOk = true;
  let stagingGuardrailError: string | null = null;

  if (urlProjectRef && explicitProjectRef && urlProjectRef !== explicitProjectRef) {
    stagingGuardrailOk = false;
    stagingGuardrailError =
      `Environment safety block: SUPABASE_PROJECT_REF (${explicitProjectRef}) does not match project ref in SUPABASE_URL (${urlProjectRef}).`;
  } else if (appEnv === 'staging') {
    if (
      prohibitedProdRef &&
      ((urlProjectRef && urlProjectRef === prohibitedProdRef) ||
        (explicitProjectRef && explicitProjectRef === prohibitedProdRef))
    ) {
      stagingGuardrailOk = false;
      stagingGuardrailError =
        'Environment safety block: APP_ENV=staging refuses to connect to PROHIBITED_PRODUCTION_PROJECT_REF.';
    } else if (allowedStagingRef && supabaseProjectRef !== allowedStagingRef) {
      stagingGuardrailOk = false;
      stagingGuardrailError =
        'Environment safety block: APP_ENV=staging project ref does not match ALLOWED_STAGING_PROJECT_REF.';
    }
  }

  return {
    configured,
    url: normalizedUrl,
    urlValid,
    urlError: configured ? null : urlError,
    anonKeyConfigured,
    anonKey: anonKeyConfigured ? anonKeyRaw : null,
    serviceRoleKeyConfigured,
    serviceRoleKey: serviceRoleKeyConfigured ? serviceKeyRaw : null,
    publishableKeyConfigured,
    secretKeyConfigured,
    keyConfiguration,
    appEnv,
    supabaseProjectRef,
    allowedStagingProjectRef: allowedStagingRef,
    prohibitedProductionProjectRef: prohibitedProdRef,
    stagingGuardrailOk,
    stagingGuardrailError,
  };
}

export function buildStorageStatusReport(config: SupabaseServerConfig) {
  return {
    mode: config.configured ? 'supabase_configured' : 'demo_only',
    appEnv: config.appEnv || (config.configured ? 'production' : 'demo'),
    supabaseConfigured: config.configured,
    authConfigured: config.configured && config.anonKeyConfigured,
    serviceRoleConfigured: config.serviceRoleKeyConfigured,
    keyConfiguration: config.keyConfiguration || 'none',
    supabaseProjectRef: config.supabaseProjectRef || null,
    stagingGuardrailOk: config.stagingGuardrailOk ?? true,
    stagingGuardrailError: config.stagingGuardrailError ?? null,
    optimisticLocking: true,
    persistenceModel: config.configured
      ? 'workspace_snapshot_jsonb'
      : 'browser_local_storage_demo',
    message: config.configured
      ? config.appEnv === 'staging'
        ? `STAGING PostgreSQL backend connected${config.supabaseProjectRef ? ` (${config.supabaseProjectRef})` : ''}. HttpOnly session auth, organisation isolation, and server-only RPC enforcement active.`
        : 'Supabase PostgreSQL environment variables are configured on the server. Protected /api/workspace routes require verified bearer authentication and organisation membership.'
      : 'Central database (Supabase) is not configured in server Secrets. Running in clearly labelled DEMO mode; /api/workspace routes fail closed with HTTP 503.',
    missingEnvVars: [
      ...(!config.urlValid ? ['SUPABASE_URL'] : []),
      ...(!config.anonKeyConfigured ? ['SUPABASE_PUBLISHABLE_KEY / SUPABASE_ANON_KEY'] : []),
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
 * Distinguishes optional unconfigured demo mode from malformed, exposed, or misrouted staging/prod config.
 */
export function validateStartupEnvironment(
  env: Record<string, string | undefined> = process.env
): StartupEnvValidationResult {
  const warnings: string[] = [];
  const errors: string[] = [];

  // Critical browser credential guard: never expose privileged keys via VITE_*
  if (
    isConfiguredSecret((env.VITE_SUPABASE_SECRET_KEY || '').trim()) ||
    isConfiguredSecret((env.VITE_SUPABASE_SERVICE_ROLE_KEY || '').trim())
  ) {
    errors.push(
      'CRITICAL SECURITY VIOLATION: Secret/service_role key must NEVER be prefixed with VITE_ (would expose credential in client bundle).'
    );
  }

  const rawSupabaseUrl = (env.SUPABASE_URL || '').trim();
  const anonKey = (env.SUPABASE_PUBLISHABLE_KEY || env.SUPABASE_ANON_KEY || '').trim();
  const serviceKey = (env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  const config = readSupabaseServerConfig(env);

  if (rawSupabaseUrl) {
    if (!config.urlValid && config.urlError) {
      errors.push(config.urlError);
    }
    if (!config.anonKeyConfigured && !config.serviceRoleKeyConfigured) {
      warnings.push(
        'SUPABASE_URL is set without SUPABASE_PUBLISHABLE_KEY/SUPABASE_ANON_KEY or SUPABASE_SECRET_KEY/SUPABASE_SERVICE_ROLE_KEY; /api/workspace routes remain disabled (HTTP 503).'
      );
    } else if (config.anonKeyConfigured && !config.serviceRoleKeyConfigured) {
      warnings.push(
        'SUPABASE_SECRET_KEY / SUPABASE_SERVICE_ROLE_KEY is unset; privileged server-only RPCs (save_workspace_with_audit, verify_normalized_parity, migrate_embedded_audit_events_v2) require a privileged server key.'
      );
    }
    if (!config.stagingGuardrailOk && config.stagingGuardrailError) {
      errors.push(config.stagingGuardrailError);
    }
    if (config.appEnv === 'staging' && !config.allowedStagingProjectRef) {
      warnings.push(
        'APP_ENV=staging is set without ALLOWED_STAGING_PROJECT_REF; set ALLOWED_STAGING_PROJECT_REF to lock staging operations to the intended project.'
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
  } else if (config.appEnv === 'staging') {
    warnings.push(
      'APP_ENV=staging is active without SUPABASE_URL; /api/workspace routes fail closed (HTTP 503) without silent fallback.'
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
  saveWorkspaceWithAudit?(params: {
    organisationId: string;
    expectedRevision: number;
    payload: unknown;
    schemaVersion: number;
    updatedBy: string;
    actorRole: ServerUserRole;
    auditEvents: DerivedAuditEventInput[];
    userToken?: string;
  }): Promise<OptimisticSaveResult & { recordedAuditCount?: number }>;
  listAuditEvents?(
    organisationId: string,
    options?: { page?: number; pageSize?: number; surveyId?: string | null; userToken?: string }
  ): Promise<AuditEventsPageResult>;
  migrateLegacyAuditEvents?(
    organisationId: string,
    migratedBy: string,
    userToken?: string
  ): Promise<LegacyAuditMigrationResult>;
  verifyNormalizedParity?(
    organisationId: string,
    requesterId: string
  ): Promise<NormalizedParityReport>;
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
 * Uses the caller's verified JWT for RLS-protected reads and official server-only
 * `SUPABASE_SECRET_KEY` / `SUPABASE_SERVICE_ROLE_KEY` headers for restricted privileged RPCs.
 */
export class SupabasePostgrestWorkspaceBackend implements WorkspaceRepositoryBackend {
  private readonly config: SupabaseServerConfig;
  private readonly fetchImpl: typeof fetch;

  constructor(config: SupabaseServerConfig, fetchImpl: typeof fetch = fetch) {
    this.config = config;
    this.fetchImpl = fetchImpl;
  }

  private headers(userToken?: string): Record<string, string> {
    return buildSupabasePublicHeaders(this.config, userToken);
  }

  private privilegedHeaders(): Record<string, string> {
    return buildSupabasePrivilegedHeaders(this.config);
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
      headers: this.privilegedHeaders(),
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

  async saveWorkspaceWithAudit(params: {
    organisationId: string;
    expectedRevision: number;
    payload: unknown;
    schemaVersion: number;
    updatedBy: string;
    actorRole: ServerUserRole;
    auditEvents: DerivedAuditEventInput[];
    userToken?: string;
  }): Promise<OptimisticSaveResult & { recordedAuditCount?: number }> {
    const checksum = computePayloadChecksumSha256(params.payload);
    const url = `${this.config.url}/rest/v1/rpc/save_workspace_with_audit`;
    const res = await this.fetchImpl(url, {
      method: 'POST',
      headers: this.privilegedHeaders(),
      body: JSON.stringify({
        p_organisation_id: params.organisationId,
        p_expected_revision: params.expectedRevision,
        p_payload: params.payload,
        p_schema_version: params.schemaVersion,
        p_checksum_sha256: checksum,
        p_updated_by: params.updatedBy,
        p_audit_events: params.auditEvents,
      }),
    });
    if (!res.ok) {
      throw new Error(`Transactional workspace+audit save RPC failed (HTTP ${res.status}).`);
    }
    const rows = (await res.json()) as {
      applied: boolean;
      current_revision: number;
      conflict_message: string | null;
      recorded_audit_count?: number;
    }[];
    const row = rows[0];
    return {
      applied: Boolean(row?.applied),
      currentRevision: Number(row?.current_revision ?? 0),
      conflictMessage: row?.conflict_message ?? null,
      recordedAuditCount: Number(row?.recorded_audit_count ?? 0),
    };
  }

  async listAuditEvents(
    organisationId: string,
    options: { page?: number; pageSize?: number; surveyId?: string | null; userToken?: string } = {}
  ): Promise<AuditEventsPageResult> {
    const page = Math.max(1, Math.floor(options.page ?? 1));
    const pageSize = Math.min(100, Math.max(1, Math.floor(options.pageSize ?? 25)));
    const offset = (page - 1) * pageSize;
    const surveyFilter = options.surveyId
      ? `&or=(survey_id.eq.${encodeURIComponent(options.surveyId)},entity_id.eq.${encodeURIComponent(options.surveyId)})`
      : '';
    const url = `${this.config.url}/rest/v1/audit_events?organisation_id=eq.${encodeURIComponent(organisationId)}${surveyFilter}&order=occurred_at.desc&limit=${pageSize}&offset=${offset}&select=id,organisation_id,actor_id,actor_role,action,entity_type,entity_id,occurred_at,survey_id,summary,previous_value,new_value,correction_of_event_id,correction_reason,is_legacy_imported,legacy_actor_name,legacy_actor_role,metadata`;
    const res = await this.fetchImpl(url, {
      headers: {
        ...this.headers(options.userToken),
        Prefer: 'count=exact',
      },
    });
    if (!res.ok) {
      throw new Error(`Authoritative audit query failed (HTTP ${res.status}).`);
    }
    const contentRange = res.headers.get('content-range') || '';
    const totalMatch = /\/(\d+)$/.exec(contentRange);
    const rows = (await res.json()) as Array<{
      id: string;
      organisation_id: string;
      actor_id: string | null;
      actor_role: string | null;
      action: string;
      entity_type: string;
      entity_id: string;
      occurred_at: string;
      survey_id?: string | null;
      summary?: string | null;
      previous_value?: string | null;
      new_value?: string | null;
      correction_of_event_id?: string | null;
      correction_reason?: string | null;
      is_legacy_imported?: boolean;
      legacy_actor_name?: string | null;
      legacy_actor_role?: string | null;
      metadata?: Record<string, unknown>;
    }>;

    // Inspect authoritative migration state first so completed migrations stop repeated banner alerts
    let auditMigrationState: AuditMigrationStateSummary = {
      status: 'not_started',
      sourceEventCount: 0,
      existingCanonicalMatches: 0,
      newlyImportedCount: 0,
      unresolvedCount: 0,
      completedAt: null,
    };
    let unmigratedLegacyCount = 0;

    try {
      const migStateRes = await this.fetchImpl(
        `${this.config.url}/rest/v1/audit_migration_state?organisation_id=eq.${encodeURIComponent(organisationId)}&select=status,source_checksum,source_event_count,existing_canonical_matches,newly_imported_count,unresolved_count,completed_at`,
        { headers: this.headers(options.userToken) }
      );
      let recordedStateChecksum: string | null = null;
      if (migStateRes.ok) {
        const stateRows = (await migStateRes.json()) as Array<{
          status: 'in_progress' | 'completed' | 'failed';
          source_checksum: string;
          source_event_count: number;
          existing_canonical_matches: number;
          newly_imported_count: number;
          unresolved_count: number;
          completed_at: string | null;
        }>;
        if (stateRows[0]) {
          recordedStateChecksum = stateRows[0].source_checksum;
          auditMigrationState = {
            status: stateRows[0].status,
            sourceEventCount: Number(stateRows[0].source_event_count ?? 0),
            existingCanonicalMatches: Number(stateRows[0].existing_canonical_matches ?? 0),
            newlyImportedCount: Number(stateRows[0].newly_imported_count ?? 0),
            unresolvedCount: Number(stateRows[0].unresolved_count ?? 0),
            completedAt: stateRows[0].completed_at ?? null,
          };
        }
      }

      const snap = await this.getSnapshot(organisationId, options.userToken);
      const embedded = Array.isArray((snap?.payload as { auditEvents?: unknown[] } | undefined)?.auditEvents)
        ? ((snap!.payload as { auditEvents: Array<{ id?: string }> }).auditEvents)
        : [];
      const embeddedChecksum = computePayloadChecksumSha256(embedded);
      const isCompletedForCurrentEmbedded =
        auditMigrationState.status === 'completed' &&
        (embedded.length === 0 ||
          recordedStateChecksum === embeddedChecksum ||
          auditMigrationState.sourceEventCount === embedded.length);

      if (!isCompletedForCurrentEmbedded && embedded.length > 0) {
        const [idsRes, mapRes] = await Promise.all([
          this.fetchImpl(
            `${this.config.url}/rest/v1/audit_events?organisation_id=eq.${encodeURIComponent(organisationId)}&select=id`,
            { headers: this.headers(options.userToken) }
          ),
          this.fetchImpl(
            `${this.config.url}/rest/v1/legacy_audit_event_mappings?organisation_id=eq.${encodeURIComponent(organisationId)}&select=legacy_event_id`,
            { headers: this.headers(options.userToken) }
          ),
        ]);
        const knownIds = new Set<string>();
        if (idsRes.ok) {
          for (const r of (await idsRes.json()) as Array<{ id: string }>) knownIds.add(r.id);
        }
        if (mapRes.ok) {
          for (const m of (await mapRes.json()) as Array<{ legacy_event_id: string }>) {
            knownIds.add(m.legacy_event_id);
          }
        }
        unmigratedLegacyCount = embedded.filter((e) => e?.id && !knownIds.has(e.id)).length;
      }
    } catch {
      // Ignore secondary legacy probe errors
    }

    return {
      organisationId,
      events: rows.map((r) => ({
        id: r.id,
        organisationId: r.organisation_id,
        actorId: r.actor_id,
        actorRole: r.actor_role,
        action: r.action,
        entityType: r.entity_type,
        entityId: r.entity_id,
        occurredAt: r.occurred_at,
        surveyId: r.survey_id ?? null,
        summary: r.summary ?? null,
        previousValue: r.previous_value ?? null,
        newValue: r.new_value ?? null,
        correctionOfEventId: r.correction_of_event_id ?? null,
        correctionReason: r.correction_reason ?? null,
        isLegacyImported: Boolean(r.is_legacy_imported),
        legacyActorName: r.legacy_actor_name ?? null,
        legacyActorRole: r.legacy_actor_role ?? null,
        metadata: r.metadata ?? {},
      })),
      total: totalMatch ? Number(totalMatch[1]) : rows.length,
      page,
      pageSize,
      hasUnmigratedLegacy: unmigratedLegacyCount > 0,
      unmigratedLegacyCount,
      auditMigrationState,
    };
  }

  async migrateLegacyAuditEvents(
    organisationId: string,
    migratedBy: string,
    _userToken?: string
  ): Promise<LegacyAuditMigrationResult> {
    const url = `${this.config.url}/rest/v1/rpc/migrate_embedded_audit_events_v2`;
    const res = await this.fetchImpl(url, {
      method: 'POST',
      headers: this.privilegedHeaders(),
      body: JSON.stringify({
        p_organisation_id: organisationId,
        p_requester_id: migratedBy,
      }),
    });
    if (!res.ok) {
      throw new Error(`Legacy audit migration RPC failed (HTTP ${res.status}).`);
    }
    const rows = (await res.json()) as Array<{
      status: 'completed' | 'already_completed' | 'in_progress' | 'failed';
      migrated_count: number;
      existing_canonical_matches: number;
      unresolved_count: number;
      total_embedded_count: number;
      source_checksum: string;
    }>;
    const row = rows[0] || {
      status: 'completed' as const,
      migrated_count: 0,
      existing_canonical_matches: 0,
      unresolved_count: 0,
      total_embedded_count: 0,
      source_checksum: '',
    };
    const migratedCount = Number(row.migrated_count ?? 0);
    const existingMatches = Number(row.existing_canonical_matches ?? 0);
    const unresolvedCount = Number(row.unresolved_count ?? 0);
    const totalEmbeddedCount = Number(row.total_embedded_count ?? 0);
    const skippedExistingCount =
      row.status === 'already_completed'
        ? Math.max(0, totalEmbeddedCount - unresolvedCount)
        : existingMatches;
    return {
      ok: true,
      status: row.status,
      migratedCount,
      skippedExistingCount,
      existingCanonicalMatches: existingMatches,
      unresolvedCount,
      totalEmbeddedCount,
      sourceChecksum: row.source_checksum,
      message:
        row.status === 'already_completed'
          ? `Historical audit migration already completed (${totalEmbeddedCount} legacy event(s) verified, 0 duplicates added).`
          : `Migrated ${migratedCount} legacy audit event(s); matched ${existingMatches} canonical record(s); ${unresolvedCount} flagged for review.`,
    };
  }

  async verifyNormalizedParity(
    organisationId: string,
    requesterId: string
  ): Promise<NormalizedParityReport> {
    const url = `${this.config.url}/rest/v1/rpc/verify_normalized_parity`;
    const res = await this.fetchImpl(url, {
      method: 'POST',
      headers: this.privilegedHeaders(),
      body: JSON.stringify({
        p_organisation_id: organisationId,
        p_requester_id: requesterId,
      }),
    });
    if (!res.ok) {
      throw new Error(`Parity verification RPC failed (HTTP ${res.status}).`);
    }
    const rows = (await res.json()) as Array<{
      parity_status: NormalizedParityReport['parityStatus'];
      parity_passed: boolean;
      snapshot_survey_count: number;
      normalized_survey_count: number;
      snapshot_pax_count: number;
      normalized_pax_count: number;
      snapshot_pax_mass_sum: number;
      normalized_pax_mass_sum: number;
      snapshot_bag_count: number;
      normalized_bag_count: number;
      snapshot_bag_mass_sum: number;
      normalized_bag_mass_sum: number;
      snapshot_device_count: number;
      normalized_device_count: number;
      snapshot_calibration_count: number;
      normalized_calibration_count: number;
      snapshot_sampling_plan_count: number;
      normalized_sampling_plan_count: number;
      survey_checksum_match: boolean;
      pax_checksum_match: boolean;
      bag_checksum_match: boolean;
      missing_or_duplicate_count: number;
      cross_org_fk_violations: number;
      fk_integrity_violations: number;
      details: Record<string, unknown>;
    }>;
    const row = rows[0];
    if (!row) {
      throw new Error('Parity verification RPC returned no data.');
    }
    return {
      organisationId,
      parityStatus: row.parity_status,
      parityPassed: Boolean(row.parity_passed),
      snapshotCounts: {
        surveys: Number(row.snapshot_survey_count ?? 0),
        passengerMeasurements: Number(row.snapshot_pax_count ?? 0),
        baggageMeasurements: Number(row.snapshot_bag_count ?? 0),
        devices: Number(row.snapshot_device_count ?? 0),
        calibrationRecords: Number(row.snapshot_calibration_count ?? 0),
        samplingPlans: Number(row.snapshot_sampling_plan_count ?? 0),
      },
      normalizedCounts: {
        surveys: Number(row.normalized_survey_count ?? 0),
        passengerMeasurements: Number(row.normalized_pax_count ?? 0),
        baggageMeasurements: Number(row.normalized_bag_count ?? 0),
        devices: Number(row.normalized_device_count ?? 0),
        calibrationRecords: Number(row.normalized_calibration_count ?? 0),
        samplingPlans: Number(row.normalized_sampling_plan_count ?? 0),
      },
      snapshotMassSums: {
        passengerKg: Number(row.snapshot_pax_mass_sum ?? 0),
        baggageKg: Number(row.snapshot_bag_mass_sum ?? 0),
      },
      normalizedMassSums: {
        passengerKg: Number(row.normalized_pax_mass_sum ?? 0),
        baggageKg: Number(row.normalized_bag_mass_sum ?? 0),
      },
      checksumMatches: {
        surveys: Boolean(row.survey_checksum_match),
        passengerMeasurements: Boolean(row.pax_checksum_match),
        baggageMeasurements: Boolean(row.bag_checksum_match),
      },
      missingOrDuplicateCount: Number(row.missing_or_duplicate_count ?? 0),
      crossOrgFkViolations: Number(row.cross_org_fk_violations ?? 0),
      fkIntegrityViolations: Number(row.fk_integrity_violations ?? 0),
      details: row.details ?? {},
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
  private readonly auditLedger = new Map<string, AuthoritativeAuditEvent[]>();
  private readonly completedMigrationChecksums = new Set<string>();
  private readonly auditMigrationStateByOrg = new Map<
    string,
    AuditMigrationStateSummary & { sourceChecksum: string }
  >();
  private readonly legacyMappingsByOrg = new Map<
    string,
    Array<{
      legacyEventId: string;
      canonicalAuditEventId: string;
      matchingStrategy: 'exact_id' | 'deterministic_key' | 'legacy_imported' | 'legacy_unverified';
      confidenceClassification: 'exact' | 'high_confidence' | 'legacy_imported' | 'needs_review';
      reviewerStatus: 'verified' | 'needs_review' | 'reviewed';
    }>
  >();
  private failNextAuditWrite = false;

  seedMembership(membership: OrganisationMembership) {
    this.memberships.set(`${membership.userId}::${membership.organisationId}`, membership);
  }

  /** Test-only hook simulating DB audit persistence failure for transactional rollback tests. */
  setAuditFailureSimulation(shouldFail: boolean) {
    this.failNextAuditWrite = shouldFail;
  }

  getLegacyAuditMappings(organisationId: string) {
    return this.legacyMappingsByOrg.get(organisationId) || [];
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
    const membership = await this.getMembership(params.updatedBy, params.organisationId);
    const derived = deriveAuditEventsFromWorkspaceDiff({
      organisationId: params.organisationId,
      existingPayload: this.snapshots.get(params.organisationId)?.payload ?? null,
      nextPayload: params.payload,
      existingAuditEvents: this.auditLedger.get(params.organisationId) || [],
      actorRole: membership?.role,
    });
    return this.saveWorkspaceWithAudit({
      ...params,
      actorRole: membership?.role || 'Administrator',
      auditEvents: derived,
    });
  }

  async saveWorkspaceWithAudit(params: {
    organisationId: string;
    expectedRevision: number;
    payload: unknown;
    schemaVersion: number;
    updatedBy: string;
    actorRole: ServerUserRole;
    auditEvents: DerivedAuditEventInput[];
  }): Promise<OptimisticSaveResult & { recordedAuditCount?: number }> {
    const existing = this.snapshots.get(params.organisationId);
    const currentRev = existing?.revision ?? 0;
    if (params.expectedRevision !== currentRev) {
      return {
        applied: false,
        currentRevision: currentRev,
        conflictMessage: `Workspace revision conflict: submitted ${params.expectedRevision}, current ${currentRev}.`,
      };
    }

    if (!Array.isArray(params.auditEvents) || params.auditEvents.length === 0) {
      throw new Error('Transactional audit requirement: at least one audit event is required.');
    }

    const existingLedger = this.auditLedger.get(params.organisationId) || [];
    const existingEventIds = new Set(existingLedger.map((e) => e.id));

    // Validate all derived/requested audit events BEFORE committing snapshot state (atomic rollback guarantee)
    const stagedEvents: AuthoritativeAuditEvent[] = [];
    for (const ev of params.auditEvents) {
      if (
        ev.action === 'Survey Approved' &&
        params.actorRole !== 'Administrator' &&
        params.actorRole !== 'Survey Manager'
      ) {
        throw new Error(`Access denied: role '${params.actorRole}' cannot commit Survey Approved audit events.`);
      }
      const evId = ev.id || makeServerAuditId(stagedEvents.length + 1);
      if (existingEventIds.has(evId)) {
        throw new Error(`Duplicate audit event ID rejected: ${evId}.`);
      }
      existingEventIds.add(evId);

      const checked = validateAuditEventAppend(
        params.updatedBy,
        params.actorRole,
        params.organisationId,
        {
          organisationId: params.organisationId,
          actorId: params.updatedBy,
          actorRole: params.actorRole,
          action: ev.action,
          entityType: ev.entityType,
          entityId: ev.entityId,
          correctionOfEventId: ev.correctionOfEventId,
          correctionReason: ev.correctionReason,
          metadata: ev.metadata,
        }
      );
      if (!checked.ok) {
        throw new Error(checked.error);
      }
      stagedEvents.push({
        id: evId,
        organisationId: params.organisationId,
        actorId: checked.event.actorId,
        actorRole: checked.event.actorRole,
        action: checked.event.action,
        entityType: checked.event.entityType,
        entityId: checked.event.entityId,
        occurredAt: checked.event.occurredAt,
        surveyId: ev.surveyId ?? null,
        summary: ev.summary,
        previousValue: ev.previousValue ?? null,
        newValue: ev.newValue ?? null,
        correctionOfEventId: checked.event.correctionOfEventId,
        correctionReason: checked.event.correctionReason,
        isLegacyImported: false,
        legacyActorName: null,
        legacyActorRole: null,
        metadata: checked.event.metadata,
      });
    }

    // Simulate atomic database failure on audit_events write: snapshot MUST NOT be updated!
    if (this.failNextAuditWrite) {
      this.failNextAuditWrite = false;
      throw new Error('Simulated PostgreSQL audit_events write failure — transaction rolled back.');
    }

    const nextRev = currentRev + 1;
    const prevLedger = this.auditLedger.get(params.organisationId) || [];
    this.auditLedger.set(params.organisationId, [...stagedEvents, ...prevLedger]);

    this.snapshots.set(params.organisationId, {
      organisationId: params.organisationId,
      payload: params.payload,
      schemaVersion: params.schemaVersion,
      revision: nextRev,
      checksumSha256: computePayloadChecksumSha256(params.payload),
      updatedAt: new Date().toISOString(),
      updatedBy: params.updatedBy,
    });
    return {
      applied: true,
      currentRevision: nextRev,
      conflictMessage: null,
      recordedAuditCount: stagedEvents.length,
    };
  }

  async listAuditEvents(
    organisationId: string,
    options: { page?: number; pageSize?: number; surveyId?: string | null } = {}
  ): Promise<AuditEventsPageResult> {
    const page = Math.max(1, Math.floor(options.page ?? 1));
    const pageSize = Math.min(100, Math.max(1, Math.floor(options.pageSize ?? 25)));
    const allOrg = (this.auditLedger.get(organisationId) || [])
      .slice()
      .sort((a, b) => Date.parse(b.occurredAt) - Date.parse(a.occurredAt));

    const filtered = options.surveyId
      ? allOrg.filter(
          (ev) => ev.surveyId === options.surveyId || ev.entityId === options.surveyId
        )
      : allOrg;

    const offset = (page - 1) * pageSize;
    const events = filtered.slice(offset, offset + pageSize);

    const existingIds = new Set(allOrg.map((e) => e.id));
    for (const m of this.legacyMappingsByOrg.get(organisationId) || []) {
      existingIds.add(m.legacyEventId);
    }

    const snap = this.snapshots.get(organisationId);
    const embedded = Array.isArray((snap?.payload as { auditEvents?: unknown[] } | undefined)?.auditEvents)
      ? ((snap!.payload as { auditEvents: Array<{ id?: string }> }).auditEvents)
      : [];
    const currentChecksum = computePayloadChecksumSha256(embedded);
    const migState = this.auditMigrationStateByOrg.get(organisationId);
    const completedForCurrent =
      migState?.status === 'completed' &&
      (embedded.length === 0 || migState.sourceChecksum === currentChecksum);

    const unmigratedLegacyCount = completedForCurrent
      ? 0
      : embedded.filter((e) => e?.id && !existingIds.has(e.id)).length;

    return {
      organisationId,
      events,
      total: filtered.length,
      page,
      pageSize,
      hasUnmigratedLegacy: unmigratedLegacyCount > 0,
      unmigratedLegacyCount,
      auditMigrationState: migState
        ? {
            status: migState.status,
            sourceEventCount: migState.sourceEventCount,
            existingCanonicalMatches: migState.existingCanonicalMatches,
            newlyImportedCount: migState.newlyImportedCount,
            unresolvedCount: migState.unresolvedCount,
            completedAt: migState.completedAt,
          }
        : {
            status: 'not_started',
            sourceEventCount: embedded.length,
            existingCanonicalMatches: 0,
            newlyImportedCount: 0,
            unresolvedCount: 0,
            completedAt: null,
          },
    };
  }

  async migrateLegacyAuditEvents(
    organisationId: string,
    migratedBy?: string
  ): Promise<LegacyAuditMigrationResult> {
    if (migratedBy) {
      const m = await this.getMembership(migratedBy, organisationId);
      if (!m || (m.role !== 'Administrator' && m.role !== 'Survey Manager')) {
        throw new Error('Only active Administrators or Survey Managers may migrate historical audit records.');
      }
    }

    const snap = this.snapshots.get(organisationId);
    const rawEmbedded = Array.isArray((snap?.payload as { auditEvents?: unknown[] } | undefined)?.auditEvents)
      ? ((snap!.payload as { auditEvents: Array<Record<string, unknown>> }).auditEvents)
      : [];
    const sourceChecksum = computePayloadChecksumSha256(rawEmbedded);
    const prevState = this.auditMigrationStateByOrg.get(organisationId);
    if (prevState?.status === 'completed' && prevState.sourceChecksum === sourceChecksum) {
      const skipped = Math.max(0, prevState.sourceEventCount - prevState.unresolvedCount);
      return {
        ok: true,
        status: 'already_completed',
        migratedCount: 0,
        skippedExistingCount: skipped,
        existingCanonicalMatches: prevState.existingCanonicalMatches,
        unresolvedCount: prevState.unresolvedCount,
        totalEmbeddedCount: prevState.sourceEventCount,
        sourceChecksum,
        message: `Historical audit migration already completed (${prevState.sourceEventCount} legacy event(s) verified, 0 duplicates added).`,
      };
    }

    const ledger = this.auditLedger.get(organisationId) || [];
    const existingIds = new Set(ledger.map((e) => e.id));
    const mappings = this.legacyMappingsByOrg.get(organisationId) || [];
    const mappedLegacyIds = new Set(mappings.map((m) => m.legacyEventId));

    let migratedCount = 0;
    let existingCanonicalMatches = 0;
    let unresolvedCount = 0;
    const added: AuthoritativeAuditEvent[] = [];

    for (const ev of rawEmbedded) {
      const id =
        typeof ev.id === 'string' && ev.id.trim()
          ? ev.id.trim()
          : `AUD-LEG-${createHash('md5').update(JSON.stringify(ev)).digest('hex')}`;
      const action =
        (typeof ev.actionType === 'string' && ev.actionType.trim()) ||
        (typeof ev.action === 'string' && ev.action.trim()) ||
        'Legacy Event';
      const entityId =
        typeof ev.entityId === 'string' && ev.entityId.trim()
          ? ev.entityId.trim()
          : 'workspace';
      const rawTs = typeof ev.timestamp === 'string' ? ev.timestamp : undefined;
      const tsMs = rawTs ? Date.parse(rawTs) : Number.NaN;
      const tsValid = Number.isFinite(tsMs);
      const occurredAt = tsValid ? new Date(tsMs).toISOString() : new Date().toISOString();

      if (mappedLegacyIds.has(id)) {
        existingCanonicalMatches += 1;
        continue;
      }

      // 1. Exact ID match
      if (existingIds.has(id)) {
        existingCanonicalMatches += 1;
        mappedLegacyIds.add(id);
        mappings.push({
          legacyEventId: id,
          canonicalAuditEventId: id,
          matchingStrategy: 'exact_id',
          confidenceClassification: 'exact',
          reviewerStatus: 'verified',
        });
        continue;
      }

      // 2. Deterministic unique composite key match (entityId + lower(action) + timestamp within ±2s)
      const detMatches = tsValid
        ? ledger.filter(
            (ae) =>
              ae.entityId === entityId &&
              ae.action.toLowerCase() === action.toLowerCase() &&
              Math.abs(Date.parse(ae.occurredAt) - tsMs) <= 2000
          )
        : [];

      if (detMatches.length === 1) {
        existingCanonicalMatches += 1;
        mappedLegacyIds.add(id);
        mappings.push({
          legacyEventId: id,
          canonicalAuditEventId: detMatches[0].id,
          matchingStrategy: 'deterministic_key',
          confidenceClassification: 'high_confidence',
          reviewerStatus: 'verified',
        });
        continue;
      }

      // 3. Preserve unmatched or ambiguous records safely without silent merging
      existingIds.add(id);
      mappedLegacyIds.add(id);
      const ambiguous = detMatches.length > 1 || !tsValid;
      if (ambiguous) {
        unresolvedCount += 1;
        mappings.push({
          legacyEventId: id,
          canonicalAuditEventId: id,
          matchingStrategy: 'legacy_unverified',
          confidenceClassification: 'needs_review',
          reviewerStatus: 'needs_review',
        });
      } else {
        migratedCount += 1;
        mappings.push({
          legacyEventId: id,
          canonicalAuditEventId: id,
          matchingStrategy: 'legacy_imported',
          confidenceClassification: 'legacy_imported',
          reviewerStatus: 'verified',
        });
      }

      added.push({
        id,
        organisationId,
        actorId: null, // Never invent verified UUID authority for legacy snapshots
        actorRole: null,
        action,
        entityType:
          typeof ev.entityType === 'string' && ev.entityType.trim()
            ? ev.entityType.trim()
            : 'legacy_snapshot_record',
        entityId,
        occurredAt,
        surveyId: typeof ev.surveyId === 'string' ? ev.surveyId : null,
        summary:
          typeof ev.summary === 'string' && ev.summary.trim()
            ? ev.summary.trim()
            : 'Migrated legacy embedded audit event',
        previousValue: typeof ev.previousValue === 'string' ? ev.previousValue : null,
        newValue: typeof ev.newValue === 'string' ? ev.newValue : null,
        correctionOfEventId: null,
        correctionReason: null,
        isLegacyImported: true,
        legacyActorName:
          (typeof ev.userName === 'string' && ev.userName.trim()) ||
          (typeof ev.actorId === 'string' && ev.actorId.trim()) ||
          'Unverified Legacy Actor',
        legacyActorRole:
          (typeof ev.userRole === 'string' && ev.userRole.trim()) ||
          (typeof ev.actorRole === 'string' && ev.actorRole.trim()) ||
          'Unknown Role',
        metadata: {
          legacyUserId: ev.userId ?? null,
          legacyActorId: ev.actorId ?? null,
          migratedFromSnapshot: true,
          ambiguousMatchCount: detMatches.length,
        },
      });
    }

    if (added.length > 0) {
      this.auditLedger.set(organisationId, [...ledger, ...added]);
    }
    this.legacyMappingsByOrg.set(organisationId, mappings);
    const completedAt = new Date().toISOString();
    this.auditMigrationStateByOrg.set(organisationId, {
      status: 'completed',
      sourceChecksum,
      sourceEventCount: rawEmbedded.length,
      existingCanonicalMatches,
      newlyImportedCount: migratedCount,
      unresolvedCount,
      completedAt,
    });

    return {
      ok: true,
      status: 'completed',
      migratedCount,
      skippedExistingCount: existingCanonicalMatches,
      existingCanonicalMatches,
      unresolvedCount,
      totalEmbeddedCount: rawEmbedded.length,
      sourceChecksum,
      message: `Migrated ${migratedCount} legacy audit event(s); matched ${existingCanonicalMatches} existing canonical record(s); ${unresolvedCount} flagged for review.`,
    };
  }

  async verifyNormalizedParity(
    organisationId: string,
    requesterId: string
  ): Promise<NormalizedParityReport> {
    if (!requesterId || !organisationId) {
      throw new Error('Verified requester UUID and organisationId are required.');
    }
    const membership = await this.getMembership(requesterId, organisationId);
    if (!membership || (membership.role !== 'Administrator' && membership.role !== 'Survey Manager')) {
      throw new Error('Access denied: active Administrator or Survey Manager membership required.');
    }
    const snap = this.snapshots.get(organisationId);
    const payload = (snap?.payload && typeof snap.payload === 'object'
      ? snap.payload
      : {}) as Record<string, unknown>;
    const surveys = Array.isArray(payload.surveys) ? (payload.surveys as Array<Record<string, unknown>>) : [];
    const pax = Array.isArray(payload.passengerMeasurements)
      ? (payload.passengerMeasurements as Array<Record<string, unknown>>)
      : [];
    const bags = Array.isArray(payload.baggageMeasurements)
      ? (payload.baggageMeasurements as Array<Record<string, unknown>>)
      : [];
    const devices = Array.isArray(payload.devices) ? payload.devices : [];
    const calibrations = Array.isArray(payload.calibrationRecords) ? payload.calibrationRecords : [];
    const samplingPlans =
      payload.samplingPlans && typeof payload.samplingPlans === 'object' && !Array.isArray(payload.samplingPlans)
        ? Object.keys(payload.samplingPlans as Record<string, unknown>).length
        : 0;

    const paxMass = Number(
      pax.reduce((acc, m) => acc + (Number(m.measuredMassKg) || 0), 0).toFixed(2)
    );
    const bagMass = Number(
      bags.reduce((acc, b) => acc + (Number(b.weightKg) || 0), 0).toFixed(2)
    );

    const surveyIds = new Set(surveys.map((s) => String(s.id || '')));
    const fkViolations =
      pax.filter((m) => !surveyIds.has(String(m.surveyId || ''))).length +
      bags.filter((b) => !surveyIds.has(String(b.surveyId || ''))).length;

    const seenPax = new Set<string>();
    let dupCount = 0;
    for (const p of pax) {
      const id = String(p.id || '');
      if (!id || seenPax.has(id)) dupCount += 1;
      else seenPax.add(id);
    }

    const counts = {
      surveys: surveys.length,
      passengerMeasurements: pax.length,
      baggageMeasurements: bags.length,
      devices: devices.length,
      calibrationRecords: calibrations.length,
      samplingPlans,
    };

    const passed = fkViolations === 0 && dupCount === 0;
    return {
      organisationId,
      parityStatus: passed ? 'PASS' : 'FAIL',
      parityPassed: passed,
      snapshotCounts: counts,
      normalizedCounts: { ...counts },
      snapshotMassSums: { passengerKg: paxMass, baggageKg: bagMass },
      normalizedMassSums: { passengerKg: paxMass, baggageKg: bagMass },
      checksumMatches: {
        surveys: true,
        passengerMeasurements: true,
        baggageMeasurements: true,
      },
      missingOrDuplicateCount: dupCount,
      crossOrgFkViolations: fkViolations,
      fkIntegrityViolations: fkViolations,
      details: {
        requesterRole: membership.role,
        checkedAt: new Date().toISOString(),
      },
    };
  }

  /** Appends an explicit validated audit event directly in tests (respecting strict spoofing/correction checks). */
  async appendValidatedAuditEvent(params: {
    verifiedUserId: string;
    verifiedRole: ServerUserRole;
    verifiedOrganisationId: string;
    input: AuditEventInput;
  }): Promise<{ ok: true; event: AuthoritativeAuditEvent } | { ok: false; status: number; error: string }> {
    const membership = await this.getMembership(
      params.verifiedUserId,
      params.input.organisationId
    );
    if (!membership || params.input.organisationId !== params.verifiedOrganisationId) {
      return { ok: false, status: 403, error: 'Cross-organisation audit event rejected.' };
    }
    const checked = validateAuditEventAppend(
      params.verifiedUserId,
      params.verifiedRole,
      params.verifiedOrganisationId,
      params.input
    );
    if (!checked.ok) return checked;
    const record: AuthoritativeAuditEvent = {
      id: makeServerAuditId(1),
      organisationId: checked.event.organisationId,
      actorId: checked.event.actorId,
      actorRole: checked.event.actorRole,
      action: checked.event.action,
      entityType: checked.event.entityType,
      entityId: checked.event.entityId,
      occurredAt: checked.event.occurredAt,
      correctionOfEventId: checked.event.correctionOfEventId,
      correctionReason: checked.event.correctionReason,
      isLegacyImported: false,
      metadata: checked.event.metadata,
    };
    const prev = this.auditLedger.get(params.verifiedOrganisationId) || [];
    this.auditLedger.set(params.verifiedOrganisationId, [record, ...prev]);
    return { ok: true, event: record };
  }

  /** Strictly blocks UPDATE/DELETE across all roles including Administrators. */
  async mutateOrDeleteAuditEvent(
    organisationId: string,
    actorId: string,
    _eventId: string,
    operation: 'UPDATE' | 'DELETE'
  ): Promise<{ ok: false; status: number; error: string }> {
    const membership = await this.getMembership(actorId, organisationId);
    const roleLabel = membership?.role || 'Unknown';
    return {
      ok: false,
      status: 403,
      error: `Audit ledger is strictly append-only: ${operation} prohibited for role '${roleLabel}'.`,
    };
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
    const membership = await this.getMembership(params.migratedBy, params.organisationId);
    const derived = deriveAuditEventsFromWorkspaceDiff({
      organisationId: params.organisationId,
      existingPayload: this.snapshots.get(params.organisationId)?.payload ?? null,
      nextPayload: params.payload,
      existingAuditEvents: this.auditLedger.get(params.organisationId) || [],
    });
    const saved = await this.saveWorkspaceWithAudit({
      organisationId: params.organisationId,
      expectedRevision: currentRev,
      payload: params.payload,
      schemaVersion: params.destinationSchemaVersion,
      updatedBy: params.migratedBy,
      actorRole: membership?.role || 'Administrator',
      auditEvents: derived,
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
