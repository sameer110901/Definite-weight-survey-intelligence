import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { createServerApp } from '../../server';
import {
  InMemoryTestWorkspaceBackend,
  computePayloadChecksumSha256,
  readSupabaseServerConfig,
  type ServerUserRole,
} from '../server/supabaseWorkspace';
import { buildTwoOrgSyntheticStagingDataset } from './syntheticStagingSeed';
import {
  BLUEWING_ORG_ID,
  NORTHSTAR_ORG_ID,
  classifyDirectRpcSecurityResponse,
  parseCliMode,
  runStagingReset,
  runStagingSeed,
  runStagingVerify,
  validateStagingConfig,
  type StagingAccountKey,
} from './stagingHarness';

const STAGING_PROJECT_REF = 'dwstagingeu01test';
const STAGING_URL = `https://${STAGING_PROJECT_REF}.supabase.co`;
const PROD_PROJECT_REF = 'dwproduksafe99';

const USER_UUIDS: Record<StagingAccountKey, string> = {
  ADMIN_A: '11111111-1111-4111-8111-111111111101',
  MANAGER_A: '11111111-1111-4111-8111-111111111102',
  COLLECTOR_A: '11111111-1111-4111-8111-111111111103',
  ANALYST_A: '11111111-1111-4111-8111-111111111104',
  REVIEWER_A: '11111111-1111-4111-8111-111111111105',
  ADMIN_B: '22222222-2222-4222-8222-222222222201',
  COLLECTOR_B: '22222222-2222-4222-8222-222222222203',
  REVOKED_USER: '33333333-3333-4333-8333-333333333309',
};

const USER_EMAILS: Record<StagingAccountKey, string> = {
  ADMIN_A: 'admin@northstar-staging.example',
  MANAGER_A: 'manager@northstar-staging.example',
  COLLECTOR_A: 'collector@northstar-staging.example',
  ANALYST_A: 'analyst@northstar-staging.example',
  REVIEWER_A: 'reviewer@northstar-staging.example',
  ADMIN_B: 'admin@bluewing-staging.example',
  COLLECTOR_B: 'collector@bluewing-staging.example',
  REVOKED_USER: 'revoked@northstar-staging.example',
};

function makeCompleteStagingEnv(expressBaseUrl: string): Record<string, string> {
  return {
    APP_ENV: 'staging',
    NODE_ENV: 'staging',
    SUPABASE_URL: STAGING_URL,
    SUPABASE_PROJECT_REF: STAGING_PROJECT_REF,
    ALLOWED_STAGING_PROJECT_REF: STAGING_PROJECT_REF,
    PROHIBITED_PRODUCTION_PROJECT_REF: PROD_PROJECT_REF,
    SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_staging_test_key_123456',
    SUPABASE_SECRET_KEY: 'sb_secret_staging_test_key_987654',
    STAGING_EXPRESS_BASE_URL: expressBaseUrl,
    STAGING_SEED_ADMIN_A_UUID: USER_UUIDS.ADMIN_A,
    STAGING_SEED_ADMIN_B_UUID: USER_UUIDS.ADMIN_B,
    STAGING_ADMIN_A_EMAIL: USER_EMAILS.ADMIN_A,
    STAGING_ADMIN_A_PASSWORD: 'pw-admin-a',
    STAGING_MANAGER_A_EMAIL: USER_EMAILS.MANAGER_A,
    STAGING_MANAGER_A_PASSWORD: 'pw-manager-a',
    STAGING_COLLECTOR_A_EMAIL: USER_EMAILS.COLLECTOR_A,
    STAGING_COLLECTOR_A_PASSWORD: 'pw-collector-a',
    STAGING_ANALYST_A_EMAIL: USER_EMAILS.ANALYST_A,
    STAGING_ANALYST_A_PASSWORD: 'pw-analyst-a',
    STAGING_REVIEWER_A_EMAIL: USER_EMAILS.REVIEWER_A,
    STAGING_REVIEWER_A_PASSWORD: 'pw-reviewer-a',
    STAGING_ADMIN_B_EMAIL: USER_EMAILS.ADMIN_B,
    STAGING_ADMIN_B_PASSWORD: 'pw-admin-b',
    STAGING_COLLECTOR_B_EMAIL: USER_EMAILS.COLLECTOR_B,
    STAGING_COLLECTOR_B_PASSWORD: 'pw-collector-b',
    STAGING_REVOKED_USER_EMAIL: USER_EMAILS.REVOKED_USER,
    STAGING_REVOKED_USER_PASSWORD: 'pw-revoked',
  };
}

interface MockSupabaseState {
  organisations: Array<{
    id: string;
    name: string;
    airline_codes: string[];
    regulatory_framework: string;
    status: string;
  }>;
  memberships: Array<{
    user_id: string;
    organisation_id: string;
    role: ServerUserRole;
    status: 'active' | 'revoked';
  }>;
  snapshots: Map<
    string,
    {
      organisation_id: string;
      revision: number;
      schema_version: number;
      checksum_sha256: string;
      updated_at: string;
      updated_by: string;
      payload: unknown;
    }
  >;
  normalizedCounts: Map<
    string,
    {
      surveys: number;
      pax: number;
      bag: number;
      devices: number;
      calibrations: number;
      samplingPlans: number;
    }
  >;
  auditEvents: Array<{
    id: string;
    organisation_id: string;
  }>;
  migrationHistory: Array<{
    id: string;
    organisation_id: string;
    checksum_sha256: string;
    status: string;
  }>;
  requests: Array<{ method: string; url: string; body?: string }>;
}

function createInitialMockSupabaseState(): MockSupabaseState {
  return {
    organisations: [],
    memberships: [
      { user_id: USER_UUIDS.ADMIN_A, organisation_id: NORTHSTAR_ORG_ID, role: 'Administrator', status: 'active' },
      { user_id: USER_UUIDS.MANAGER_A, organisation_id: NORTHSTAR_ORG_ID, role: 'Survey Manager', status: 'active' },
      { user_id: USER_UUIDS.COLLECTOR_A, organisation_id: NORTHSTAR_ORG_ID, role: 'Data Collector', status: 'active' },
      { user_id: USER_UUIDS.ANALYST_A, organisation_id: NORTHSTAR_ORG_ID, role: 'Data Analyst', status: 'active' },
      { user_id: USER_UUIDS.REVIEWER_A, organisation_id: NORTHSTAR_ORG_ID, role: 'Reviewer', status: 'active' },
      { user_id: USER_UUIDS.ADMIN_B, organisation_id: BLUEWING_ORG_ID, role: 'Administrator', status: 'active' },
      { user_id: USER_UUIDS.COLLECTOR_B, organisation_id: BLUEWING_ORG_ID, role: 'Data Collector', status: 'active' },
      { user_id: USER_UUIDS.REVOKED_USER, organisation_id: NORTHSTAR_ORG_ID, role: 'Data Collector', status: 'revoked' },
    ],
    snapshots: new Map(),
    normalizedCounts: new Map(),
    auditEvents: [],
    migrationHistory: [
      {
        id: 'MIG-NS-001',
        organisation_id: NORTHSTAR_ORG_ID,
        checksum_sha256: 'a'.repeat(64),
        status: 'completed',
      },
      {
        id: 'MIG-BW-001',
        organisation_id: BLUEWING_ORG_ID,
        checksum_sha256: 'b'.repeat(64),
        status: 'completed',
      },
    ],
    requests: [],
  };
}

function createMockSupabaseFetch(
  state: MockSupabaseState,
  overrides: {
    forceOrgUpsertStatus?: number;
    forceSnapshotSaveApplied?: boolean;
    forceBackfillStatus?: number;
    forceVerifyParityRpcStatus?: number;
    forceVerifyParityRpcBody?: string;
    forceVerifySaveRpcStatus?: number;
    forceVerifySaveRpcBody?: string;
    forceRpcNetworkError?: boolean;
    forceInvalidLoginOk?: boolean;
    forceFailAccountLoginKey?: StagingAccountKey;
    forceAuthUserUuidByKey?: Partial<Record<StagingAccountKey, string>>;
    mutateAuditCountAfterStart?: boolean;
    forceResetDeleteFailTable?: string;
  } = {}
): typeof fetch {
  let fingerprintQueries = 0;

  return async (input, init) => {
    const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const method = (init?.method || 'GET').toUpperCase();
    const rawBody = typeof init?.body === 'string' ? init.body : undefined;
    const headersMap = new Map<string, string>();
    if (init?.headers) {
      const h = new Headers(init.headers);
      h.forEach((v, k) => headersMap.set(k.toLowerCase(), v));
    }

    if (!urlStr.startsWith(STAGING_URL)) {
      return fetch(input, init);
    }

    state.requests.push({ method, url: urlStr, body: rawBody });
    const parsed = new URL(urlStr);
    const path = parsed.pathname;

    // Auth endpoint
    if (path === '/auth/v1/token') {
      const payload = rawBody ? (JSON.parse(rawBody) as { email?: string; password?: string }) : {};
      const entry = (Object.keys(USER_EMAILS) as StagingAccountKey[]).find(
        (k) => USER_EMAILS[k] === payload.email
      );
      if (!entry) {
        if (overrides.forceInvalidLoginOk) {
          return new Response(
            JSON.stringify({ access_token: 'unexpected-token', user: { id: '00000000-0000-4000-8000-000000000099' } }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(JSON.stringify({ error: 'invalid_grant' }), {
          status: 400,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (overrides.forceFailAccountLoginKey === entry) {
        return new Response(JSON.stringify({ error: 'invalid_grant' }), {
          status: 401,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(
        JSON.stringify({
          access_token: `jwt-${entry}`,
          refresh_token: `ref-${entry}`,
          expires_in: 3600,
          user: {
            id: overrides.forceAuthUserUuidByKey?.[entry] ?? USER_UUIDS[entry],
            email: payload.email,
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    const authHeader = headersMap.get('authorization') || '';
    const apiKey = headersMap.get('apikey') || '';
    const isPrivileged = apiKey.startsWith('sb_secret_');
    const bearerEntry = (Object.keys(USER_EMAILS) as StagingAccountKey[]).find(
      (k) => authHeader === `Bearer jwt-${k}`
    );

    // Direct RPC endpoints
    if (path === '/rest/v1/rpc/verify_normalized_parity') {
      if (!isPrivileged) {
        if (overrides.forceRpcNetworkError) {
          throw new TypeError('Simulated network connection reset on verify_normalized_parity');
        }
        const status = overrides.forceVerifyParityRpcStatus ?? (bearerEntry ? 403 : 401);
        const body =
          overrides.forceVerifyParityRpcBody ??
          JSON.stringify({ code: '42501', message: 'permission denied for function verify_normalized_parity' });
        return new Response(body, { status, headers: { 'Content-Type': 'application/json' } });
      }
      const rpcBody = rawBody ? (JSON.parse(rawBody) as { p_organisation_id: string }) : { p_organisation_id: '' };
      return new Response(
        JSON.stringify([{ parity_status: 'PASS', parity_passed: true, org: rpcBody.p_organisation_id }]),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (path === '/rest/v1/rpc/save_workspace_with_audit') {
      if (!isPrivileged) {
        if (overrides.forceRpcNetworkError) {
          throw new TypeError('Simulated network connection reset on save_workspace_with_audit');
        }
        const status = overrides.forceVerifySaveRpcStatus ?? (bearerEntry ? 403 : 401);
        const body =
          overrides.forceVerifySaveRpcBody ??
          JSON.stringify({ code: '42501', message: 'permission denied for function save_workspace_with_audit' });
        return new Response(body, { status, headers: { 'Content-Type': 'application/json' } });
      }
      if (overrides.forceSnapshotSaveApplied === false) {
        return new Response(
          JSON.stringify([{ applied: false, current_revision: 0, conflict_message: 'Simulated conflict failure' }]),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      const body = JSON.parse(rawBody || '{}') as {
        p_organisation_id: string;
        p_expected_revision: number;
        p_payload: unknown;
        p_schema_version: number;
        p_checksum_sha256: string;
        p_updated_by: string;
        p_audit_events: Array<{ id: string }>;
      };
      const existing = state.snapshots.get(body.p_organisation_id);
      const nextRev = (existing?.revision ?? 0) + 1;
      state.snapshots.set(body.p_organisation_id, {
        organisation_id: body.p_organisation_id,
        revision: nextRev,
        schema_version: body.p_schema_version,
        checksum_sha256: body.p_checksum_sha256,
        updated_at: '2026-12-21T12:00:00Z',
        updated_by: body.p_updated_by,
        payload: body.p_payload,
      });
      for (const ev of body.p_audit_events) {
        state.auditEvents.push({ id: ev.id, organisation_id: body.p_organisation_id });
      }
      return new Response(
        JSON.stringify([{ applied: true, current_revision: nextRev, conflict_message: null, recorded_audit_count: body.p_audit_events.length }]),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (path === '/rest/v1/rpc/backfill_workspace_to_normalized') {
      if (overrides.forceBackfillStatus && overrides.forceBackfillStatus >= 400) {
        return new Response(JSON.stringify({ message: 'Backfill failed' }), {
          status: overrides.forceBackfillStatus,
        });
      }
      const body = JSON.parse(rawBody || '{}') as { p_organisation_id: string };
      const snap = state.snapshots.get(body.p_organisation_id)?.payload as Record<string, unknown> | undefined;
      if (snap) {
        state.normalizedCounts.set(body.p_organisation_id, {
          surveys: Array.isArray(snap.surveys) ? snap.surveys.length : 0,
          pax: Array.isArray(snap.passengerMeasurements) ? snap.passengerMeasurements.length : 0,
          bag: Array.isArray(snap.baggageMeasurements) ? snap.baggageMeasurements.length : 0,
          devices: Array.isArray(snap.devices) ? snap.devices.length : 0,
          calibrations: Array.isArray(snap.calibrationRecords) ? snap.calibrationRecords.length : 0,
          samplingPlans: snap.samplingPlans && typeof snap.samplingPlans === 'object' ? Object.keys(snap.samplingPlans).length : 0,
        });
      }
      return new Response(JSON.stringify({ status: 'completed' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    // Rest tables
    if (path === '/rest/v1/organisations') {
      if (method === 'POST') {
        if (overrides.forceOrgUpsertStatus) {
          return new Response(JSON.stringify({ message: 'Invalid column iata_code' }), {
            status: overrides.forceOrgUpsertStatus,
          });
        }
        const rows = JSON.parse(rawBody || '[]') as MockSupabaseState['organisations'];
        for (const r of rows) {
          const idx = state.organisations.findIndex((o) => o.id === r.id);
          if (idx >= 0) state.organisations[idx] = r;
          else state.organisations.push(r);
        }
        return new Response('', { status: 201 });
      }
      return new Response(JSON.stringify(state.organisations), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    if (path === '/rest/v1/organisation_memberships') {
      if (method === 'GET') {
        const userFilter = parsed.searchParams.get('user_id');
        const orgFilter = parsed.searchParams.get('organisation_id');
        let rows = state.memberships;
        if (userFilter?.startsWith('eq.')) {
          rows = rows.filter((m) => m.user_id === userFilter.slice(3));
        }
        if (orgFilter?.startsWith('eq.')) {
          rows = rows.filter((m) => m.organisation_id === orgFilter.slice(3));
        }
        return new Response(JSON.stringify(rows), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (method === 'POST' || method === 'PATCH' || method === 'PUT') {
        throw new Error(`Staging harness must NEVER create or modify organisation_memberships via ${method}!`);
      }
      if (method === 'DELETE') {
        return new Response('Refusing delete on organisation_memberships', { status: 403 });
      }
    }

    if (path === '/rest/v1/workspace_snapshots') {
      if (method === 'GET') {
        const orgEq = parsed.searchParams.get('organisation_id');
        let rows = Array.from(state.snapshots.values()).map(
          ({ payload: _ignored, ...rest }) => rest
        );
        if (orgEq?.startsWith('eq.')) {
          rows = rows.filter((s) => s.organisation_id === orgEq.slice(3));
        }
        return new Response(JSON.stringify(rows), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (method === 'DELETE') {
        const orgIn = parsed.searchParams.get('organisation_id') || '';
        const deleted = state.snapshots.size;
        if (orgIn.includes(NORTHSTAR_ORG_ID) && orgIn.includes(BLUEWING_ORG_ID)) {
          state.snapshots.clear();
          state.normalizedCounts.clear();
        }
        return new Response(null, {
          status: 204,
          headers: { 'Content-Range': `0-0/${deleted}` },
        });
      }
    }

    if (path === '/rest/v1/audit_migration_state' || path === '/rest/v1/legacy_audit_event_mappings') {
      if (method === 'DELETE') {
        return new Response(null, { status: 204, headers: { 'Content-Range': '0-0/0' } });
      }
      return new Response(JSON.stringify([]), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    if (path === '/rest/v1/audit_events') {
      if (method === 'DELETE') {
        throw new Error('Staging reset must NEVER delete from immutable audit_events!');
      }
      // Enforce simulated RLS for authenticated JWT calls
      const orgFilter = parsed.searchParams.get('organisation_id') || '';
      if (!isPrivileged && bearerEntry) {
        const activeOrgs = state.memberships
          .filter((m) => m.user_id === USER_UUIDS[bearerEntry] && m.status === 'active')
          .map((m) => m.organisation_id);
        const filtered = state.auditEvents.filter(
          (a) =>
            activeOrgs.includes(a.organisation_id) &&
            (!orgFilter.startsWith('eq.') || a.organisation_id === orgFilter.slice(3))
        );
        return new Response(JSON.stringify(filtered), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      let matching = state.auditEvents;
      if (orgFilter.startsWith('eq.')) {
        matching = matching.filter((a) => a.organisation_id === orgFilter.slice(3));
      }
      if (
        overrides.mutateAuditCountAfterStart &&
        state.requests.some(
          (r) => r.url.includes('/auth/v1/token') && r.body?.includes('nonexistent-staging-probe')
        )
      ) {
        matching = [...matching, { id: 'AUD-MUTATED', organisation_id: NORTHSTAR_ORG_ID }];
      }
      return new Response(JSON.stringify(matching.slice(0, 1)), {
        status: 200,
        headers: {
          'Content-Type': 'application/json',
          'Content-Range': `0-0/${matching.length}`,
        },
      });
    }

    // Mutable normalized / staging tables
    const normalizedTableKeyMap: Record<
      string,
      keyof {
        surveys: number;
        pax: number;
        bag: number;
        devices: number;
        calibrations: number;
        samplingPlans: number;
      }
    > = {
      '/rest/v1/surveys': 'surveys',
      '/rest/v1/passenger_measurements': 'pax',
      '/rest/v1/baggage_measurements': 'bag',
      '/rest/v1/devices': 'devices',
      '/rest/v1/calibration_records': 'calibrations',
      '/rest/v1/sampling_plans': 'samplingPlans',
    };

    if (method === 'GET' && path in normalizedTableKeyMap) {
      const countKey = normalizedTableKeyMap[path];
      if (!isPrivileged && bearerEntry) {
        const orgFilter = parsed.searchParams.get('organisation_id') || '';
        const targetOrg = orgFilter.startsWith('eq.') ? orgFilter.slice(3) : '';
        const allowed = state.memberships.some(
          (m) =>
            m.user_id === USER_UUIDS[bearerEntry] &&
            m.organisation_id === targetOrg &&
            m.status === 'active'
        );
        return new Response(JSON.stringify(allowed ? [{ id: 'allowed' }] : []), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      const orgParam = parsed.searchParams.get('organisation_id') || '';
      let total = 0;
      if (orgParam.startsWith('eq.')) {
        total = state.normalizedCounts.get(orgParam.slice(3))?.[countKey] ?? 0;
      } else {
        for (const v of state.normalizedCounts.values()) total += v[countKey];
      }
      return new Response(JSON.stringify([]), {
        status: 200,
        headers: {
          'Content-Type': 'application/json',
          'Content-Range': `0-0/${total}`,
        },
      });
    }

    if (path === '/rest/v1/migration_history') {
      if (method === 'DELETE') {
        throw new Error('Staging reset must NEVER delete from migration_history!');
      }
      if (method === 'GET') {
        return new Response(JSON.stringify(state.migrationHistory), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
    }

    if (
      method === 'DELETE' &&
      [
        '/rest/v1/reports',
        '/rest/v1/quality_issues',
        '/rest/v1/baggage_measurements',
        '/rest/v1/passenger_measurements',
        '/rest/v1/sampling_plans',
        '/rest/v1/calibration_records',
        '/rest/v1/devices',
        '/rest/v1/surveys',
        '/rest/v1/station_telemetry_events',
      ].includes(path)
    ) {
      const tableName = path.replace('/rest/v1/', '');
      if (overrides.forceResetDeleteFailTable === tableName) {
        return new Response(JSON.stringify({ message: `Simulated delete failure on ${tableName}` }), {
          status: 500,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(null, { status: 204, headers: { 'Content-Range': '0-0/0' } });
    }

    if (
      method === 'GET' &&
      ['/rest/v1/reports', '/rest/v1/quality_issues'].includes(path)
    ) {
      return new Response(JSON.stringify([]), {
        status: 200,
        headers: { 'Content-Type': 'application/json', 'Content-Range': '0-0/0' },
      });
    }

    return new Response(JSON.stringify({ error: `Unhandled mock path ${method} ${path}` }), {
      status: 404,
      headers: { 'Content-Type': 'application/json' },
    });
  };
}

describe('Stage F.2.1 Staging Test Harness & Synthetic Seed Suite', () => {
  let server: Server;
  let expressBaseUrl: string;
  let backend: InMemoryTestWorkspaceBackend;

  before(async () => {
    backend = new InMemoryTestWorkspaceBackend();
    const dataset = buildTwoOrgSyntheticStagingDataset();

    backend.seedMembership({
      userId: USER_UUIDS.ADMIN_A,
      organisationId: NORTHSTAR_ORG_ID,
      organisationName: 'Northstar Airways — STAGING',
      role: 'Administrator',
      status: 'active',
    });
    backend.seedMembership({
      userId: USER_UUIDS.MANAGER_A,
      organisationId: NORTHSTAR_ORG_ID,
      organisationName: 'Northstar Airways — STAGING',
      role: 'Survey Manager',
      status: 'active',
    });
    backend.seedMembership({
      userId: USER_UUIDS.COLLECTOR_A,
      organisationId: NORTHSTAR_ORG_ID,
      organisationName: 'Northstar Airways — STAGING',
      role: 'Data Collector',
      status: 'active',
    });
    backend.seedMembership({
      userId: USER_UUIDS.ANALYST_A,
      organisationId: NORTHSTAR_ORG_ID,
      organisationName: 'Northstar Airways — STAGING',
      role: 'Data Analyst',
      status: 'active',
    });
    backend.seedMembership({
      userId: USER_UUIDS.REVIEWER_A,
      organisationId: NORTHSTAR_ORG_ID,
      organisationName: 'Northstar Airways — STAGING',
      role: 'Reviewer',
      status: 'active',
    });
    backend.seedMembership({
      userId: USER_UUIDS.ADMIN_B,
      organisationId: BLUEWING_ORG_ID,
      organisationName: 'Bluewing Airways — STAGING',
      role: 'Administrator',
      status: 'active',
    });
    backend.seedMembership({
      userId: USER_UUIDS.COLLECTOR_B,
      organisationId: BLUEWING_ORG_ID,
      organisationName: 'Bluewing Airways — STAGING',
      role: 'Data Collector',
      status: 'active',
    });
    backend.seedMembership({
      userId: USER_UUIDS.REVOKED_USER,
      organisationId: NORTHSTAR_ORG_ID,
      organisationName: 'Northstar Airways — STAGING',
      role: 'Data Collector',
      status: 'revoked',
    });

    await backend.saveWorkspaceWithAudit({
      organisationId: NORTHSTAR_ORG_ID,
      expectedRevision: 0,
      payload: dataset.organisations[0].payload,
      schemaVersion: 2,
      updatedBy: USER_UUIDS.ADMIN_A,
      actorRole: 'Administrator',
      auditEvents: [
        {
          id: 'AUD-SEED-NS-INIT',
          action: 'Survey Created',
          entityType: 'workspace_snapshot',
          entityId: NORTHSTAR_ORG_ID,
          summary: 'Northstar seeded snapshot',
        },
      ],
    });

    await backend.saveWorkspaceWithAudit({
      organisationId: BLUEWING_ORG_ID,
      expectedRevision: 0,
      payload: dataset.organisations[1].payload,
      schemaVersion: 2,
      updatedBy: USER_UUIDS.ADMIN_B,
      actorRole: 'Administrator',
      auditEvents: [
        {
          id: 'AUD-SEED-BW-INIT',
          action: 'Survey Created',
          entityType: 'workspace_snapshot',
          entityId: BLUEWING_ORG_ID,
          summary: 'Bluewing seeded snapshot',
        },
      ],
    });

    const stagingServerConfig = readSupabaseServerConfig({
      APP_ENV: 'staging',
      NODE_ENV: 'staging',
      SUPABASE_URL: STAGING_URL,
      SUPABASE_PROJECT_REF: STAGING_PROJECT_REF,
      ALLOWED_STAGING_PROJECT_REF: STAGING_PROJECT_REF,
      PROHIBITED_PRODUCTION_PROJECT_REF: PROD_PROJECT_REF,
      SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_staging_test_key_123456',
      SUPABASE_SECRET_KEY: 'sb_secret_staging_test_key_987654',
    });

    const { app } = createServerApp({
      workspaceBackend: backend,
      supabaseConfigOverride: stagingServerConfig,
      signInOverride: async (email) => {
        const entry = (Object.keys(USER_EMAILS) as StagingAccountKey[]).find(
          (k) => USER_EMAILS[k] === email
        );
        if (!entry) {
          return { ok: false, status: 401, error: 'Invalid credentials' };
        }
        return {
          ok: true,
          session: {
            accessToken: `express-jwt-${entry}`,
            refreshToken: `express-ref-${entry}`,
            expiresIn: 3600,
            user: { id: USER_UUIDS[entry], email },
          },
        };
      },
      verifyTokenOverride: async (authHeader) => {
        const token = (authHeader || '').replace(/^Bearer\s+/i, '').trim();
        const entry = (Object.keys(USER_EMAILS) as StagingAccountKey[]).find(
          (k) => token === `express-jwt-${k}`
        );
        if (!entry) {
          return { ok: false, status: 401, error: 'Unauthorized' };
        }
        return {
          ok: true,
          token,
          user: { id: USER_UUIDS[entry], email: USER_EMAILS[entry] },
        };
      },
    });

    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = server.address() as AddressInfo;
    expressBaseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('wires 104 complete flight manifests into Northstar sampling plan with full dataset counts', () => {
    const dataset = buildTwoOrgSyntheticStagingDataset();
    assert.equal(dataset.summary.northstarSurveyCount, 3);
    assert.equal(dataset.summary.northstarPaxCount, 2050);
    assert.equal(dataset.summary.northstarBaggageCount, 2040);
    assert.equal(dataset.summary.northstarFlightCount, 104);
    assert.equal(dataset.summary.northstarDeviceCount, 3);
    assert.equal(dataset.summary.northstarCalibrationCount, 3);
    assert.equal(dataset.summary.bluewingSurveyCount, 1);
    assert.equal(dataset.summary.bluewingPaxCount, 80);

    const ratioCfg =
      dataset.organisations[0].payload.samplingPlans['srv-ns-pax-2026']?.allAdultRatioConfig;
    assert.ok(ratioCfg);
    assert.equal(ratioCfg.mode, 'alternative_custom');
    assert.equal(ratioCfg.evidenceType, 'complete_flight_manifest');
    assert.equal(ratioCfg.importedFlightRecords?.length, 104);
    assert.equal(ratioCfg.representativeFlightCount, 104);
  });

  it('parses CLI mode flags strictly without ambiguity', () => {
    assert.deepEqual(parseCliMode(['--seed']), { ok: true, mode: 'seed', confirmReset: false });
    assert.deepEqual(parseCliMode(['--seed-only']), { ok: true, mode: 'seed', confirmReset: false });
    assert.deepEqual(parseCliMode(['--verify']), { ok: true, mode: 'verify', confirmReset: false });
    assert.deepEqual(parseCliMode(['--reset', '--confirm-staging-reset']), {
      ok: true,
      mode: 'reset',
      confirmReset: true,
    });
    assert.equal(parseCliMode([]).ok, false);
    assert.equal(parseCliMode(['--seed', '--verify']).ok, false);
  });

  it('blocks missing staging configuration, wrong APP_ENV, VITE secret leak, or production project ref', () => {
    const missing = validateStagingConfig({}, 'verify');
    assert.equal(missing.status, 'BLOCKED');
    assert.ok(missing.missingEnvVars.includes('SUPABASE_URL'));

    const prodBlocked = validateStagingConfig(
      {
        ...makeCompleteStagingEnv(expressBaseUrl),
        APP_ENV: 'production',
      },
      'verify'
    );
    assert.equal(prodBlocked.status, 'BLOCKED');

    const prodRefBlocked = validateStagingConfig(
      {
        ...makeCompleteStagingEnv(expressBaseUrl),
        SUPABASE_URL: `https://${PROD_PROJECT_REF}.supabase.co`,
        SUPABASE_PROJECT_REF: PROD_PROJECT_REF,
      },
      'verify'
    );
    assert.equal(prodRefBlocked.status, 'BLOCKED');

    const viteLeakBlocked = validateStagingConfig(
      {
        ...makeCompleteStagingEnv(expressBaseUrl),
        VITE_SUPABASE_SECRET_KEY: 'sb_secret_leaked',
      },
      'verify'
    );
    assert.equal(viteLeakBlocked.status, 'BLOCKED');

    const singleActorBlocked = validateStagingConfig(
      {
        APP_ENV: 'staging',
        NODE_ENV: 'staging',
        SUPABASE_URL: STAGING_URL,
        SUPABASE_PROJECT_REF: STAGING_PROJECT_REF,
        ALLOWED_STAGING_PROJECT_REF: STAGING_PROJECT_REF,
        SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_staging_test_key_123456',
        SUPABASE_SECRET_KEY: 'sb_secret_staging_test_key_987654',
        STAGING_SEED_ACTOR_UUID: USER_UUIDS.ADMIN_A,
      },
      'seed'
    );
    assert.equal(singleActorBlocked.status, 'BLOCKED');
  });

  it('classifies direct RPC PGRST202/404/400/500/200 as FAIL and only genuine 401/403 denial as PASS', () => {
    assert.equal(
      classifyDirectRpcSecurityResponse(404, '{"code":"PGRST202","message":"Could not find the function"}').status,
      'FAIL'
    );
    assert.equal(
      classifyDirectRpcSecurityResponse(400, '{"code":"22P02","message":"invalid input syntax for type uuid"}').status,
      'FAIL'
    );
    assert.equal(
      classifyDirectRpcSecurityResponse(200, '[{"parity_passed":true}]').status,
      'FAIL'
    );
    assert.equal(
      classifyDirectRpcSecurityResponse(500, '{"message":"internal error"}').status,
      'FAIL'
    );
    assert.equal(
      classifyDirectRpcSecurityResponse(401, '{"code":"42501","message":"permission denied"}').status,
      'PASS'
    );
    assert.equal(
      classifyDirectRpcSecurityResponse(403, '{"code":"42501","message":"permission denied"}').status,
      'PASS'
    );
  });

  it('seeds two organisations with schema-valid payload, separate admin actors, idempotency, and fail-fast checks', async () => {
    const state = createInitialMockSupabaseState();
    const mockFetch = createMockSupabaseFetch(state);
    const env = makeCompleteStagingEnv(expressBaseUrl);

    const seedRes1 = await runStagingSeed({
      env,
      fetchImpl: mockFetch,
      logger: { log: () => {}, warn: () => {}, error: () => {} },
    });
    assert.equal(seedRes1.status, 'PASS');
    assert.equal(seedRes1.exitCode, 0);
    assert.equal(seedRes1.organisations.length, 2);
    assert.equal(seedRes1.organisations[0].snapshotAction, 'inserted');
    assert.equal(seedRes1.organisations[0].counts.surveys, 3);
    assert.equal(seedRes1.organisations[0].counts.passengerMeasurements, 2050);
    assert.equal(seedRes1.organisations[0].counts.baggageMeasurements, 2040);
    assert.equal(seedRes1.organisations[1].counts.surveys, 1);
    assert.equal(seedRes1.organisations[1].counts.passengerMeasurements, 80);

    // Confirm no iata_code was ever sent; airline_codes was used
    const orgUpsertReq = state.requests.find((r) => r.url.includes('/rest/v1/organisations'));
    assert.ok(orgUpsertReq?.body?.includes('airline_codes'));
    assert.equal(orgUpsertReq?.body?.includes('iata_code'), false);

    // Repeat seed must be strictly idempotent (zero extra audit events written)
    const auditBeforeRepeat = state.auditEvents.length;
    const seedRes2 = await runStagingSeed({
      env,
      fetchImpl: mockFetch,
      logger: { log: () => {}, warn: () => {}, error: () => {} },
    });
    assert.equal(seedRes2.status, 'PASS');
    assert.equal(seedRes2.organisations[0].snapshotAction, 'unchanged_skipped');
    assert.equal(seedRes2.organisations[1].snapshotAction, 'unchanged_skipped');
    assert.equal(state.auditEvents.length, auditBeforeRepeat);

    // Seed fail-fast on backfill or snapshot failure
    const failingBackfillState = createInitialMockSupabaseState();
    const failSeed = await runStagingSeed({
      env,
      fetchImpl: createMockSupabaseFetch(failingBackfillState, { forceBackfillStatus: 500 }),
      logger: { log: () => {}, warn: () => {}, error: () => {} },
    });
    assert.equal(failSeed.status, 'FAIL');
    assert.equal(failSeed.exitCode, 1);
  });

  it('runs complete read-only verify matrix against real Express cookies & Supabase roles with unchanged DB fingerprint', async () => {
    const state = createInitialMockSupabaseState();
    const mockFetch = createMockSupabaseFetch(state);
    const env = makeCompleteStagingEnv(expressBaseUrl);

    // First seed mock DB state
    const seedRes = await runStagingSeed({
      env,
      fetchImpl: mockFetch,
      logger: { log: () => {}, warn: () => {}, error: () => {} },
    });
    assert.equal(seedRes.status, 'PASS');

    const reqCountBeforeVerify = state.requests.length;
    const report = await runStagingVerify({
      env,
      fetchImpl: mockFetch,
      logger: { log: () => {}, warn: () => {}, error: () => {} },
    });

    assert.equal(report.status, 'PASS');
    assert.equal(report.exitCode, 0);
    assert.equal(report.summary.fail, 0);
    assert.equal(report.summary.blocked, 0);
    assert.ok(report.beforeFingerprint);
    assert.equal(report.beforeFingerprint, report.afterFingerprint);

    // Ensure no DELETE/PUT/PATCH or mutating table POST happened during verify
    const verifySupaReqs = state.requests.slice(reqCountBeforeVerify);
    for (const r of verifySupaReqs) {
      assert.notEqual(r.method, 'DELETE');
      assert.notEqual(r.method, 'PUT');
      assert.notEqual(r.method, 'PATCH');
    }

    // Verify key matrix checks executed and passed
    const checkIds = new Set(report.checks.map((c) => c.id));
    for (const expectedId of [
      'auth-invalid-login',
      'rpc-parity-anon',
      'rpc-save-anon',
      'rpc-parity-admin_a',
      'rpc-save-admin_a',
      'exp-admin-a-org-a',
      'exp-admin-a-org-b',
      'exp-admin-b-org-b',
      'exp-admin-b-org-a',
      'exp-manager-a-org-a',
      'exp-collector-a-org-a',
      'exp-analyst-a-org-a',
      'exp-reviewer-a-org-a',
      'exp-revoked-org-a',
      'exp-unauth-org-a',
      'spoof-requester-id',
      'spoof-role-admin-a',
      'spoof-collector-actor-role',
      'spoof-workspace-updated-by',
      'rls-admin-a-reads-bluewing-surveys',
      'rls-collector-b-reads-northstar-pax',
      'ro-after-fingerprint',
    ]) {
      const found = report.checks.find((c) => c.id === expectedId);
      assert.ok(found, `Missing verify check ${expectedId}`);
      assert.equal(found.status, 'PASS', `Expected ${expectedId} to PASS, got ${found.status}: ${found.actual}`);
    }
    assert.ok(checkIds.size >= 35);
  });

  it('fails verify cleanly on PGRST202 signature mismatch, account login error, or DB mutation during verify', async () => {
    const env = makeCompleteStagingEnv(expressBaseUrl);

    // Case 1: PGRST202 wrong RPC signature MUST FAIL, never PASS
    const statePgrst = createInitialMockSupabaseState();
    const fetchPgrst = createMockSupabaseFetch(statePgrst, {
      forceVerifyParityRpcStatus: 404,
      forceVerifyParityRpcBody: '{"code":"PGRST202","message":"Could not find the function"}',
    });
    await runStagingSeed({
      env,
      fetchImpl: fetchPgrst,
      logger: { log: () => {}, warn: () => {}, error: () => {} },
    });
    const pgrstReport = await runStagingVerify({
      env,
      fetchImpl: fetchPgrst,
      logger: { log: () => {}, warn: () => {}, error: () => {} },
    });
    assert.equal(pgrstReport.status, 'FAIL');
    assert.equal(pgrstReport.exitCode, 1);
    const anonParity = pgrstReport.checks.find((c) => c.id === 'rpc-parity-anon');
    assert.equal(anonParity?.status, 'FAIL');

    // Case 2: Required staging account cannot sign in -> FAIL
    const stateBadAuth = createInitialMockSupabaseState();
    const fetchBadAuth = createMockSupabaseFetch(stateBadAuth, {
      forceFailAccountLoginKey: 'COLLECTOR_A',
    });
    await runStagingSeed({
      env,
      fetchImpl: fetchBadAuth,
      logger: { log: () => {}, warn: () => {}, error: () => {} },
    });
    const badAuthReport = await runStagingVerify({
      env,
      fetchImpl: fetchBadAuth,
      logger: { log: () => {}, warn: () => {}, error: () => {} },
    });
    assert.equal(badAuthReport.status, 'FAIL');
    assert.equal(
      badAuthReport.checks.find((c) => c.id === 'auth-collector_a')?.status,
      'FAIL'
    );

    // Case 3: DB mutation detected between before and after fingerprint -> FAIL
    const stateMutated = createInitialMockSupabaseState();
    const fetchMutated = createMockSupabaseFetch(stateMutated, {
      mutateAuditCountAfterStart: true,
    });
    await runStagingSeed({
      env,
      fetchImpl: fetchMutated,
      logger: { log: () => {}, warn: () => {}, error: () => {} },
    });
    const mutReport = await runStagingVerify({
      env,
      fetchImpl: fetchMutated,
      logger: { log: () => {}, warn: () => {}, error: () => {} },
    });
    assert.equal(mutReport.status, 'FAIL');
    assert.equal(
      mutReport.checks.find((c) => c.id === 'ro-after-fingerprint')?.status,
      'FAIL'
    );

    // Case 4: Invalid login probe unexpectedly returning 200 -> FAIL
    const stateInvalidLoginOk = createInitialMockSupabaseState();
    const fetchInvalidLoginOk = createMockSupabaseFetch(stateInvalidLoginOk, {
      forceInvalidLoginOk: true,
    });
    await runStagingSeed({
      env,
      fetchImpl: fetchInvalidLoginOk,
      logger: { log: () => {}, warn: () => {}, error: () => {} },
    });
    const invalidLoginReport = await runStagingVerify({
      env,
      fetchImpl: fetchInvalidLoginOk,
      logger: { log: () => {}, warn: () => {}, error: () => {} },
    });
    assert.equal(invalidLoginReport.status, 'FAIL');
    assert.equal(
      invalidLoginReport.checks.find((c) => c.id === 'auth-invalid-login')?.status,
      'FAIL'
    );
  });

  it('refuses staging:reset without confirmation or in non-staging, and scopes deletes strictly to staging orgs', async () => {
    const env = makeCompleteStagingEnv(expressBaseUrl);
    const state = createInitialMockSupabaseState();
    const mockFetch = createMockSupabaseFetch(state);

    // Without confirmation flag -> BLOCKED
    const unconfirmed = await runStagingReset(['--reset'], {
      env,
      fetchImpl: mockFetch,
      logger: { log: () => {}, warn: () => {}, error: () => {} },
    });
    assert.equal(unconfirmed.status, 'BLOCKED');
    assert.equal(unconfirmed.exitCode, 2);

    // Non-staging APP_ENV -> BLOCKED
    const prodBlocked = await runStagingReset(['--reset', '--confirm-staging-reset'], {
      env: { ...env, APP_ENV: 'production' },
      fetchImpl: mockFetch,
      logger: { log: () => {}, warn: () => {}, error: () => {} },
    });
    assert.equal(prodBlocked.status, 'BLOCKED');
    assert.equal(prodBlocked.exitCode, 2);

    // Valid staging reset with confirmation -> PASS and strict org scope
    const confirmed = await runStagingReset(['--reset', '--confirm-staging-reset'], {
      env,
      fetchImpl: mockFetch,
      logger: { log: () => {}, warn: () => {}, error: () => {} },
    });
    assert.equal(confirmed.status, 'PASS');
    assert.equal(confirmed.exitCode, 0);

    const deleteReqs = state.requests.filter((r) => r.method === 'DELETE');
    assert.ok(deleteReqs.length >= 10);
    for (const d of deleteReqs) {
      assert.ok(
        d.url.includes(`organisation_id=in.(${NORTHSTAR_ORG_ID},${BLUEWING_ORG_ID})`),
        `Unscoped DELETE detected: ${d.url}`
      );
      assert.equal(d.url.includes('/audit_events'), false);
      assert.equal(d.url.includes('/organisations'), false);
      assert.equal(d.url.includes('/organisation_memberships'), false);
      assert.equal(d.url.includes('/migration_history'), false);
    }

    // Check payload checksum helper remains deterministic
    const dataset = buildTwoOrgSyntheticStagingDataset();
    assert.equal(
      computePayloadChecksumSha256(dataset.organisations[0].payload).length,
      64
    );
  });

  it('Stage F.2.2 Correction A: requires SQLSTATE 42501 with insufficient-privilege denial and rejects unrelated 403, invalid-auth 401, generic 401, and network errors', async () => {
    // 1. Verified 403 with SQLSTATE 42501 and insufficient-privilege phrasing -> PASS
    assert.equal(
      classifyDirectRpcSecurityResponse(
        403,
        '{"code":"42501","details":null,"hint":null,"message":"permission denied for function verify_normalized_parity"}'
      ).status,
      'PASS'
    );
    assert.equal(
      classifyDirectRpcSecurityResponse(
        403,
        '{"code":"42501","message":"insufficient_privilege: Direct client execution of workspace commit RPC is prohibited."}'
      ).status,
      'PASS'
    );

    // 2. HTTP 403 with unrelated errors or missing 42501 -> FAIL
    assert.equal(
      classifyDirectRpcSecurityResponse(403, '{"code":"42P01","message":"relation does not exist"}').status,
      'FAIL'
    );
    assert.equal(
      classifyDirectRpcSecurityResponse(403, '{"message":"Forbidden by reverse proxy"}').status,
      'FAIL'
    );
    assert.equal(classifyDirectRpcSecurityResponse(403, '').status, 'FAIL');
    assert.equal(
      classifyDirectRpcSecurityResponse(
        403,
        '{"code":"42501","message":"new row violates row-level security policy"}'
      ).status,
      'FAIL'
    );

    // 3. HTTP 401 caused by invalid authentication / JWT errors -> FAIL (never PASS)
    assert.equal(
      classifyDirectRpcSecurityResponse(
        401,
        '{"code":"PGRST301","message":"JWSError JWSInvalidSignature"}'
      ).status,
      'FAIL'
    );
    assert.equal(
      classifyDirectRpcSecurityResponse(401, '{"message":"Invalid JWT"}').status,
      'FAIL'
    );
    assert.equal(
      classifyDirectRpcSecurityResponse(401, '{"message":"JWT expired"}').status,
      'FAIL'
    );
    assert.equal(
      classifyDirectRpcSecurityResponse(401, '{"message":"No API key found in request"}').status,
      'FAIL'
    );

    // 4. HTTP 401 without a verified SQLSTATE 42501 permission error -> FAIL (never PASS)
    assert.equal(
      classifyDirectRpcSecurityResponse(401, '{"message":"Unauthorized"}').status,
      'FAIL'
    );
    assert.equal(classifyDirectRpcSecurityResponse(401, '').status, 'FAIL');
    assert.equal(
      classifyDirectRpcSecurityResponse(401, '{"message":"permission denied"}').status,
      'FAIL'
    );

    // 5. Invalid RPC probes in runStagingVerify (unrelated 403, invalid-JWT 401, network failure) MUST FAIL
    const env = makeCompleteStagingEnv(expressBaseUrl);

    const stateUnrelated403 = createInitialMockSupabaseState();
    const fetchUnrelated403 = createMockSupabaseFetch(stateUnrelated403, {
      forceVerifyParityRpcStatus: 403,
      forceVerifyParityRpcBody: '{"message":"Forbidden by gateway"}',
    });
    await runStagingSeed({
      env,
      fetchImpl: fetchUnrelated403,
      logger: { log: () => {}, warn: () => {}, error: () => {} },
    });
    const report403 = await runStagingVerify({
      env,
      fetchImpl: fetchUnrelated403,
      logger: { log: () => {}, warn: () => {}, error: () => {} },
    });
    assert.equal(report403.status, 'FAIL');
    assert.equal(report403.checks.find((c) => c.id === 'rpc-parity-admin_a')?.status, 'FAIL');

    const stateJwt401 = createInitialMockSupabaseState();
    const fetchJwt401 = createMockSupabaseFetch(stateJwt401, {
      forceVerifySaveRpcStatus: 401,
      forceVerifySaveRpcBody: '{"code":"PGRST301","message":"Invalid JWT"}',
    });
    await runStagingSeed({
      env,
      fetchImpl: fetchJwt401,
      logger: { log: () => {}, warn: () => {}, error: () => {} },
    });
    const reportJwt401 = await runStagingVerify({
      env,
      fetchImpl: fetchJwt401,
      logger: { log: () => {}, warn: () => {}, error: () => {} },
    });
    assert.equal(reportJwt401.status, 'FAIL');
    assert.equal(reportJwt401.checks.find((c) => c.id === 'rpc-save-anon')?.status, 'FAIL');

    const stateNetErr = createInitialMockSupabaseState();
    const fetchNetErr = createMockSupabaseFetch(stateNetErr, {
      forceRpcNetworkError: true,
    });
    await runStagingSeed({
      env,
      fetchImpl: fetchNetErr,
      logger: { log: () => {}, warn: () => {}, error: () => {} },
    });
    const reportNetErr = await runStagingVerify({
      env,
      fetchImpl: fetchNetErr,
      logger: { log: () => {}, warn: () => {}, error: () => {} },
    });
    assert.equal(reportNetErr.status, 'FAIL');
    assert.equal(reportNetErr.checks.find((c) => c.id === 'rpc-parity-anon')?.status, 'FAIL');
    assert.equal(reportNetErr.checks.find((c) => c.id === 'rpc-save-anon')?.status, 'FAIL');
  });

  it('Stage F.2.2 Correction B: verifies pre-provisioned memberships without ever creating/updating them and fails fast on missing/wrong memberships', async () => {
    const env = makeCompleteStagingEnv(expressBaseUrl);
    const noopLogger = { log: () => {}, warn: () => {}, error: () => {} };

    // 1. Complete pre-provisioned memberships succeed with ZERO mutating membership calls
    const validState = createInitialMockSupabaseState();
    const validRes = await runStagingSeed({
      env,
      fetchImpl: createMockSupabaseFetch(validState),
      logger: noopLogger,
    });
    assert.equal(validRes.status, 'PASS');
    const membershipWrites = validState.requests.filter(
      (r) =>
        r.url.includes('/rest/v1/organisation_memberships') &&
        r.method !== 'GET'
    );
    assert.equal(membershipWrites.length, 0);

    // Helper verifying failure prevents snapshot save & normalized backfill and leaks no secrets
    const assertMembershipFailure = async (
      mutate: (s: MockSupabaseState) => void,
      expectedFragments: string[]
    ) => {
      const s = createInitialMockSupabaseState();
      mutate(s);
      const logged: string[] = [];
      const res = await runStagingSeed({
        env,
        fetchImpl: createMockSupabaseFetch(s),
        logger: {
          log: (m) => logged.push(m),
          warn: (m) => logged.push(m),
          error: (m) => logged.push(m),
        },
      });
      assert.equal(res.status, 'FAIL');
      assert.equal(res.exitCode, 1);
      const combined = [...res.reasons, ...logged].join('\n');
      for (const frag of expectedFragments) {
        assert.ok(
          combined.includes(frag),
          `Expected failure output to include '${frag}', got: ${combined}`
        );
      }
      // Must stop before saving snapshots or backfilling normalized tables
      assert.equal(
        s.requests.some((r) => r.url.includes('/rest/v1/rpc/save_workspace_with_audit')),
        false
      );
      assert.equal(
        s.requests.some((r) => r.url.includes('/rest/v1/rpc/backfill_workspace_to_normalized')),
        false
      );
      // Must never write memberships or leak passwords / tokens
      assert.equal(
        s.requests.some(
          (r) => r.url.includes('/rest/v1/organisation_memberships') && r.method !== 'GET'
        ),
        false
      );
      for (const secret of [
        env.STAGING_ADMIN_A_PASSWORD,
        env.STAGING_COLLECTOR_A_PASSWORD,
        env.STAGING_REVOKED_USER_PASSWORD,
        'jwt-ADMIN_A',
      ]) {
        assert.equal(combined.includes(secret), false, 'Secret leaked into seed failure output');
      }
    };

    // 2. Missing Admin A membership fails
    await assertMembershipFailure(
      (s) => {
        s.memberships = s.memberships.filter((m) => m.user_id !== USER_UUIDS.ADMIN_A);
      },
      ['Admin A (Northstar)', NORTHSTAR_ORG_ID, 'Administrator', 'active']
    );

    // 3. Missing Admin B membership fails
    await assertMembershipFailure(
      (s) => {
        s.memberships = s.memberships.filter((m) => m.user_id !== USER_UUIDS.ADMIN_B);
      },
      ['Admin B (Bluewing)', BLUEWING_ORG_ID, 'Administrator', 'active']
    );

    // 4. Wrong organisation for Collector A fails
    await assertMembershipFailure(
      (s) => {
        s.memberships = s.memberships.map((m) =>
          m.user_id === USER_UUIDS.COLLECTOR_A
            ? { ...m, organisation_id: BLUEWING_ORG_ID }
            : m
        );
      },
      ['Data Collector A (Northstar)', NORTHSTAR_ORG_ID, 'Data Collector', 'active']
    );

    // 5. Wrong role for Analyst A fails
    await assertMembershipFailure(
      (s) => {
        s.memberships = s.memberships.map((m) =>
          m.user_id === USER_UUIDS.ANALYST_A ? { ...m, role: 'Administrator' } : m
        );
      },
      ['Data Analyst A (Northstar)', 'Data Analyst', 'Administrator']
    );

    // 6. Revoked user configured as active fails
    await assertMembershipFailure(
      (s) => {
        s.memberships = s.memberships.map((m) =>
          m.user_id === USER_UUIDS.REVOKED_USER ? { ...m, status: 'active' } : m
        );
      },
      ['Revoked Membership User (Optional)', 'revoked', 'active']
    );
  });

  it('Stage F.2.2 Correction C: preserves migration_history, organisations, memberships, and audit_events while resetting only approved mutable tables', async () => {
    const env = makeCompleteStagingEnv(expressBaseUrl);
    const state = createInitialMockSupabaseState();
    state.organisations.push({
      id: NORTHSTAR_ORG_ID,
      name: 'Northstar Airways — STAGING',
      airline_codes: ['NS'],
      regulatory_framework: 'EASA CAT.POL.MAB.100(e)',
      status: 'active',
    });
    state.auditEvents.push({ id: 'AUD-PRESERVE-001', organisation_id: NORTHSTAR_ORG_ID });
    const initialHistoryCount = state.migrationHistory.length;
    const initialOrgCount = state.organisations.length;
    const initialMembershipCount = state.memberships.length;
    const initialAuditCount = state.auditEvents.length;

    const resetRes = await runStagingReset(['--reset', '--confirm-staging-reset'], {
      env,
      fetchImpl: createMockSupabaseFetch(state),
      logger: { log: () => {}, warn: () => {}, error: () => {} },
    });

    assert.equal(resetRes.status, 'PASS');
    assert.equal(resetRes.exitCode, 0);
    assert.equal(
      resetRes.clearedTables.some((t) => t.table === 'migration_history'),
      false
    );
    assert.deepEqual(
      resetRes.clearedTables.map((t) => t.table),
      [
        'legacy_audit_event_mappings',
        'audit_migration_state',
        'reports',
        'quality_issues',
        'baggage_measurements',
        'passenger_measurements',
        'sampling_plans',
        'calibration_records',
        'devices',
        'surveys',
        'workspace_snapshots',
        'station_telemetry_events',
      ]
    );
    assert.ok(
      resetRes.preservedNotice.some((n) => n.includes('migration_history'))
    );
    assert.equal(state.migrationHistory.length, initialHistoryCount);
    assert.equal(state.organisations.length, initialOrgCount);
    assert.equal(state.memberships.length, initialMembershipCount);
    assert.equal(state.auditEvents.length, initialAuditCount);

    // Deletion failure must report FAIL (exit code 1)
    const failState = createInitialMockSupabaseState();
    const failReset = await runStagingReset(['--reset', '--confirm-staging-reset'], {
      env,
      fetchImpl: createMockSupabaseFetch(failState, {
        forceResetDeleteFailTable: 'surveys',
      }),
      logger: { log: () => {}, warn: () => {}, error: () => {} },
    });
    assert.equal(failReset.status, 'FAIL');
    assert.equal(failReset.exitCode, 1);
  });

  it('Stage F.2.3: enforces complete Phases A-D preflight with zero database writes on any failure and preserves idempotent mutations in Phase E', async () => {
    const baseEnv = makeCompleteStagingEnv(expressBaseUrl);
    const noopLogger = { log: () => {}, warn: () => {}, error: () => {} };

    const getDbWrites = (state: MockSupabaseState) =>
      state.requests.filter((r) => r.url.includes('/rest/v1/') && r.method !== 'GET');

    const assertZeroDbWritesOnPreflightFailure = async (opts: {
      envOverride?: Record<string, string | undefined>;
      mutateState?: (s: MockSupabaseState) => void;
      fetchOverrides?: Parameters<typeof createMockSupabaseFetch>[1];
      expectedStatus?: 'FAIL' | 'BLOCKED';
      expectedExitCode?: number;
      expectedReasonFragment: string;
    }) => {
      const s = createInitialMockSupabaseState();
      if (opts.mutateState) opts.mutateState(s);
      const effectiveEnv = opts.envOverride ?? baseEnv;
      const logged: string[] = [];
      const res = await runStagingSeed({
        env: effectiveEnv,
        fetchImpl: createMockSupabaseFetch(s, opts.fetchOverrides),
        logger: {
          log: (m) => logged.push(m),
          warn: (m) => logged.push(m),
          error: (m) => logged.push(m),
        },
      });
      assert.equal(res.status, opts.expectedStatus ?? 'FAIL');
      assert.equal(res.exitCode, opts.expectedExitCode ?? 1);
      const dbWrites = getDbWrites(s);
      assert.equal(
        dbWrites.length,
        0,
        `Expected ZERO database writes on preflight failure, found: ${JSON.stringify(dbWrites)}`
      );
      assert.equal(s.organisations.length, 0);
      assert.equal(s.snapshots.size, 0);
      assert.equal(s.normalizedCounts.size, 0);
      assert.equal(s.auditEvents.length, 0);

      const combined = [...res.reasons, ...logged].join('\n');
      assert.ok(
        combined.includes(opts.expectedReasonFragment),
        `Expected '${opts.expectedReasonFragment}' in: ${combined}`
      );
      for (const secret of [
        baseEnv.STAGING_ADMIN_A_PASSWORD,
        baseEnv.STAGING_ADMIN_B_PASSWORD,
        baseEnv.STAGING_COLLECTOR_B_PASSWORD,
        'jwt-ADMIN_A',
        'jwt-ADMIN_B',
      ]) {
        assert.equal(combined.includes(secret), false);
      }
    };

    // 1. Missing Admin A membership causes failure with zero database writes
    await assertZeroDbWritesOnPreflightFailure({
      mutateState: (s) => {
        s.memberships = s.memberships.filter((m) => m.user_id !== USER_UUIDS.ADMIN_A);
      },
      expectedReasonFragment: 'Admin A (Northstar)',
    });

    // 2. Missing Admin B membership causes failure with zero database writes
    await assertZeroDbWritesOnPreflightFailure({
      mutateState: (s) => {
        s.memberships = s.memberships.filter((m) => m.user_id !== USER_UUIDS.ADMIN_B);
      },
      expectedReasonFragment: 'Admin B (Bluewing)',
    });

    // 3. Incorrect account role causes failure with zero database writes
    await assertZeroDbWritesOnPreflightFailure({
      mutateState: (s) => {
        s.memberships = s.memberships.map((m) =>
          m.user_id === USER_UUIDS.ANALYST_A ? { ...m, role: 'Administrator' } : m
        );
      },
      expectedReasonFragment: 'Data Analyst A (Northstar)',
    });

    // 4. Incorrect organisation membership causes failure with zero database writes
    await assertZeroDbWritesOnPreflightFailure({
      mutateState: (s) => {
        s.memberships = s.memberships.map((m) =>
          m.user_id === USER_UUIDS.COLLECTOR_A
            ? { ...m, organisation_id: BLUEWING_ORG_ID }
            : m
        );
      },
      expectedReasonFragment: 'Data Collector A (Northstar)',
    });

    // 5. Cross-organisation membership conflict causes failure with zero database writes
    await assertZeroDbWritesOnPreflightFailure({
      mutateState: (s) => {
        s.memberships.push({
          user_id: USER_UUIDS.COLLECTOR_A,
          organisation_id: BLUEWING_ORG_ID,
          role: 'Data Collector',
          status: 'active',
        });
      },
      expectedReasonFragment: 'Cross-org membership conflict',
    });

    // 6a. Admin A and Admin B resolving to the exact same UUID causes failure with zero database writes
    const envWithoutExplicitAdminUuids = { ...baseEnv };
    delete envWithoutExplicitAdminUuids.STAGING_SEED_ADMIN_A_UUID;
    delete envWithoutExplicitAdminUuids.STAGING_SEED_ADMIN_B_UUID;
    await assertZeroDbWritesOnPreflightFailure({
      envOverride: envWithoutExplicitAdminUuids,
      mutateState: (s) => {
        s.memberships.push({
          user_id: USER_UUIDS.ADMIN_A,
          organisation_id: BLUEWING_ORG_ID,
          role: 'Administrator',
          status: 'active',
        });
      },
      fetchOverrides: {
        forceAuthUserUuidByKey: { ADMIN_B: USER_UUIDS.ADMIN_A },
      },
      expectedReasonFragment: USER_UUIDS.ADMIN_A,
    });

    // 6b. STAGING_SEED_ADMIN_A_UUID === STAGING_SEED_ADMIN_B_UUID fails closed in Phase A with zero database writes
    await assertZeroDbWritesOnPreflightFailure({
      envOverride: {
        ...baseEnv,
        STAGING_SEED_ADMIN_A_UUID: USER_UUIDS.ADMIN_A,
        STAGING_SEED_ADMIN_B_UUID: USER_UUIDS.ADMIN_A,
      },
      expectedStatus: 'BLOCKED',
      expectedExitCode: 2,
      expectedReasonFragment: 'distinct organisation administrators',
    });

    // 7. Environment administrator UUID mismatch causes failure with zero database writes
    await assertZeroDbWritesOnPreflightFailure({
      envOverride: {
        ...baseEnv,
        STAGING_SEED_ADMIN_A_UUID: '99999999-9999-4999-8999-999999999999',
      },
      expectedReasonFragment: 'STAGING_SEED_ADMIN_A_UUID',
    });

    // 8. Authentication failure causes failure with zero database writes
    await assertZeroDbWritesOnPreflightFailure({
      fetchOverrides: {
        forceFailAccountLoginKey: 'COLLECTOR_B',
      },
      expectedReasonFragment: 'Failed authenticating staging account',
    });

    // 9 & 10. Successful preflight executes organisation upsert as the FIRST database mutation
    //         and preserves idempotent re-seeding on repeat runs
    const passState = createInitialMockSupabaseState();
    const firstSeed = await runStagingSeed({
      env: baseEnv,
      fetchImpl: createMockSupabaseFetch(passState),
      logger: noopLogger,
    });
    assert.equal(firstSeed.status, 'PASS');
    assert.equal(firstSeed.exitCode, 0);
    assert.equal(firstSeed.organisations[0].snapshotAction, 'inserted');
    assert.equal(firstSeed.organisations[1].snapshotAction, 'inserted');

    const firstDbWriteIndex = passState.requests.findIndex(
      (r) => r.url.includes('/rest/v1/') && r.method !== 'GET'
    );
    assert.ok(firstDbWriteIndex > 0, 'Expected preflight auth/GET requests before first DB write');
    const preflightRequests = passState.requests.slice(0, firstDbWriteIndex);
    for (const req of preflightRequests) {
      const isAuthPost = req.url.includes('/auth/v1/token') && req.method === 'POST';
      const isMembershipGet =
        req.url.includes('/rest/v1/organisation_memberships') && req.method === 'GET';
      assert.ok(
        isAuthPost || isMembershipGet,
        `Unexpected request before first DB mutation: ${req.method} ${req.url}`
      );
    }
    const firstMutation = passState.requests[firstDbWriteIndex];
    assert.equal(firstMutation.method, 'POST');
    assert.ok(
      firstMutation.url.includes('/rest/v1/organisations'),
      `Expected first DB mutation to be /rest/v1/organisations upsert, got ${firstMutation.method} ${firstMutation.url}`
    );

    // Repeat seed must remain strictly idempotent
    const auditBeforeSecondSeed = passState.auditEvents.length;
    const secondSeed = await runStagingSeed({
      env: baseEnv,
      fetchImpl: createMockSupabaseFetch(passState),
      logger: noopLogger,
    });
    assert.equal(secondSeed.status, 'PASS');
    assert.equal(secondSeed.organisations[0].snapshotAction, 'unchanged_skipped');
    assert.equal(secondSeed.organisations[1].snapshotAction, 'unchanged_skipped');
    assert.equal(passState.auditEvents.length, auditBeforeSecondSeed);
  });
});
