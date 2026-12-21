import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { AddressInfo } from 'node:net';
import { createHash } from 'node:crypto';
import { createServerApp } from '../../server.ts';
import {
  buildStorageStatusReport,
  buildSupabasePrivilegedHeaders,
  buildSupabasePublicHeaders,
  deriveAuditEventsFromWorkspaceDiff,
  InMemoryTestWorkspaceBackend,
  readSupabaseServerConfig,
  TelemetryPersistenceQueue,
  validateAuditEventAppend,
  validateStartupEnvironment,
  validateWorkspaceWritePermissions,
  verifySupabaseAccessToken,
  type SupabaseServerConfig,
} from './supabaseWorkspace.ts';
import { parseStationRegistryEnv, StationGatewayStore } from './stationGateway.ts';
import {
  __resetRefreshStateForTests,
  createWorkspaceRepository,
} from '../storage/workspaceRepository.ts';
import { buildTwoOrgSyntheticStagingDataset } from '../staging/syntheticStagingSeed.ts';
import type { AppState } from '../types/domain';

const TEST_CONFIG: SupabaseServerConfig = {
  configured: true,
  url: 'https://test-project.supabase.co',
  urlValid: true,
  urlError: null,
  anonKeyConfigured: true,
  anonKey: 'test-anon-key-placeholder-123456',
  serviceRoleKeyConfigured: false,
  serviceRoleKey: null,
};

async function withServer(
  app: ReturnType<typeof createServerApp>['app'],
  fn: (baseUrl: string) => Promise<void>
) {
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const addr = server.address() as AddressInfo;
  try {
    await fn(`http://127.0.0.1:${addr.port}`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

test('Stage 2.1: readSupabaseServerConfig rejects placeholders and insecure URLs without leaking secrets', () => {
  const empty = readSupabaseServerConfig({});
  assert.equal(empty.configured, false);
  const status = buildStorageStatusReport(empty);
  assert.equal(status.mode, 'demo_only');
  assert.equal(status.supabaseConfigured, false);

  const placeholder = readSupabaseServerConfig({
    SUPABASE_URL: 'https://example.supabase.co',
    SUPABASE_ANON_KEY: 'YOUR_SUPABASE_ANON_KEY',
  });
  assert.equal(placeholder.configured, false);

  const insecure = readSupabaseServerConfig({
    SUPABASE_URL: 'http://example.supabase.co',
    SUPABASE_ANON_KEY: 'real_looking_key_1234567890',
  });
  assert.equal(insecure.configured, false);
  assert.ok(insecure.urlError?.includes('https'));
});

test('Stage 2.2: verifySupabaseAccessToken rejects missing tokens and validates remote auth response', async () => {
  const missing = await verifySupabaseAccessToken(undefined, TEST_CONFIG);
  assert.equal(missing.ok, false);
  if (!missing.ok) assert.equal(missing.status, 401);

  const unconfigured = await verifySupabaseAccessToken('Bearer abc', {
    ...TEST_CONFIG,
    configured: false,
  });
  assert.equal(unconfigured.ok, false);
  if (!unconfigured.ok) assert.equal(unconfigured.status, 503);

  const verified = await verifySupabaseAccessToken('Bearer valid-jwt', TEST_CONFIG, async () => {
    return new Response(JSON.stringify({ id: 'usr-uuid-1', email: 'qa@airline.example' }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  });
  assert.equal(verified.ok, true);
  if (verified.ok) {
    assert.equal(verified.user.id, 'usr-uuid-1');
  }
});

test('Stage 2.3: Protected /api/workspace routes fail closed (503) when unconfigured', async () => {
  const { app } = createServerApp({
    supabaseConfigOverride: readSupabaseServerConfig({}),
  });
  await withServer(app, async (base) => {
    const statusRes = await fetch(`${base}/api/storage/status`);
    assert.equal(statusRes.status, 200);
    const statusJson = (await statusRes.json()) as { mode: string };
    assert.equal(statusJson.mode, 'demo_only');

    const getRes = await fetch(`${base}/api/workspace?organisationId=org-a`);
    assert.equal(getRes.status, 503);

    const putRes = await fetch(`${base}/api/workspace`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ organisationId: 'org-a', expectedRevision: 0, schemaVersion: 2, payload: {} }),
    });
    assert.equal(putRes.status, 503);
  });
});

test('Stage 2.4: Auth (401), cross-org isolation (403), RBAC enforcement (403), optimistic locking (409), and idempotent migration', async () => {
  const backend = new InMemoryTestWorkspaceBackend();
  backend.seedMembership({ userId: 'admin-a', organisationId: 'org-a', role: 'Administrator', status: 'active' });
  backend.seedMembership({ userId: 'rev-a', organisationId: 'org-a', role: 'Reviewer', status: 'active' });
  backend.seedMembership({ userId: 'col-a', organisationId: 'org-a', role: 'Data Collector', status: 'active' });
  backend.seedMembership({ userId: 'admin-b', organisationId: 'org-b', role: 'Administrator', status: 'active' });

  const { app } = createServerApp({
    supabaseConfigOverride: TEST_CONFIG,
    workspaceBackend: backend,
    verifyTokenOverride: async (authHeader) => {
      if (authHeader === 'Bearer tok-admin-a') return { ok: true, user: { id: 'admin-a', email: 'a@air.test' }, token: 'tok-admin-a' };
      if (authHeader === 'Bearer tok-rev-a') return { ok: true, user: { id: 'rev-a', email: 'r@air.test' }, token: 'tok-rev-a' };
      if (authHeader === 'Bearer tok-col-a') return { ok: true, user: { id: 'col-a', email: 'c@air.test' }, token: 'tok-col-a' };
      if (authHeader === 'Bearer tok-admin-b') return { ok: true, user: { id: 'admin-b', email: 'b@air.test' }, token: 'tok-admin-b' };
      return { ok: false, status: 401, error: 'Unauthorized' };
    },
  });

  await withServer(app, async (base) => {
    // 1. Unauthenticated -> 401
    const unauth = await fetch(`${base}/api/workspace?organisationId=org-a`);
    assert.equal(unauth.status, 401);

    // 2. Cross-org attempt -> 403
    const crossOrg = await fetch(`${base}/api/workspace?organisationId=org-a`, {
      headers: { Authorization: 'Bearer tok-admin-b' },
    });
    assert.equal(crossOrg.status, 403);

    // 3. Reviewer can read (200) but cannot write (403) or migrate (403)
    const revRead = await fetch(`${base}/api/workspace?organisationId=org-a`, {
      headers: { Authorization: 'Bearer tok-rev-a' },
    });
    assert.equal(revRead.status, 200);

    const revWrite = await fetch(`${base}/api/workspace`, {
      method: 'PUT',
      headers: { Authorization: 'Bearer tok-rev-a', 'Content-Type': 'application/json' },
      body: JSON.stringify({ organisationId: 'org-a', expectedRevision: 0, schemaVersion: 2, payload: { surveys: [] } }),
    });
    assert.equal(revWrite.status, 403);

    const colMigrate = await fetch(`${base}/api/workspace/migrate`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-col-a', 'Content-Type': 'application/json' },
      body: JSON.stringify({ organisationId: 'org-a', sourceSchemaVersion: 1, destinationSchemaVersion: 2, payload: { surveys: [] } }),
    });
    assert.equal(colMigrate.status, 403);

    // 4. First migration creates rev 1 (201 completed)
    const samplePayload = { surveys: [{ id: 's1' }], passengerMeasurements: [{ id: 'pm1' }] };
    const mig1 = await fetch(`${base}/api/workspace/migrate`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-admin-a', 'Content-Type': 'application/json' },
      body: JSON.stringify({ organisationId: 'org-a', sourceSchemaVersion: 1, destinationSchemaVersion: 2, payload: samplePayload }),
    });
    assert.equal(mig1.status, 201);
    const mig1Json = (await mig1.json()) as { status: string; revision: number };
    assert.equal(mig1Json.status, 'completed');
    assert.equal(mig1Json.revision, 1);

    // 5. Duplicate migration with identical checksum is skipped idempotently (200)
    const migDup = await fetch(`${base}/api/workspace/migrate`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-admin-a', 'Content-Type': 'application/json' },
      body: JSON.stringify({ organisationId: 'org-a', sourceSchemaVersion: 1, destinationSchemaVersion: 2, payload: samplePayload }),
    });
    assert.equal(migDup.status, 200);
    const migDupJson = (await migDup.json()) as { status: string; revision: number };
    assert.equal(migDupJson.status, 'skipped_duplicate');
    assert.equal(migDupJson.revision, 1);

    // 6. Optimistic save rev 1 -> 2
    const save2 = await fetch(`${base}/api/workspace`, {
      method: 'PUT',
      headers: { Authorization: 'Bearer tok-admin-a', 'Content-Type': 'application/json' },
      body: JSON.stringify({ organisationId: 'org-a', expectedRevision: 1, schemaVersion: 2, payload: { surveys: [{ id: 's1' }, { id: 's2' }] } }),
    });
    assert.equal(save2.status, 200);
    const save2Json = (await save2.json()) as { revision: number };
    assert.equal(save2Json.revision, 2);

    // 7. Stale save with rev 1 fails with 409 Conflict
    const stale = await fetch(`${base}/api/workspace`, {
      method: 'PUT',
      headers: { Authorization: 'Bearer tok-admin-a', 'Content-Type': 'application/json' },
      body: JSON.stringify({ organisationId: 'org-a', expectedRevision: 1, schemaVersion: 2, payload: { surveys: [] } }),
    });
    assert.equal(stale.status, 409);
    const staleJson = (await stale.json()) as { currentRevision: number; submittedRevision: number };
    assert.equal(staleJson.currentRevision, 2);
    assert.equal(staleJson.submittedRevision, 1);

    // 8. Different payload migration against non-empty workspace without overwrite flag -> 409
    const migConflict = await fetch(`${base}/api/workspace/migrate`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-admin-a', 'Content-Type': 'application/json' },
      body: JSON.stringify({ organisationId: 'org-a', sourceSchemaVersion: 1, destinationSchemaVersion: 2, payload: { surveys: [{ id: 'different' }] } }),
    });
    assert.equal(migConflict.status, 409);
  });
});

test('Stage 2.5: workspaceRepository production mode never silently falls back to demo data', async () => {
  const repo = createWorkspaceRepository({
    mode: 'production',
    organisationId: null,
    accessToken: null,
  });
  const loaded = await repo.loadWorkspace();
  assert.equal(loaded.ok, false);
  assert.equal(loaded.state, null);

  const saved = await repo.saveWorkspace({} as AppState, 0);
  assert.equal(saved.ok, false);
});

test('Phase 2 Stage B: Two-user org collaboration, 3rd-user cross-org 403, and section-level RBAC', async () => {
  const backend = new InMemoryTestWorkspaceBackend();
  backend.seedMembership({ userId: 'u-admin', organisationId: 'org-alpha', role: 'Administrator', status: 'active', organisationName: 'Alpha Air' });
  backend.seedMembership({ userId: 'u-collector', organisationId: 'org-alpha', role: 'Data Collector', status: 'active', organisationName: 'Alpha Air' });
  backend.seedMembership({ userId: 'u-other', organisationId: 'org-beta', role: 'Administrator', status: 'active', organisationName: 'Beta Air' });

  const { app } = createServerApp({
    supabaseConfigOverride: TEST_CONFIG,
    workspaceBackend: backend,
    verifyTokenOverride: async (authHeader) => {
      if (authHeader === 'Bearer t-admin') return { ok: true, user: { id: 'u-admin', email: 'admin@alpha.test' }, token: 't-admin' };
      if (authHeader === 'Bearer t-collector') return { ok: true, user: { id: 'u-collector', email: 'collector@alpha.test' }, token: 't-collector' };
      if (authHeader === 'Bearer t-other') return { ok: true, user: { id: 'u-other', email: 'admin@beta.test' }, token: 't-other' };
      return { ok: false, status: 401, error: 'Unauthorized' };
    },
  });

  const basePayload = {
    organisation: { id: 'org-alpha', name: 'Alpha Air' },
    users: [{ id: 'u-admin', role: 'Administrator' }],
    settings: { requireVerifiedCalibration: true },
    surveys: [{ id: 'srv-1', name: 'Winter Survey' }],
    samplingPlans: { 'srv-1': { confidenceLevel: 95 } },
    passengerMeasurements: [{ id: 'm1', measuredMassKg: 78 }],
  };

  await withServer(app, async (base) => {
    // 1. User 1 (Admin) creates revision 1
    const r1 = await fetch(`${base}/api/workspace`, {
      method: 'PUT',
      headers: { Authorization: 'Bearer t-admin', 'Content-Type': 'application/json' },
      body: JSON.stringify({ organisationId: 'org-alpha', expectedRevision: 0, schemaVersion: 2, payload: basePayload }),
    });
    assert.equal(r1.status, 200);
    assert.equal(((await r1.json()) as { revision: number }).revision, 1);

    // 2. User 3 (other org) gets 403
    const otherRes = await fetch(`${base}/api/workspace?organisationId=org-alpha`, {
      headers: { Authorization: 'Bearer t-other' },
    });
    assert.equal(otherRes.status, 403);

    // 3. Adversarial: User 2 (Data Collector) attempts to tamper with organisation/settings -> 403
    const tamperOrg = await fetch(`${base}/api/workspace`, {
      method: 'PUT',
      headers: { Authorization: 'Bearer t-collector', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        organisationId: 'org-alpha',
        expectedRevision: 1,
        schemaVersion: 2,
        payload: { ...basePayload, settings: { requireVerifiedCalibration: false } },
      }),
    });
    assert.equal(tamperOrg.status, 403);
    const tamperJson = (await tamperOrg.json()) as { forbiddenSections?: string[] };
    assert.ok(tamperJson.forbiddenSections?.includes('settings'));

    // 4. Legitimate: User 2 (Data Collector) adds a passenger measurement -> 200 rev 2
    const collectorOk = await fetch(`${base}/api/workspace`, {
      method: 'PUT',
      headers: { Authorization: 'Bearer t-collector', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        organisationId: 'org-alpha',
        expectedRevision: 1,
        schemaVersion: 2,
        payload: {
          ...basePayload,
          passengerMeasurements: [
            ...basePayload.passengerMeasurements,
            { id: 'm2', measuredMassKg: 82 },
          ],
        },
      }),
    });
    assert.equal(collectorOk.status, 200);
    assert.equal(((await collectorOk.json()) as { revision: number }).revision, 2);

    // 5. User 1 saving with stale revision 1 receives HTTP 409 conflict
    const staleAdmin = await fetch(`${base}/api/workspace`, {
      method: 'PUT',
      headers: { Authorization: 'Bearer t-admin', 'Content-Type': 'application/json' },
      body: JSON.stringify({ organisationId: 'org-alpha', expectedRevision: 1, schemaVersion: 2, payload: basePayload }),
    });
    assert.equal(staleAdmin.status, 409);

    // 6. Direct helper test confirms Data Collector cannot delete/modify surveys or reports
    const dcCheck = validateWorkspaceWritePermissions(
      'Data Collector',
      basePayload,
      { ...basePayload, surveys: [] }
    );
    assert.equal(dcCheck.allowed, false);
  });
});

test('Phase 2 Stage B: PUT /api/workspace accepts realistic payloads larger than 256 KB', async () => {
  const backend = new InMemoryTestWorkspaceBackend();
  backend.seedMembership({ userId: 'u1', organisationId: 'org-big', role: 'Administrator', status: 'active' });

  const { app } = createServerApp({
    supabaseConfigOverride: TEST_CONFIG,
    workspaceBackend: backend,
    verifyTokenOverride: async (authHeader) => {
      if (authHeader === 'Bearer tok-big') return { ok: true, user: { id: 'u1', email: 'u1@big.test' }, token: 'tok-big' };
      return { ok: false, status: 401, error: 'Unauthorized' };
    },
  });

  // Build > 350 KB realistic measurement payload
  const bigMeasurements = Array.from({ length: 2400 }, (_, i) => ({
    id: `PAX-${String(i).padStart(5, '0')}`,
    flightNumber: `DW${100 + (i % 40)}`,
    measuredMassKg: 70 + (i % 35),
    notes: 'Representative passenger measurement payload verification row for >256KB test',
  }));
  const bodyString = JSON.stringify({
    organisationId: 'org-big',
    expectedRevision: 0,
    schemaVersion: 2,
    payload: { passengerMeasurements: bigMeasurements },
  });
  assert.ok(Buffer.byteLength(bodyString, 'utf8') > 300_000, 'Payload must exceed 300 KB');

  await withServer(app, async (base) => {
    const res = await fetch(`${base}/api/workspace`, {
      method: 'PUT',
      headers: { Authorization: 'Bearer tok-big', 'Content-Type': 'application/json' },
      body: bodyString,
    });
    assert.equal(res.status, 200);
    const json = (await res.json()) as { ok: boolean; revision: number };
    assert.equal(json.ok, true);
    assert.equal(json.revision, 1);
  });
});

test('Phase 2 Stage B: HttpOnly cookie auth proxy never exposes tokens in JSON and isolates sessions', async () => {
  const backend = new InMemoryTestWorkspaceBackend();
  backend.seedMembership({ userId: 'u-cookie', organisationId: 'org-c', role: 'Survey Manager', status: 'active', organisationName: 'Cookie Air' });

  const { app } = createServerApp({
    supabaseConfigOverride: TEST_CONFIG,
    workspaceBackend: backend,
    signInOverride: async (email, password) => {
      if (email === 'manager@cookie.test' && password === 'correct-horse-battery') {
        return {
          ok: true,
          session: {
            accessToken: 'secret-access-jwt',
            refreshToken: 'secret-refresh-jwt',
            expiresIn: 3600,
            user: { id: 'u-cookie', email },
          },
        };
      }
      return { ok: false, status: 401, error: 'Invalid credentials.' };
    },
    verifyTokenOverride: async (authHeader) => {
      if (authHeader === 'Bearer secret-access-jwt') {
        return { ok: true, user: { id: 'u-cookie', email: 'manager@cookie.test' }, token: 'secret-access-jwt' };
      }
      return { ok: false, status: 401, error: 'Unauthorized' };
    },
  });

  await withServer(app, async (base) => {
    const loginRes = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'manager@cookie.test', password: 'correct-horse-battery' }),
    });
    assert.equal(loginRes.status, 200);
    const setCookies = loginRes.headers.getSetCookie?.() || [];
    assert.ok(setCookies.some((c) => c.includes('dw_access_token=') && c.includes('HttpOnly') && c.includes('SameSite=None') && c.includes('Partitioned')));
    const loginText = await loginRes.text();
    assert.equal(loginText.includes('secret-access-jwt'), false);
    assert.equal(loginText.includes('secret-refresh-jwt'), false);

    // Session restoration via Cookie header
    const sessionRes = await fetch(`${base}/api/auth/session`, {
      headers: { Cookie: 'dw_access_token=secret-access-jwt' },
    });
    assert.equal(sessionRes.status, 200);
    const sessionJson = (await sessionRes.json()) as { authenticated: boolean; organisations: { organisationId: string }[] };
    assert.equal(sessionJson.authenticated, true);
    assert.equal(sessionJson.organisations[0]?.organisationId, 'org-c');

    // Logout clears cookies
    const logoutRes = await fetch(`${base}/api/auth/logout`, { method: 'POST' });
    assert.equal(logoutRes.status, 200);
    const cleared = logoutRes.headers.getSetCookie?.() || [];
    assert.ok(cleared.some((c) => c.includes('dw_access_token=;') && c.includes('Max-Age=0')));
  });
});

test('Phase 2 Stage B: TelemetryPersistenceQueue retries transient failures, surfaces errors, and restorePersistedEvent deduplicates', async () => {
  let attempts = 0;
  const q = new TelemetryPersistenceQueue(
    async () => {
      attempts += 1;
      if (attempts < 3) throw new Error('Transient DB timeout');
      return { ok: true, duplicate: false };
    },
    { maxRetries: 3, baseDelayMs: 5 }
  );

  const rec = {
    organisationId: 'org-t1',
    stationId: 'ST-01',
    eventType: 'measurement' as const,
    seq: 1,
    idempotencyKey: 'idem-1',
    payload: { combinedMassKg: 78.2 },
    recordedAt: '2026-12-18T10:00:00Z',
    receivedAt: '2026-12-18T10:00:01Z',
  };
  const res1 = await q.enqueue(rec);
  assert.equal(res1.ok, true);
  assert.equal(res1.attempts, 3);
  assert.equal(q.getStatus().retriedCount, 2);
  assert.equal(q.getStatus().persistedCount, 1);

  // Duplicate idempotency key skipped without re-persisting
  const dup = await q.enqueue(rec);
  assert.equal(dup.duplicate, true);
  assert.equal(q.getStatus().duplicateCount, 1);

  // Persistent failure becomes visibly reported
  const failQ = new TelemetryPersistenceQueue(
    async () => {
      throw new Error('DB offline');
    },
    { maxRetries: 1, baseDelayMs: 5 }
  );
  const failed = await failQ.enqueue(rec);
  assert.equal(failed.ok, false);
  assert.equal(failQ.getStatus().failedCount, 1);
  assert.equal(failQ.getStatus().lastError, 'DB offline');

  // Restart restoration deduplicates and does not fire subscribers
  const store = new StationGatewayStore();
  let subscriberFired = 0;
  store.subscribe(() => {
    subscriberFired += 1;
  });
  const firstRestore = store.restorePersistedEvent({
    seq: 5,
    kind: 'register',
    stationId: 'ST-ALPHA',
    organisationId: 'org-alpha',
    payload: { stationId: 'ST-ALPHA', airport: 'MUC' },
    receivedAt: '2026-12-18T10:00:00Z',
  });
  const secondRestore = store.restorePersistedEvent({
    seq: 5,
    kind: 'register',
    stationId: 'ST-ALPHA',
    organisationId: 'org-alpha',
    payload: { stationId: 'ST-ALPHA', airport: 'MUC' },
    receivedAt: '2026-12-18T10:00:00Z',
  });
  assert.equal(firstRestore, true);
  assert.equal(secondRestore, false);
  assert.equal(subscriberFired, 0);
  assert.equal(store.getStationOrganisationId('ST-ALPHA'), 'org-alpha');
});

test('Auth verification: GET /api/auth/session silently refreshes via HttpOnly refresh cookie, clears invalid cookies, and ignores refresh fallback on explicit Bearer', async () => {
  const backend = new InMemoryTestWorkspaceBackend();
  backend.seedMembership({
    userId: 'u-ref',
    organisationId: 'org-alpha',
    role: 'Survey Manager',
    status: 'active',
  });
  backend.seedMembership({
    userId: 'u-other',
    organisationId: 'org-beta',
    role: 'Administrator',
    status: 'active',
  });

  let refreshCalls = 0;
  const { app } = createServerApp({
    supabaseConfigOverride: TEST_CONFIG,
    workspaceBackend: backend,
    verifyTokenOverride: async (authHeader) => {
      if (authHeader === 'Bearer fresh-access') {
        return { ok: true, user: { id: 'u-ref', email: 'manager@alpha.test' }, token: 'fresh-access' };
      }
      return { ok: false, status: 401, error: 'Token expired' };
    },
    refreshOverride: async (refreshToken) => {
      refreshCalls += 1;
      if (refreshToken === 'valid-refresh') {
        return {
          ok: true,
          session: {
            accessToken: 'fresh-access',
            refreshToken: 'rotated-refresh',
            expiresIn: 3600,
            user: { id: 'u-ref', email: 'manager@alpha.test' },
          },
        };
      }
      return { ok: false, status: 401, error: 'Refresh token revoked' };
    },
  });

  await withServer(app, async (base) => {
    // 1. Expired/missing access cookie + valid refresh cookie -> restores session and rotates cookies
    const restored = await fetch(`${base}/api/auth/session`, {
      headers: { Cookie: 'dw_access_token=expired-access; dw_refresh_token=valid-refresh' },
    });
    assert.equal(restored.status, 200);
    assert.equal(refreshCalls, 1);
    const restoredJson = (await restored.json()) as {
      configured: boolean;
      authenticated: boolean;
      user: { id: string } | null;
      organisations: Array<{ organisationId: string }>;
    };
    assert.equal(restoredJson.configured, true);
    assert.equal(restoredJson.authenticated, true);
    assert.equal(restoredJson.user?.id, 'u-ref');
    assert.deepEqual(
      restoredJson.organisations.map((o) => o.organisationId),
      ['org-alpha']
    );
    const setCookies = restored.headers.getSetCookie?.() || [restored.headers.get('set-cookie') || ''];
    const joinedCookies = setCookies.join('\n');
    assert.ok(joinedCookies.includes('dw_access_token=fresh-access'));
    assert.ok(joinedCookies.includes('dw_refresh_token=rotated-refresh'));
    assert.ok(joinedCookies.includes('HttpOnly'));

    // 2. Refresh token revoked -> clears cookies and reports unauthenticated
    const badRefresh = await fetch(`${base}/api/auth/session`, {
      headers: { Cookie: 'dw_refresh_token=revoked-refresh' },
    });
    assert.equal(badRefresh.status, 200);
    const badJson = (await badRefresh.json()) as { authenticated: boolean; organisations: unknown[] };
    assert.equal(badJson.authenticated, false);
    assert.equal(badJson.organisations.length, 0);
    const clearHeader = (badRefresh.headers.getSetCookie?.() || [badRefresh.headers.get('set-cookie') || '']).join('\n');
    assert.ok(clearHeader.includes('dw_access_token=;'));
    assert.ok(clearHeader.includes('Max-Age=0'));

    // 3. Explicit invalid Authorization: Bearer header must NOT fall back to a cookie refresh
    const callsBefore = refreshCalls;
    const explicitBearer = await fetch(`${base}/api/auth/session`, {
      headers: {
        Authorization: 'Bearer explicitly-invalid',
        Cookie: 'dw_refresh_token=valid-refresh',
      },
    });
    assert.equal(explicitBearer.status, 200);
    assert.equal(refreshCalls, callsBefore);
    assert.equal(((await explicitBearer.json()) as { authenticated: boolean }).authenticated, false);

    // 4. GET /api/organisations enforces auth and strict per-user active membership isolation
    const unauthOrgs = await fetch(`${base}/api/organisations`);
    assert.equal(unauthOrgs.status, 401);
    const authOrgs = await fetch(`${base}/api/organisations`, {
      headers: { Cookie: 'dw_access_token=fresh-access' },
    });
    assert.equal(authOrgs.status, 200);
    const orgsJson = (await authOrgs.json()) as { organisations: Array<{ organisationId: string }> };
    assert.deepEqual(
      orgsJson.organisations.map((o) => o.organisationId),
      ['org-alpha']
    );
  });
});

test('Auth verification: CSRF cross-origin rejection, revoked/invited membership blocking, and explicit migration overwrite gating', async () => {
  const backend = new InMemoryTestWorkspaceBackend();
  backend.seedMembership({ userId: 'u-admin', organisationId: 'org-a', role: 'Administrator', status: 'active' });
  backend.seedMembership({ userId: 'u-revoked', organisationId: 'org-a', role: 'Administrator', status: 'revoked' });
  backend.seedMembership({ userId: 'u-invited', organisationId: 'org-a', role: 'Survey Manager', status: 'invited' });
  backend.seedMembership({ userId: 'u-analyst', organisationId: 'org-a', role: 'Data Analyst', status: 'active' });

  const { app } = createServerApp({
    supabaseConfigOverride: TEST_CONFIG,
    workspaceBackend: backend,
    verifyTokenOverride: async (authHeader) => {
      if (authHeader === 'Bearer t-admin') return { ok: true, user: { id: 'u-admin', email: 'a@a.test' }, token: 't-admin' };
      if (authHeader === 'Bearer t-revoked') return { ok: true, user: { id: 'u-revoked', email: 'r@a.test' }, token: 't-revoked' };
      if (authHeader === 'Bearer t-invited') return { ok: true, user: { id: 'u-invited', email: 'i@a.test' }, token: 't-invited' };
      if (authHeader === 'Bearer t-analyst') return { ok: true, user: { id: 'u-analyst', email: 'an@a.test' }, token: 't-analyst' };
      return { ok: false, status: 401, error: 'Unauthorized' };
    },
  });

  await withServer(app, async (base) => {
    // 1. Cross-origin CSRF probes rejected with 403
    for (const ep of [
      { method: 'POST', path: '/api/auth/login', body: { email: 'x@y.z', password: 'pw' } },
      { method: 'POST', path: '/api/auth/refresh', body: {} },
      { method: 'POST', path: '/api/auth/logout', body: {} },
      { method: 'PUT', path: '/api/workspace', body: { organisationId: 'org-a', expectedRevision: 0, payload: {} } },
      { method: 'POST', path: '/api/workspace/migrate', body: { organisationId: 'org-a', payload: {} } },
    ]) {
      const csrfRes = await fetch(`${base}${ep.path}`, {
        method: ep.method,
        headers: {
          Origin: 'https://evil.example',
          'Content-Type': 'application/json',
          Authorization: 'Bearer t-admin',
        },
        body: JSON.stringify(ep.body),
      });
      assert.equal(csrfRes.status, 403, `Expected 403 CSRF rejection for ${ep.method} ${ep.path}`);
    }

    // 2. Revoked & invited users denied access even with former admin/manager role
    for (const tok of ['t-revoked', 't-invited']) {
      const getRes = await fetch(`${base}/api/workspace?organisationId=org-a`, {
        headers: { Authorization: `Bearer ${tok}` },
      });
      assert.equal(getRes.status, 403);
      const putRes = await fetch(`${base}/api/workspace`, {
        method: 'PUT',
        headers: { Authorization: `Bearer ${tok}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ organisationId: 'org-a', expectedRevision: 0, schemaVersion: 2, payload: { surveys: [] } }),
      });
      assert.equal(putRes.status, 403);
      const migRes = await fetch(`${base}/api/workspace/migrate`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${tok}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ organisationId: 'org-a', sourceSchemaVersion: 2, payload: { surveys: [] } }),
      });
      assert.equal(migRes.status, 403);
    }

    // 3. Data Analyst cannot migrate workspace (403)
    const analystMig = await fetch(`${base}/api/workspace/migrate`, {
      method: 'POST',
      headers: { Authorization: 'Bearer t-analyst', 'Content-Type': 'application/json' },
      body: JSON.stringify({ organisationId: 'org-a', sourceSchemaVersion: 2, payload: { surveys: [] } }),
    });
    assert.equal(analystMig.status, 403);

    // 4. Initial migration succeeds; different payload into non-empty org blocked (409) unless explicitly confirmed
    const mig1 = await fetch(`${base}/api/workspace/migrate`, {
      method: 'POST',
      headers: { Authorization: 'Bearer t-admin', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        organisationId: 'org-a',
        sourceSchemaVersion: 2,
        allowOverwriteExisting: false,
        payload: { surveys: [{ id: 's1' }] },
      }),
    });
    assert.equal(mig1.status, 201);
    assert.equal(((await mig1.json()) as { revision: number }).revision, 1);

    // Idempotent retry with identical payload returns already_migrated without overwriting
    const migSame = await fetch(`${base}/api/workspace/migrate`, {
      method: 'POST',
      headers: { Authorization: 'Bearer t-admin', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        organisationId: 'org-a',
        sourceSchemaVersion: 2,
        allowOverwriteExisting: false,
        payload: { surveys: [{ id: 's1' }] },
      }),
    });
    assert.equal(migSame.status, 200);
    const sameJson = (await migSame.json()) as { status: string; revision: number };
    assert.equal(sameJson.status, 'skipped_duplicate');
    assert.equal(sameJson.revision, 1);

    // Different payload without explicit overwrite confirmation -> 409 conflict
    const migBlocked = await fetch(`${base}/api/workspace/migrate`, {
      method: 'POST',
      headers: { Authorization: 'Bearer t-admin', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        organisationId: 'org-a',
        sourceSchemaVersion: 2,
        allowOverwriteExisting: false,
        payload: { surveys: [{ id: 's2' }] },
      }),
    });
    assert.equal(migBlocked.status, 409);

    // Different payload WITH explicit overwrite confirmation -> 201 rev 2
    const migConfirmed = await fetch(`${base}/api/workspace/migrate`, {
      method: 'POST',
      headers: { Authorization: 'Bearer t-admin', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        organisationId: 'org-a',
        sourceSchemaVersion: 2,
        allowOverwriteExisting: true,
        payload: { surveys: [{ id: 's2' }] },
      }),
    });
    assert.equal(migConfirmed.status, 201);
    assert.equal(((await migConfirmed.json()) as { revision: number }).revision, 2);
  });
});

test('Auth verification: workspaceRepository getStorageStatus reports authenticated/connected for HttpOnly cookie sessions', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ supabaseConfigured: true, message: 'Configured' }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })) as typeof fetch;

  try {
    const cookieRepo = createWorkspaceRepository({
      mode: 'production',
      organisationId: 'org-cookie',
      useCookieSession: true,
    });
    const status = await cookieRepo.getStorageStatus();
    assert.equal(status.authenticated, true);
    assert.equal(status.syncState, 'connected');
    assert.equal(status.backendConfigured, true);
    assert.equal(status.organisationId, 'org-cookie');

    const unauthRepo = createWorkspaceRepository({
      mode: 'production',
      organisationId: 'org-cookie',
      useCookieSession: false,
    });
    const unauthStatus = await unauthRepo.getStorageStatus();
    assert.equal(unauthStatus.authenticated, false);
    assert.equal(unauthStatus.syncState, 'error');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('Stage F2: Adversarial RBAC blocks privilege escalation, silent measurement tampering, raw edits by Analyst, spoofing, cross-org payloads, and mid-session revocation', async () => {
  const backend = new InMemoryTestWorkspaceBackend();
  backend.seedMembership({ userId: 'u-admin', organisationId: 'org-sec', role: 'Administrator', status: 'active' });
  backend.seedMembership({ userId: 'u-collector', organisationId: 'org-sec', role: 'Data Collector', status: 'active' });
  backend.seedMembership({ userId: 'u-analyst', organisationId: 'org-sec', role: 'Data Analyst', status: 'active' });
  backend.seedMembership({ userId: 'u-reviewer', organisationId: 'org-sec', role: 'Reviewer', status: 'active' });
  backend.seedMembership({ userId: 'u-other', organisationId: 'org-other', role: 'Administrator', status: 'active' });

  const { app } = createServerApp({
    supabaseConfigOverride: TEST_CONFIG,
    workspaceBackend: backend,
    verifyTokenOverride: async (authHeader) => {
      if (authHeader === 'Bearer tok-admin') return { ok: true, user: { id: 'u-admin', email: 'admin@sec.test' }, token: 'tok-admin' };
      if (authHeader === 'Bearer tok-col') return { ok: true, user: { id: 'u-collector', email: 'col@sec.test' }, token: 'tok-col' };
      if (authHeader === 'Bearer tok-ana') return { ok: true, user: { id: 'u-analyst', email: 'ana@sec.test' }, token: 'tok-ana' };
      if (authHeader === 'Bearer tok-rev') return { ok: true, user: { id: 'u-reviewer', email: 'rev@sec.test' }, token: 'tok-rev' };
      if (authHeader === 'Bearer tok-other') return { ok: true, user: { id: 'u-other', email: 'other@other.test' }, token: 'tok-other' };
      return { ok: false, status: 401, error: 'Unauthorized' };
    },
  });

  const basePayload = {
    organisation: { id: 'org-sec', name: 'Security Test Air' },
    users: [{ id: 'u-admin', role: 'Administrator' }],
    settings: { requireVerifiedCalibration: true },
    stationIntegrationSettings: { mode: 'manual' },
    surveys: [{ id: 'srv-1', name: 'Survey 1' }],
    samplingPlans: { 'srv-1': { confidenceLevel: 95 } },
    devices: [{ id: 'dev-1', model: 'Scale X' }],
    calibrationRecords: [{ id: 'cal-1', verified: true }],
    smartStations: [{ id: 'st-1', name: 'Gate A' }],
    checklistBySurvey: { 'srv-1': [] },
    reports: [{ id: 'rep-1', title: 'Initial Report' }],
    issueOverrides: [],
    representativenessReviews: [],
    passengerMeasurements: [{ id: 'pm-1', measuredMassKg: 78.4 }],
    baggageMeasurements: [{ id: 'bm-1', measuredMassKg: 18.2 }],
    auditEvents: [
      { id: 'aud-1', action: 'workspace_created', actorId: 'u-admin', actorRole: 'Administrator' },
    ],
  };

  await withServer(app, async (base) => {
    const put = (token: string, expectedRevision: number, payload: unknown, extra: Record<string, unknown> = {}) =>
      fetch(`${base}/api/workspace`, {
        method: 'PUT',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          organisationId: 'org-sec',
          expectedRevision,
          schemaVersion: 2,
          payload,
          ...extra,
        }),
      });

    // Seed revision 1 as Administrator
    const init = await put('tok-admin', 0, basePayload);
    assert.equal(init.status, 200);
    assert.equal(((await init.json()) as { revision: number }).revision, 1);

    // 1. Spoofed updatedBy, actorId, or role rejected with 403 even for Administrator
    assert.equal((await put('tok-admin', 1, basePayload, { updatedBy: 'u-other' })).status, 403);
    assert.equal((await put('tok-admin', 1, basePayload, { actorId: 'u-other' })).status, 403);
    assert.equal((await put('tok-admin', 1, basePayload, { role: 'Reviewer' })).status, 403);

    // 2. Cross-organisation payload.organisation.id mismatch rejected with 403
    const mismatchRes = await put('tok-admin', 1, {
      ...basePayload,
      organisation: { id: 'org-other', name: 'Spoofed Org' },
    });
    assert.equal(mismatchRes.status, 403);

    // 3. Reviewer is strictly read-only
    assert.equal((await put('tok-rev', 1, basePayload)).status, 403);

    // 4. Data Collector cannot modify protected sections or silently overwrite/delete existing measurements
    const collectorForbiddenMutations = [
      { ...basePayload, organisation: { id: 'org-sec', name: 'Renamed' } },
      { ...basePayload, users: [{ id: 'u-collector', role: 'Administrator' }] },
      { ...basePayload, settings: { requireVerifiedCalibration: false } },
      { ...basePayload, surveys: [] },
      { ...basePayload, samplingPlans: { 'srv-1': { confidenceLevel: 90 } } },
      { ...basePayload, devices: [] },
      { ...basePayload, calibrationRecords: [] },
      { ...basePayload, reports: [] },
      { ...basePayload, auditEvents: [] },
      { ...basePayload, passengerMeasurements: [] }, // deletion
      { ...basePayload, passengerMeasurements: [{ id: 'pm-1', measuredMassKg: 99.9 }] }, // overwrite
      { ...basePayload, baggageMeasurements: [] }, // deletion
      { ...basePayload, baggageMeasurements: [{ id: 'bm-1', measuredMassKg: 25.0 }] }, // overwrite
    ];
    for (const mutated of collectorForbiddenMutations) {
      const res = await put('tok-col', 1, mutated);
      assert.equal(res.status, 403, 'Expected 403 for forbidden Data Collector mutation');
    }

    // Data Collector CAN append a brand-new measurement without altering historical rows
    const collectorAppend = await put('tok-col', 1, {
      ...basePayload,
      passengerMeasurements: [...basePayload.passengerMeasurements, { id: 'pm-2', measuredMassKg: 81.0 }],
      baggageMeasurements: [...basePayload.baggageMeasurements, { id: 'bm-2', measuredMassKg: 14.5 }],
      auditEvents: [
        ...basePayload.auditEvents,
        { id: 'aud-2', action: 'measurement_appended', actorId: 'u-collector', actorRole: 'Data Collector' },
      ],
    });
    assert.equal(collectorAppend.status, 200);
    assert.equal(((await collectorAppend.json()) as { revision: number }).revision, 2);

    const rev2Payload = {
      ...basePayload,
      passengerMeasurements: [...basePayload.passengerMeasurements, { id: 'pm-2', measuredMassKg: 81.0 }],
      baggageMeasurements: [...basePayload.baggageMeasurements, { id: 'bm-2', measuredMassKg: 14.5 }],
      auditEvents: [
        ...basePayload.auditEvents,
        { id: 'aud-2', action: 'measurement_appended', actorId: 'u-collector', actorRole: 'Data Collector' },
      ],
    };

    // 5. Data Analyst cannot modify raw measurements, devices, calibrationRecords, smartStations, auditEvents, or delete surveys
    const analystForbiddenMutations = [
      { ...rev2Payload, passengerMeasurements: [...rev2Payload.passengerMeasurements, { id: 'pm-3', measuredMassKg: 70 }] },
      { ...rev2Payload, baggageMeasurements: [] },
      { ...rev2Payload, devices: [] },
      { ...rev2Payload, calibrationRecords: [] },
      { ...rev2Payload, smartStations: [] },
      { ...rev2Payload, surveys: [] }, // deletion
      { ...rev2Payload, auditEvents: [{ id: 'aud-1', action: 'tampered', actorId: 'u-admin', actorRole: 'Administrator' }, rev2Payload.auditEvents[1]] },
    ];
    for (const mutated of analystForbiddenMutations) {
      const res = await put('tok-ana', 2, mutated);
      assert.equal(res.status, 403, 'Expected 403 for forbidden Data Analyst mutation');
    }

    // Data Analyst CAN update samplingPlans and reports while leaving raw data intact
    const analystOk = await put('tok-ana', 2, {
      ...rev2Payload,
      samplingPlans: { 'srv-1': { confidenceLevel: 95, targetNote: 'Updated plan' } },
      reports: [...rev2Payload.reports, { id: 'rep-2', title: 'Draft Analysis' }],
    });
    assert.equal(analystOk.status, 200);
    assert.equal(((await analystOk.json()) as { revision: number }).revision, 3);

    // 6. Mid-session membership revocation immediately blocks GET and PUT
    backend.seedMembership({ userId: 'u-collector', organisationId: 'org-sec', role: 'Data Collector', status: 'revoked' });
    const revokedGet = await fetch(`${base}/api/workspace?organisationId=org-sec`, {
      headers: { Authorization: 'Bearer tok-col' },
    });
    assert.equal(revokedGet.status, 403);
    const revokedPut = await put('tok-col', 3, rev2Payload);
    assert.equal(revokedPut.status, 403);
  });
});

test('Stage F2: validateAuditEventAppend blocks impersonation, role spoofing, cross-org writes, and unlinked corrections', () => {
  // Actor impersonation
  const spoofActor = validateAuditEventAppend('u-real', 'Data Collector', 'org-1', {
    organisationId: 'org-1',
    actorId: 'u-admin',
    action: 'measurement_created',
    entityType: 'passenger_measurement',
    entityId: 'pm-1',
  });
  assert.equal(spoofActor.ok, false);
  if (!spoofActor.ok) assert.equal(spoofActor.status, 403);

  // Role spoofing
  const spoofRole = validateAuditEventAppend('u-real', 'Data Collector', 'org-1', {
    organisationId: 'org-1',
    actorRole: 'Administrator',
    action: 'measurement_created',
    entityType: 'passenger_measurement',
    entityId: 'pm-1',
  });
  assert.equal(spoofRole.ok, false);
  if (!spoofRole.ok) assert.equal(spoofRole.status, 403);

  // Cross-org rejection
  const crossOrg = validateAuditEventAppend('u-real', 'Data Collector', 'org-1', {
    organisationId: 'org-2',
    action: 'measurement_created',
    entityType: 'passenger_measurement',
    entityId: 'pm-1',
  });
  assert.equal(crossOrg.ok, false);
  if (!crossOrg.ok) assert.equal(crossOrg.status, 403);

  // Correction without reference or reason
  const missingRef = validateAuditEventAppend('u-real', 'Survey Manager', 'org-1', {
    organisationId: 'org-1',
    action: 'measurement_corrected',
    entityType: 'passenger_measurement',
    entityId: 'pm-1',
  });
  assert.equal(missingRef.ok, false);
  if (!missingRef.ok) assert.equal(missingRef.status, 400);

  const missingReason = validateAuditEventAppend('u-real', 'Survey Manager', 'org-1', {
    organisationId: 'org-1',
    action: 'report_override',
    entityType: 'report',
    entityId: 'rep-1',
    correctionOfEventId: 'aud-1',
  });
  assert.equal(missingReason.ok, false);
  if (!missingReason.ok) assert.equal(missingReason.status, 400);

  // Valid correction event derives authoritative UTC timestamp and verified actor/role
  const valid = validateAuditEventAppend('u-real', 'Survey Manager', 'org-1', {
    organisationId: 'org-1',
    action: 'measurement_corrected',
    entityType: 'passenger_measurement',
    entityId: 'pm-1',
    correctionOfEventId: 'aud-1',
    correctionReason: 'Scale zero-offset transcription fix',
  });
  assert.equal(valid.ok, true);
  if (valid.ok) {
    assert.equal(valid.event.actorId, 'u-real');
    assert.equal(valid.event.actorRole, 'Survey Manager');
    assert.equal(valid.event.correctionOfEventId, 'aud-1');
    assert.ok(!Number.isNaN(Date.parse(valid.event.occurredAt)));
  }
});

test('Stage F2: SQL migration enforces section RBAC, append-only audit triggers, last-admin guard, and least-privilege grants', () => {
  const migrationPath = resolve(
    process.cwd(),
    'supabase/migrations/202612190001_stage_f2_rbac_and_audit_hardening.sql'
  );
  const sql = readFileSync(migrationPath, 'utf8').toLowerCase();

  assert.ok(sql.includes('validate_workspace_section_permissions'));
  assert.ok(sql.includes('enforce_audit_event_integrity'));
  assert.ok(sql.includes('prevent_audit_event_mutation'));
  assert.ok(sql.includes('protect_last_org_administrator'));
  assert.ok(sql.includes('before update or delete on public.audit_events'));
  assert.ok(sql.includes('before insert on public.audit_events'));
  assert.ok(sql.includes('before update or delete on public.organisation_memberships'));
  assert.ok(sql.includes('revoke all on function public.save_workspace_snapshot_optimistic'));
  assert.ok(sql.includes('from public, anon'));
  assert.ok(sql.includes('revoke all on public.workspace_snapshots from public, anon'));
  assert.ok(sql.includes('revoke insert, update, delete on public.workspace_snapshots from authenticated'));
  assert.ok(sql.includes('revoke all on public.station_telemetry_events from public, anon'));
  assert.ok(sql.includes('revoke insert, update, delete on public.station_telemetry_events from authenticated'));
  assert.ok(sql.includes('revoke all on public.audit_events from public, anon'));
  assert.ok(sql.includes('revoke update, delete on public.audit_events from authenticated'));
});

test('Stage F5: Cookie session single-flight refresh retries once on 401 and calls onSessionExpired on failure', async () => {
  __resetRefreshStateForTests();
  const originalFetch = globalThis.fetch;
  let refreshCalls = 0;
  let revisionAttempts = 0;
  let expiredCalls = 0;

  // Case 1: Concurrent 401s coalesce into ONE refresh call, then retry original requests once
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes('/api/auth/refresh')) {
      refreshCalls += 1;
      await new Promise((r) => setTimeout(r, 15));
      return new Response(JSON.stringify({ authenticated: true, user: { id: 'u1', email: 'u1@air.test' } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (url.includes('/api/workspace/revision')) {
      revisionAttempts += 1;
      if (revisionAttempts <= 2) {
        return new Response(JSON.stringify({ error: 'Token expired' }), {
          status: 401,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ organisationId: 'org-a', revision: 7 }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response(JSON.stringify({ error: 'Unexpected' }), { status: 500 });
  }) as typeof fetch;

  try {
    const repo = createWorkspaceRepository({
      mode: 'production',
      organisationId: 'org-a',
      useCookieSession: true,
      onSessionExpired: () => {
        expiredCalls += 1;
      },
    });
    const [r1, r2] = await Promise.all([
      repo.checkWorkspaceRevision(),
      repo.checkWorkspaceRevision(),
    ]);
    assert.equal(refreshCalls, 1, 'Concurrent 401 responses must trigger only one refresh request');
    assert.equal(r1.revision, 7);
    assert.equal(r2.revision, 7);
    assert.equal(expiredCalls, 0);

    // Case 2: Failed refresh triggers onSessionExpired with zero retry loops
    __resetRefreshStateForTests();
    refreshCalls = 0;
    let loadAttempts = 0;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/auth/refresh')) {
        refreshCalls += 1;
        return new Response(JSON.stringify({ error: 'Refresh revoked' }), {
          status: 401,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/api/workspace')) {
        loadAttempts += 1;
        return new Response(JSON.stringify({ error: 'Unauthorized' }), {
          status: 401,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ error: 'Unexpected' }), { status: 500 });
    }) as typeof fetch;

    const failed = await repo.loadWorkspace();
    assert.equal(failed.ok, false);
    assert.equal(loadAttempts, 1, 'Must not retry original request when refresh fails');
    assert.equal(refreshCalls, 1);
    assert.equal(expiredCalls, 1);
  } finally {
    __resetRefreshStateForTests();
    globalThis.fetch = originalFetch;
  }
});

test('Stage F5: Logout invokes Supabase session revocation and clears both HttpOnly cookies', async () => {
  const revokedTokens: string[] = [];
  const { app } = createServerApp({
    supabaseConfigOverride: TEST_CONFIG,
    revokeOverride: async (token) => {
      revokedTokens.push(token);
      return { ok: true };
    },
  });

  await withServer(app, async (base) => {
    const res = await fetch(`${base}/api/auth/logout`, {
      method: 'POST',
      headers: {
        Cookie: 'dw_access_token=tok_live_123; dw_refresh_token=ref_live_456',
      },
    });
    assert.equal(res.status, 200);
    const body = (await res.json()) as {
      authenticated: boolean;
      loggedOut: boolean;
      revokedOnProvider: boolean;
    };
    assert.equal(body.authenticated, false);
    assert.equal(body.loggedOut, true);
    assert.equal(body.revokedOnProvider, true);
    assert.deepEqual(revokedTokens, ['tok_live_123']);

    const setCookies = res.headers.getSetCookie();
    assert.ok(setCookies.some((c) => c.startsWith('dw_access_token=;') && c.includes('Max-Age=0') && c.includes('HttpOnly')));
    assert.ok(setCookies.some((c) => c.startsWith('dw_refresh_token=;') && c.includes('Max-Age=0') && c.includes('HttpOnly')));
  });
});

test('Stage F5: Multi-org station registry enforces per-station auth, blocks cross-org spoofing, scopes events, and isolates dead-letter retry', async () => {
  const registry = parseStationRegistryEnv(
    JSON.stringify({
      'STN-ORG-A': { organisationId: 'org-a', apiKey: 'key_org_a_secret_1234567890' },
      'STN-ORG-B': { organisationId: 'org-b', apiKey: 'key_org_b_secret_0987654321' },
    })
  );
  assert.equal(registry.length, 2);

  const backend = new InMemoryTestWorkspaceBackend();
  backend.seedMembership({ userId: 'u-a', organisationId: 'org-a', role: 'Administrator', status: 'active' });
  backend.seedMembership({ userId: 'u-b', organisationId: 'org-b', role: 'Administrator', status: 'active' });

  let failPersistForA = true;
  const persistedKeys: string[] = [];

  const { app, store } = createServerApp({
    supabaseConfigOverride: TEST_CONFIG,
    workspaceBackend: backend,
    stationRegistry: registry,
    telemetryRetryOptions: { maxRetries: 1, baseDelayMs: 1 },
    verifyTokenOverride: async (authHeader) => {
      if (authHeader === 'Bearer tok-a') return { ok: true, user: { id: 'u-a', email: 'a@org.test' }, token: 'tok-a' };
      if (authHeader === 'Bearer tok-b') return { ok: true, user: { id: 'u-b', email: 'b@org.test' }, token: 'tok-b' };
      return { ok: false, status: 401, error: 'Unauthorized' };
    },
    onTelemetryPersist: async (record) => {
      if (record.organisationId === 'org-a' && failPersistForA) {
        throw new Error('simulated DB outage for org-a');
      }
      persistedKeys.push(`${record.organisationId}:${record.idempotencyKey || record.seq}`);
      return { ok: true, duplicate: false };
    },
  });

  await withServer(app, async (base) => {
    // 1. Mismatched per-station credential rejected with 401
    const badCred = await fetch(`${base}/api/v1/stations/measurements`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Station-Api-Key': 'key_org_b_secret_0987654321',
      },
      body: JSON.stringify({
        stationId: 'STN-ORG-A',
        idempotencyKey: 'A-BAD-1',
        combinedMassKg: 79.2,
      }),
    });
    assert.equal(badCred.status, 401);

    // 2. Spoofed cross-org organisationId rejected with 403 even with valid station key
    const spoofedOrg = await fetch(`${base}/api/v1/stations/measurements`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Station-Api-Key': 'key_org_a_secret_1234567890',
      },
      body: JSON.stringify({
        stationId: 'STN-ORG-A',
        organisationId: 'org-b',
        idempotencyKey: 'A-SPOOF-1',
        combinedMassKg: 79.2,
      }),
    });
    assert.equal(spoofedOrg.status, 403);
    const spoofBody = (await spoofedOrg.json()) as { persistenceStatus?: string };
    assert.equal(spoofBody.persistenceStatus, 'unscoped_rejected');

    // 3. Valid ingest for org-a (fails persistence -> dead-letter queue) and org-b (succeeds)
    const okA = await fetch(`${base}/api/v1/stations/measurements`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Station-Api-Key': 'key_org_a_secret_1234567890',
      },
      body: JSON.stringify({
        stationId: 'STN-ORG-A',
        idempotencyKey: 'A-1',
        combinedMassKg: 82.5,
      }),
    });
    assert.equal(okA.status, 201);
    assert.equal(((await okA.json()) as { persistenceStatus: string }).persistenceStatus, 'queued');

    // Duplicate returns 409 + persistenceStatus='duplicate'
    const dupA = await fetch(`${base}/api/v1/stations/measurements`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Station-Api-Key': 'key_org_a_secret_1234567890',
      },
      body: JSON.stringify({
        stationId: 'STN-ORG-A',
        idempotencyKey: 'A-1',
        combinedMassKg: 82.5,
      }),
    });
    assert.equal(dupA.status, 409);
    assert.equal(((await dupA.json()) as { persistenceStatus: string }).persistenceStatus, 'duplicate');

    const okB = await fetch(`${base}/api/v1/stations/measurements`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Station-Api-Key': 'key_org_b_secret_0987654321',
      },
      body: JSON.stringify({
        stationId: 'STN-ORG-B',
        idempotencyKey: 'B-1',
        combinedMassKg: 74.1,
      }),
    });
    assert.equal(okB.status, 201);

    await new Promise((r) => setTimeout(r, 40));

    // 4. Org-scoped event reads strictly isolate org-a from org-b
    const eventsA = await fetch(`${base}/api/stations/events?organisationId=org-a&since=0`, {
      headers: { Authorization: 'Bearer tok-a' },
    });
    assert.equal(eventsA.status, 200);
    const bodyA = (await eventsA.json()) as { events: Array<{ stationId: string }> };
    assert.equal(bodyA.events.length, 1);
    assert.equal(bodyA.events[0].stationId, 'STN-ORG-A');

    const crossRead = await fetch(`${base}/api/stations/events?organisationId=org-b&since=0`, {
      headers: { Authorization: 'Bearer tok-a' },
    });
    assert.equal(crossRead.status, 403);

    // 5. Dead-letter queue is org-scoped and retry recovers org-a after DB recovers
    const dlA = await fetch(`${base}/api/stations/dead-letter?organisationId=org-a`, {
      headers: { Authorization: 'Bearer tok-a' },
    });
    const dlABody = (await dlA.json()) as { deadLetters: Array<{ organisationId: string; idempotencyKey: string }> };
    assert.equal(dlABody.deadLetters.length, 1);
    assert.equal(dlABody.deadLetters[0].idempotencyKey, 'A-1');

    const dlB = await fetch(`${base}/api/stations/dead-letter?organisationId=org-b`, {
      headers: { Authorization: 'Bearer tok-b' },
    });
    const dlBBody = (await dlB.json()) as { deadLetters: unknown[] };
    assert.equal(dlBBody.deadLetters.length, 0);

    failPersistForA = false;
    const retryA = await fetch(`${base}/api/stations/dead-letter/retry`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer tok-a',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ organisationId: 'org-a' }),
    });
    assert.equal(retryA.status, 200);
    const retryBody = (await retryA.json()) as {
      result: { attempted: number; succeeded: number; failed: number };
      status: { deadLetterCount: number };
    };
    assert.equal(retryBody.result.attempted, 1);
    assert.equal(retryBody.result.succeeded, 1);
    assert.equal(retryBody.result.failed, 0);
    assert.equal(retryBody.status.deadLetterCount, 0);
    assert.ok(persistedKeys.includes('org-a:A-1'));
    assert.ok(persistedKeys.includes('org-b:B-1'));

    // 6. Restart restore preserves seq, idempotencyKey, and strict org isolation
    const restartedStore = new StationGatewayStore();
    for (const r of registry) restartedStore.registerTrustedStation(r);
    for (const ev of store.getEventsSince(0)) {
      restartedStore.restorePersistedEvent({
        seq: ev.seq,
        kind: ev.kind,
        stationId: ev.stationId,
        organisationId: ev.stationId === 'STN-ORG-A' ? 'org-a' : 'org-b',
        idempotencyKey: typeof ev.payload.idempotencyKey === 'string' ? ev.payload.idempotencyKey : null,
        payload: ev.payload,
        receivedAt: ev.receivedAt,
      });
    }
    assert.equal(restartedStore.getEventsSince(0, 'org-a').length, 1);
    assert.equal(restartedStore.getEventsSince(0, 'org-b').length, 1);
  });
});

test('Stage F.1.2: Authoritative audit SQL migration enforces all-role immutability (including Administrator), revokes browser INSERT, and commits workspace+audit atomically', () => {
  const migrationPath = resolve(
    process.cwd(),
    'supabase/migrations/202612200001_stage_f1_authoritative_audit.sql'
  );
  const sql = readFileSync(migrationPath, 'utf8').toLowerCase();

  assert.ok(sql.includes('save_workspace_with_audit'));
  assert.ok(sql.includes('migrate_embedded_audit_events'));
  assert.ok(sql.includes('is_legacy_imported'));
  assert.ok(sql.includes('revoke insert, update, delete on public.audit_events from authenticated'));
  assert.ok(sql.includes('create policy audit_update_blocked on public.audit_events'));
  assert.ok(sql.includes('create policy audit_delete_blocked on public.audit_events'));

  // Verify embedded auditEvents immutability check runs BEFORE Administrator early return
  const immutabilityIdx = sql.indexOf("jsonb_array_preserves_existing_by_id(p_existing->'auditevents'");
  const adminReturnIdx = sql.indexOf("if p_role = 'administrator' then");
  assert.ok(immutabilityIdx > 0 && adminReturnIdx > immutabilityIdx,
    'Embedded auditEvents immutability must precede Administrator early return in SQL function');
});

test('Stage F.1.2: Adversarial audit ledger suite — blocks Admin edit/delete, direct client inserts, spoofing, cross-org, unlinked corrections, and rolls back on audit DB failure', async () => {
  const backend = new InMemoryTestWorkspaceBackend();
  backend.seedMembership({ userId: 'u-admin', organisationId: 'org-aud', role: 'Administrator', status: 'active' });
  backend.seedMembership({ userId: 'u-collector', organisationId: 'org-aud', role: 'Data Collector', status: 'active' });
  backend.seedMembership({ userId: 'u-analyst', organisationId: 'org-aud', role: 'Data Analyst', status: 'active' });
  backend.seedMembership({ userId: 'u-other', organisationId: 'org-other', role: 'Administrator', status: 'active' });

  const { app } = createServerApp({
    supabaseConfigOverride: TEST_CONFIG,
    workspaceBackend: backend,
    verifyTokenOverride: async (authHeader) => {
      if (authHeader === 'Bearer tok-admin') return { ok: true, user: { id: 'u-admin', email: 'admin@org.test' }, token: 'tok-admin' };
      if (authHeader === 'Bearer tok-col') return { ok: true, user: { id: 'u-collector', email: 'col@org.test' }, token: 'tok-col' };
      if (authHeader === 'Bearer tok-ana') return { ok: true, user: { id: 'u-analyst', email: 'ana@org.test' }, token: 'tok-ana' };
      if (authHeader === 'Bearer tok-other') return { ok: true, user: { id: 'u-other', email: 'other@org2.test' }, token: 'tok-other' };
      return { ok: false, status: 401, error: 'Unauthorized' };
    },
  });

  const initialPayload = {
    organisation: { id: 'org-aud', name: 'Audit Air' },
    users: [{ id: 'u-admin', role: 'Administrator' }],
    settings: { requireVerifiedCalibration: true },
    stationIntegrationSettings: { mode: 'simulator' },
    surveys: [{ id: 'srv-aud', name: 'Winter Survey', status: 'In Progress' }],
    samplingPlans: {},
    devices: [],
    calibrationRecords: [],
    smartStations: [],
    checklistBySurvey: {},
    reports: [],
    issueOverrides: {},
    representativenessReviews: {},
    passengerMeasurements: [{ id: 'pm-1', surveyId: 'srv-aud', measuredMassKg: 77.5 }],
    baggageMeasurements: [],
    auditEvents: [
      {
        id: 'aud-legacy-1',
        timestamp: '2026-10-01T12:00:00.000Z',
        userId: 'u-admin',
        userName: 'Legacy Admin',
        userRole: 'Administrator',
        surveyId: 'srv-aud',
        actionType: 'Survey Created',
        entityId: 'srv-aud',
        summary: 'Legacy embedded creation record',
      },
    ],
  };

  await withServer(app, async (base) => {
    const put = (token: string, expectedRevision: number, payload: unknown, extra: Record<string, unknown> = {}) =>
      fetch(`${base}/api/workspace`, {
        method: 'PUT',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          organisationId: 'org-aud',
          expectedRevision,
          schemaVersion: 2,
          payload,
          ...extra,
        }),
      });

    // Seed workspace rev 1 cleanly -> atomically writes snapshot + server-derived audit event
    const initRes = await put('tok-admin', 0, initialPayload);
    assert.equal(initRes.status, 200);
    const initJson = (await initRes.json()) as { revision: number; recordedAuditCount: number };
    assert.equal(initJson.revision, 1);
    assert.ok(initJson.recordedAuditCount >= 1);

    // 1. Administrator attempting to EDIT an old embedded audit record -> 403
    const adminEditEmbedded = await put('tok-admin', 1, {
      ...initialPayload,
      auditEvents: [{ ...initialPayload.auditEvents[0], summary: 'Tampered by Admin' }],
    });
    assert.equal(adminEditEmbedded.status, 403);

    // 2. Administrator attempting to DELETE an old embedded audit record -> 403
    const adminDeleteEmbedded = await put('tok-admin', 1, {
      ...initialPayload,
      auditEvents: [],
    });
    assert.equal(adminDeleteEmbedded.status, 403);

    // Direct HTTP PUT/PATCH/DELETE on /api/audit-events/:id by Administrator -> 403
    assert.equal(
      (await fetch(`${base}/api/audit-events/aud-1`, { method: 'PUT', headers: { Authorization: 'Bearer tok-admin' } })).status,
      403
    );
    assert.equal(
      (await fetch(`${base}/api/audit-events/aud-1`, { method: 'DELETE', headers: { Authorization: 'Bearer tok-admin' } })).status,
      403
    );
    const backendMutateCheck = await backend.mutateOrDeleteAuditEvent('org-aud', 'u-admin', 'aud-1', 'DELETE');
    assert.equal(backendMutateCheck.ok, false);
    assert.equal(backendMutateCheck.status, 403);

    // 3. Data Collector attempting to edit audit history -> 403
    const colEditAudit = await put('tok-col', 1, {
      ...initialPayload,
      auditEvents: [{ ...initialPayload.auditEvents[0], summary: 'Collector tamper' }],
    });
    assert.equal(colEditAudit.status, 403);
    assert.equal(
      (await fetch(`${base}/api/audit-events/aud-1`, { method: 'PATCH', headers: { Authorization: 'Bearer tok-col' } })).status,
      403
    );

    // 4. Data Analyst attempting to directly POST a fabricated approval event -> 403
    const analystDirectPost = await fetch(`${base}/api/audit-events`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-ana', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        organisationId: 'org-aud',
        action: 'Regulatory Approval Granted',
        entityType: 'survey',
        entityId: 'srv-aud',
      }),
    });
    assert.equal(analystDirectPost.status, 403);

    // 5. User attempting to supply another person's actorId -> 403
    const impersonateActor = await put('tok-ana', 1, initialPayload, {
      auditContext: {
        organisationId: 'org-aud',
        actorId: 'u-admin',
        action: 'Sampling Plan Updated',
        entityType: 'sampling_plan',
        entityId: 'srv-aud',
      },
    });
    assert.equal(impersonateActor.status, 403);

    // 6. User attempting cross-organisation audit context or cross-org read -> 403
    const crossOrgWrite = await put('tok-admin', 1, initialPayload, {
      auditContext: {
        organisationId: 'org-other',
        action: 'Workspace Updated',
        entityType: 'workspace',
        entityId: 'org-other',
      },
    });
    assert.equal(crossOrgWrite.status, 403);
    const crossOrgRead = await fetch(`${base}/api/audit-events?organisationId=org-aud`, {
      headers: { Authorization: 'Bearer tok-other' },
    });
    assert.equal(crossOrgRead.status, 403);

    // 7. Correction without reason -> 400
    const missingReason = await put('tok-admin', 1, initialPayload, {
      auditContext: {
        organisationId: 'org-aud',
        action: 'Measurement Corrected',
        entityType: 'passenger_measurement',
        entityId: 'pm-1',
        correctionOfEventId: 'aud-base',
      },
    });
    assert.equal(missingReason.status, 400);

    // 8. Correction without original event reference -> 400
    const missingOrigRef = await put('tok-admin', 1, initialPayload, {
      auditContext: {
        organisationId: 'org-aud',
        action: 'Measurement Amended',
        entityType: 'passenger_measurement',
        entityId: 'pm-1',
        correctionReason: 'Scale zero drift fix',
      },
    });
    assert.equal(missingOrigRef.status, 400);

    // 9. Browser submitting a fabricated role -> 403
    const spoofedRole = await put('tok-col', 1, initialPayload, {
      auditContext: {
        organisationId: 'org-aud',
        actorRole: 'Administrator',
        action: 'Measurement Added',
        entityType: 'passenger_measurement',
        entityId: 'pm-2',
      },
    });
    assert.equal(spoofedRole.status, 403);

    // 10. Database failure during an audited operation -> workspace mutation rolls back atomically!
    backend.setAuditFailureSimulation(true);
    const failedAuditSave = await put('tok-col', 1, {
      ...initialPayload,
      passengerMeasurements: [
        ...initialPayload.passengerMeasurements,
        { id: 'pm-uncommitted', surveyId: 'srv-aud', measuredMassKg: 90.2 },
      ],
    });
    assert.equal(failedAuditSave.status, 502);
    // Confirm revision stayed at 1 and pm-uncommitted was NOT persisted
    const afterFailureSnap = await backend.getSnapshot('org-aud');
    assert.equal(afterFailureSnap?.revision, 1);
    assert.equal(
      ((afterFailureSnap?.payload as { passengerMeasurements: Array<{ id: string }> }).passengerMeasurements).length,
      1
    );

    // 11. Valid collector append commits atomically and appears in paginated GET /api/audit-events
    const validAppend = await put('tok-col', 1, {
      ...initialPayload,
      passengerMeasurements: [
        ...initialPayload.passengerMeasurements,
        { id: 'pm-2', surveyId: 'srv-aud', measuredMassKg: 82.4 },
      ],
    });
    assert.equal(validAppend.status, 200);

    const ledgerPage1 = await fetch(`${base}/api/audit-events?organisationId=org-aud&page=1&pageSize=10`, {
      headers: { Authorization: 'Bearer tok-admin' },
    });
    assert.equal(ledgerPage1.status, 200);
    const ledgerJson = (await ledgerPage1.json()) as {
      events: Array<{ actorId: string | null; actorRole: string | null; action: string; entityId: string; isLegacyImported: boolean }>;
      total: number;
      hasUnmigratedLegacy: boolean;
      unmigratedLegacyCount: number;
    };
    assert.equal(ledgerJson.total, 2);
    assert.equal(ledgerJson.hasUnmigratedLegacy, true);
    assert.equal(ledgerJson.unmigratedLegacyCount, 1);
    assert.ok(
      ledgerJson.events.some(
        (e) => e.actorId === 'u-collector' && e.actorRole === 'Data Collector' && e.entityId === 'pm-2' && !e.isLegacyImported
      ),
      'Verified collector action must appear in authoritative ledger with server-derived identity/role'
    );

    // 12. Idempotent legacy audit migration: preserves ID/timestamp/summary, marks isLegacyImported=true, never fabricates UUIDs, zero duplicates on re-run
    const mig1 = await fetch(`${base}/api/audit-events/migrate-legacy`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-admin', 'Content-Type': 'application/json' },
      body: JSON.stringify({ organisationId: 'org-aud' }),
    });
    assert.equal(mig1.status, 200);
    const mig1Json = (await mig1.json()) as { migratedCount: number; skippedExistingCount: number };
    assert.equal(mig1Json.migratedCount, 1);
    assert.equal(mig1Json.skippedExistingCount, 0);

    const mig2 = await fetch(`${base}/api/audit-events/migrate-legacy`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-admin', 'Content-Type': 'application/json' },
      body: JSON.stringify({ organisationId: 'org-aud' }),
    });
    assert.equal(mig2.status, 200);
    const mig2Json = (await mig2.json()) as { migratedCount: number; skippedExistingCount: number };
    assert.equal(mig2Json.migratedCount, 0);
    assert.equal(mig2Json.skippedExistingCount, 1);

    const ledgerAfterMig = await fetch(`${base}/api/audit-events?organisationId=org-aud&page=1&pageSize=10`, {
      headers: { Authorization: 'Bearer tok-admin' },
    });
    const afterMigJson = (await ledgerAfterMig.json()) as {
      events: Array<{ id: string; actorId: string | null; isLegacyImported: boolean; legacyActorName: string | null; occurredAt: string }>;
      total: number;
      hasUnmigratedLegacy: boolean;
    };
    assert.equal(afterMigJson.total, 3);
    assert.equal(afterMigJson.hasUnmigratedLegacy, false);
    const migratedRec = afterMigJson.events.find((e) => e.id === 'aud-legacy-1');
    assert.ok(migratedRec);
    assert.equal(migratedRec?.isLegacyImported, true);
    assert.equal(migratedRec?.actorId, null);
    assert.equal(migratedRec?.legacyActorName, 'Legacy Admin');
    assert.equal(migratedRec?.occurredAt, '2026-10-01T12:00:00.000Z');
  });
});

test('Stage F.1.6: /api/workspace supports 10,000-record (~8-9 MB) snapshots under 12 MB cap, rejects >12 MB with 413, and caps general /api/* at 256 KB', async () => {
  const backend = new InMemoryTestWorkspaceBackend();
  backend.seedMembership({ userId: 'u-scale', organisationId: 'org-scale', role: 'Administrator', status: 'active' });

  const { app } = createServerApp({
    supabaseConfigOverride: TEST_CONFIG,
    workspaceBackend: backend,
    verifyTokenOverride: async (authHeader) => {
      if (authHeader === 'Bearer tok-scale') {
        return { ok: true, user: { id: 'u-scale', email: 'scale@air.test' }, token: 'tok-scale' };
      }
      return { ok: false, status: 401, error: 'Unauthorized' };
    },
  });

  // Construct realistic 10,000-record workspace (~8-9 MB JSON)
  const pax10k = Array.from({ length: 10_000 }, (_, i) => ({
    id: `PM-SCALE-${String(i).padStart(5, '0')}`,
    surveyId: 'srv-scale',
    date: `2026-11-${String((i % 28) + 1).padStart(2, '0')}`,
    time: '10:15',
    flightNumber: `DW${100 + (i % 50)}`,
    originAirport: 'MUC',
    destinationAirport: 'BKK',
    routeCode: 'MUC-BKK',
    direction: i % 2 === 0 ? 'Outbound' : 'Inbound',
    season: 'Autumn',
    aircraftType: 'A350-900',
    passengerCategory: i % 3 === 0 ? 'Female' : 'Male',
    measuredMassKg: 72 + (i % 30),
    originalMassKg: 72 + (i % 30),
    unit: 'kg',
    personalBelongingsIncluded: 'Yes',
    handBaggageIncluded: 'Yes',
    deviceId: 'DW-SC-01',
    operatorId: 'OP-101',
    measurementLocation: 'Gate H24 Jetbridge',
    calibrationStatus: 'Verified',
    notes: 'Realistic 10k passenger measurement payload row for Stage F.1.6 HTTP test',
    qualityStatus: 'Valid',
    isFlagged: false,
    isExcluded: false,
    correctionHistory: [],
    createdAt: '2026-11-10T10:15:00.000Z',
  }));

  const body10k = JSON.stringify({
    organisationId: 'org-scale',
    expectedRevision: 0,
    schemaVersion: 2,
    payload: {
      organisation: { id: 'org-scale', name: 'Scale Air' },
      surveys: [{ id: 'srv-scale', name: 'Scale Survey', aircraftCategory: 'aeroplane' }],
      passengerMeasurements: pax10k,
      baggageMeasurements: [],
    },
  });
  const bytes10k = Buffer.byteLength(body10k, 'utf8');
  assert.ok(bytes10k > 4_000_000 && bytes10k < 12 * 1024 * 1024, `Expected 10k snapshot between 4 MB and 12 MB, got ${bytes10k}`);

  // Construct >12 MB oversized workspace request
  const oversizedBlob = 'X'.repeat(12 * 1024 * 1024 + 64_000);
  const bodyOver12Mb = JSON.stringify({
    organisationId: 'org-scale',
    expectedRevision: 1,
    schemaVersion: 2,
    payload: { oversizedBlob },
  });

  // Construct >256 KB non-workspace request
  const bodyOver256Kb = JSON.stringify({
    organisationId: 'org-scale',
    notes: 'Y'.repeat(300_000),
  });

  await withServer(app, async (base) => {
    const put10k = await fetch(`${base}/api/workspace`, {
      method: 'PUT',
      headers: { Authorization: 'Bearer tok-scale', 'Content-Type': 'application/json' },
      body: body10k,
    });
    assert.equal(put10k.status, 200);
    const putJson = (await put10k.json()) as { ok: boolean; revision: number };
    assert.equal(putJson.ok, true);
    assert.equal(putJson.revision, 1);

    const get10k = await fetch(`${base}/api/workspace?organisationId=org-scale`, {
      headers: { Authorization: 'Bearer tok-scale' },
    });
    assert.equal(get10k.status, 200);
    const getJson = (await get10k.json()) as {
      snapshot: { payload: { passengerMeasurements: unknown[] } };
    };
    assert.equal(getJson.snapshot.payload.passengerMeasurements.length, 10_000);

    const over12Res = await fetch(`${base}/api/workspace`, {
      method: 'PUT',
      headers: { Authorization: 'Bearer tok-scale', 'Content-Type': 'application/json' },
      body: bodyOver12Mb,
    });
    assert.equal(over12Res.status, 413);
    const over12Json = (await over12Res.json()) as { error: string };
    assert.ok(over12Json.error.includes('12 MB'));

    const nonWorkspaceRes = await fetch(`${base}/api/audit-events/migrate-legacy`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-scale', 'Content-Type': 'application/json' },
      body: bodyOver256Kb,
    });
    assert.equal(nonWorkspaceRes.status, 413);
    const nonWsJson = (await nonWorkspaceRes.json()) as { error: string };
    assert.ok(nonWsJson.error.includes('256 KB'));
  });
});

test('Stage F.1.6: Normalized PostgreSQL migration defines additive org-scoped tables, RLS, backfill, and parity checks', () => {
  const migrationPath = resolve(
    process.cwd(),
    'supabase/migrations/202612200002_stage_f1_normalized_tables.sql'
  );
  const sql = readFileSync(migrationPath, 'utf8').toLowerCase();

  for (const table of [
    'public.surveys',
    'public.sampling_plans',
    'public.devices',
    'public.calibration_records',
    'public.passenger_measurements',
    'public.baggage_measurements',
    'public.quality_issues',
    'public.calculation_runs',
    'public.reports',
  ]) {
    assert.ok(sql.includes(table), `Missing table ${table} in 202612200002`);
  }
  assert.ok(sql.includes('organisation_id text not null'));
  assert.ok(sql.includes('public.is_org_member(organisation_id)'));
  assert.ok(sql.includes('backfill_workspace_to_normalized'));
  assert.ok(sql.includes('verify_normalized_parity'));
  assert.ok(sql.includes('cross_org_fk_violations'));
});

test('Stage F.2 (Part A & B/C): Baseline F2 migration checksum preserved and 202612200003 revokes public/anon/authenticated RPC execution', () => {
  const f2Path = resolve(
    process.cwd(),
    'supabase/migrations/202612190001_stage_f2_rbac_and_audit_hardening.sql'
  );
  const f2Sha = createHash('sha256').update(readFileSync(f2Path)).digest('hex');
  assert.equal(
    f2Sha,
    'c973e11f27ff5420016b2306446c0c94d834f95361f83b2f1065bfebf18e0b02',
    'Stage F2 baseline migration must remain byte-identical'
  );

  const f2SecPath = resolve(
    process.cwd(),
    'supabase/migrations/202612200003_stage_f2_security_and_audit_hardening.sql'
  );
  const sql = readFileSync(f2SecPath, 'utf8').toLowerCase();

  assert.ok(sql.includes('drop function if exists public.verify_normalized_parity(text);'));
  for (const fnSig of [
    'public.verify_normalized_parity(text, uuid)',
    'public.save_workspace_with_audit(text, bigint, jsonb, integer, text, uuid, jsonb)',
    'public.save_workspace_snapshot_optimistic(text, bigint, jsonb, integer, text, uuid)',
    'public.migrate_embedded_audit_events(text)',
    'public.migrate_embedded_audit_events_v2(text, uuid)',
    'public.backfill_workspace_to_normalized(text)',
  ]) {
    assert.ok(
      sql.includes(`revoke all on function ${fnSig} from public, anon, authenticated`),
      `Missing revoke for ${fnSig}`
    );
    assert.ok(
      sql.includes(`grant execute on function ${fnSig} to service_role`),
      `Missing service_role grant for ${fnSig}`
    );
  }
  assert.ok(sql.includes('create table if not exists public.audit_migration_state'));
  assert.ok(sql.includes('create table if not exists public.legacy_audit_event_mappings'));
  assert.ok(sql.includes('revoke all on public.audit_migration_state from public, anon'));
  assert.ok(sql.includes('revoke insert, update, delete on public.audit_migration_state from authenticated'));
  assert.ok(sql.includes('revoke all on public.legacy_audit_event_mappings from public, anon'));
  assert.ok(sql.includes('revoke insert, update, delete on public.legacy_audit_event_mappings from authenticated'));
});

test('Stage F.2 (Keys & Guardrails): Supports publishable/secret headers, rejects exposed client secrets, and enforces staging project-ref safety', () => {
  const modernCfg = readSupabaseServerConfig({
    APP_ENV: 'staging',
    SUPABASE_URL: 'https://dwstaging123.supabase.co',
    SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_demo_public_123456',
    SUPABASE_SECRET_KEY: 'sb_secret_server_only_1234567890',
    ALLOWED_STAGING_PROJECT_REF: 'dwstaging123',
    PROHIBITED_PRODUCTION_PROJECT_REF: 'dwprod999',
  });
  assert.equal(modernCfg.configured, true);
  assert.equal(modernCfg.keyConfiguration, 'publishable_secret');
  assert.equal(modernCfg.appEnv, 'staging');
  assert.equal(modernCfg.supabaseProjectRef, 'dwstaging123');
  assert.equal(modernCfg.stagingGuardrailOk, true);

  const nonJwtPriv = buildSupabasePrivilegedHeaders(modernCfg);
  assert.equal(nonJwtPriv.apikey, 'sb_secret_server_only_1234567890');
  assert.equal(nonJwtPriv.Authorization, undefined, 'Non-JWT sb_secret_* key must not send Authorization Bearer');

  const pubHeaders = buildSupabasePublicHeaders(modernCfg);
  assert.equal(pubHeaders.apikey, 'sb_publishable_demo_public_123456');
  assert.equal(pubHeaders.Authorization, undefined);

  const legacyCfg = readSupabaseServerConfig({
    SUPABASE_URL: 'https://dwprod999.supabase.co',
    SUPABASE_ANON_KEY: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJyb2xlIjoiYW5vbiJ9.sig',
    SUPABASE_SERVICE_ROLE_KEY: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJyb2xlIjoic2VydmljZV9yb2xlIn0.sig',
  });
  assert.equal(legacyCfg.keyConfiguration, 'legacy_jwt');
  const jwtPriv = buildSupabasePrivilegedHeaders(legacyCfg);
  assert.equal(
    jwtPriv.Authorization,
    'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJyb2xlIjoic2VydmljZV9yb2xlIn0.sig'
  );

  const badStartup = validateStartupEnvironment({
    APP_ENV: 'staging',
    SUPABASE_URL: 'https://dwprod999.supabase.co',
    SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_demo_public_123456',
    SUPABASE_SECRET_KEY: 'sb_secret_server_only_1234567890',
    ALLOWED_STAGING_PROJECT_REF: 'dwstaging123',
    PROHIBITED_PRODUCTION_PROJECT_REF: 'dwprod999',
    VITE_SUPABASE_SECRET_KEY: 'sb_secret_leaked',
  });
  assert.ok(badStartup.errors.length >= 2);
  assert.ok(badStartup.errors.some((e) => e.includes('PROHIBITED_PRODUCTION_PROJECT_REF')));
  assert.ok(badStartup.errors.some((e) => e.includes('VITE_')));
});

test('Stage F.2 (Security Fix 1): POST /api/admin/workspaces/verify-normalized-parity enforces full role, cross-org, revoked, and spoofing matrix', async () => {
  const backend = new InMemoryTestWorkspaceBackend();
  const basePayload = {
    organisation: { id: 'org-a', name: 'Airline A' },
    surveys: [{ id: 'srv-1', name: 'Survey 1', status: 'In Progress' }],
    passengerMeasurements: [
      { id: 'px-1', surveyId: 'srv-1', passengerCategory: 'Male', measuredMassKg: 82.0 },
    ],
    baggageMeasurements: [
      { id: 'bg-1', surveyId: 'srv-1', weightKg: 19.5 },
    ],
  };

  const tokens: Record<string, { id: string; email: string; memberships: Array<{ organisationId: string; role: any; status: 'active' | 'revoked' }> }> = {
    'tok-admin-a': {
      id: '11111111-1111-4111-8111-111111111111',
      email: 'admin-a@airline.test',
      memberships: [{ organisationId: 'org-a', role: 'Administrator', status: 'active' }],
    },
    'tok-mgr-a': {
      id: '22222222-2222-4222-8222-222222222222',
      email: 'mgr-a@airline.test',
      memberships: [{ organisationId: 'org-a', role: 'Survey Manager', status: 'active' }],
    },
    'tok-col-a': {
      id: '33333333-3333-4333-8333-333333333333',
      email: 'col-a@airline.test',
      memberships: [{ organisationId: 'org-a', role: 'Data Collector', status: 'active' }],
    },
    'tok-ana-a': {
      id: '44444444-4444-4444-8444-444444444444',
      email: 'ana-a@airline.test',
      memberships: [{ organisationId: 'org-a', role: 'Data Analyst', status: 'active' }],
    },
    'tok-rev-a': {
      id: '55555555-5555-4555-8555-555555555555',
      email: 'rev-a@airline.test',
      memberships: [{ organisationId: 'org-a', role: 'Reviewer', status: 'active' }],
    },
    'tok-revoked-admin': {
      id: '66666666-6666-4666-8666-666666666666',
      email: 'revoked@airline.test',
      memberships: [{ organisationId: 'org-a', role: 'Administrator', status: 'revoked' }],
    },
  };

  for (const u of Object.values(tokens)) {
    for (const m of u.memberships) {
      backend.seedMembership({
        userId: u.id,
        organisationId: m.organisationId,
        organisationName: m.organisationId,
        role: m.role,
        status: m.status,
      });
    }
  }
  backend.seedMembership({
    userId: '77777777-7777-4777-8777-777777777777',
    organisationId: 'org-b',
    organisationName: 'org-b',
    role: 'Administrator',
    status: 'active',
  });

  await backend.saveSnapshotOptimistic({
    organisationId: 'org-a',
    expectedRevision: 0,
    payload: basePayload,
    schemaVersion: 2,
    updatedBy: '11111111-1111-4111-8111-111111111111',
  });
  await backend.saveSnapshotOptimistic({
    organisationId: 'org-b',
    expectedRevision: 0,
    payload: {
      organisation: { id: 'org-b', name: 'Airline B' },
      surveys: [{ id: 'srv-b1', name: 'Survey B1', status: 'In Progress' }],
      passengerMeasurements: [],
      baggageMeasurements: [],
    },
    schemaVersion: 2,
    updatedBy: '77777777-7777-4777-8777-777777777777',
  });

  const { app } = createServerApp({
    supabaseConfigOverride: {
      ...TEST_CONFIG,
      serviceRoleKeyConfigured: true,
      serviceRoleKey: 'sb_secret_test',
      appEnv: 'staging',
      stagingGuardrailOk: true,
    },
    workspaceBackend: backend,
    verifyTokenOverride: async (authHeader) => {
      const tok = (authHeader || '').replace(/^Bearer\s+/i, '');
      const u = tokens[tok];
      if (!u) return { ok: false, status: 401, error: 'Unauthorized' };
      return { ok: true, user: { id: u.id, email: u.email }, token: tok };
    },
  });

  await withServer(app, async (base) => {
    const callParity = (token: string | null, body: Record<string, unknown>) =>
      fetch(`${base}/api/admin/workspaces/verify-normalized-parity`, {
        method: 'POST',
        headers: {
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
      });

    // Unauthenticated -> 401
    const unauth = await callParity(null, { organisationId: 'org-a' });
    assert.equal(unauth.status, 401);

    // Admin A -> Org A -> 200 PASS
    const adminA = await callParity('tok-admin-a', { organisationId: 'org-a' });
    assert.equal(adminA.status, 200);
    const adminAJson = (await adminA.json()) as { parityStatus: string; parityPassed: boolean };
    assert.equal(adminAJson.parityStatus, 'PASS');
    assert.equal(adminAJson.parityPassed, true);

    // Admin A -> Org B -> 403
    const crossOrg = await callParity('tok-admin-a', { organisationId: 'org-b' });
    assert.equal(crossOrg.status, 403);

    // Survey Manager A -> Org A -> 200 PASS
    const mgrA = await callParity('tok-mgr-a', { organisationId: 'org-a' });
    assert.equal(mgrA.status, 200);

    // Collector, Analyst, Reviewer, Revoked -> 403
    assert.equal((await callParity('tok-col-a', { organisationId: 'org-a' })).status, 403);
    assert.equal((await callParity('tok-ana-a', { organisationId: 'org-a' })).status, 403);
    assert.equal((await callParity('tok-rev-a', { organisationId: 'org-a' })).status, 403);
    assert.equal((await callParity('tok-revoked-admin', { organisationId: 'org-a' })).status, 403);

    // Spoofed requesterId / role in body -> 403
    const spoofedReq = await callParity('tok-admin-a', {
      organisationId: 'org-a',
      requesterId: '22222222-2222-4222-8222-222222222222',
    });
    assert.equal(spoofedReq.status, 403);
    const spoofedRole = await callParity('tok-col-a', {
      organisationId: 'org-a',
      role: 'Administrator',
    });
    assert.equal(spoofedRole.status, 403);
  });
});

test('Stage F.2 (Security Fix 2): Blocks fabricated Survey Approved strings, validates role-gated status transition, and rolls back failed transactions', async () => {
  const backend = new InMemoryTestWorkspaceBackend();
  const adminId = '11111111-1111-4111-8111-111111111111';
  const analystId = '44444444-4444-4444-8444-444444444444';
  backend.seedMembership({
    userId: adminId,
    organisationId: 'org-sec',
    organisationName: 'Security Air',
    role: 'Administrator',
    status: 'active',
  });
  backend.seedMembership({
    userId: analystId,
    organisationId: 'org-sec',
    organisationName: 'Security Air',
    role: 'Data Analyst',
    status: 'active',
  });

  const initialPayload = {
    organisation: { id: 'org-sec', name: 'Security Air' },
    surveys: [{ id: 'srv-1', name: 'Winter Survey', status: 'Review Required' }],
    passengerMeasurements: [{ id: 'px-1', surveyId: 'srv-1', measuredMassKg: 78.4 }],
  };
  await backend.saveSnapshotOptimistic({
    organisationId: 'org-sec',
    expectedRevision: 0,
    payload: initialPayload,
    schemaVersion: 2,
    updatedBy: adminId,
  });

  const { app } = createServerApp({
    supabaseConfigOverride: {
      ...TEST_CONFIG,
      serviceRoleKeyConfigured: true,
      serviceRoleKey: 'sb_secret_test',
      stagingGuardrailOk: true,
    },
    workspaceBackend: backend,
    verifyTokenOverride: async (authHeader) => {
      if (authHeader === 'Bearer tok-admin') {
        return { ok: true, user: { id: adminId, email: 'admin@sec.test' }, token: 'tok-admin' };
      }
      if (authHeader === 'Bearer tok-analyst') {
        return { ok: true, user: { id: analystId, email: 'analyst@sec.test' }, token: 'tok-analyst' };
      }
      return { ok: false, status: 401, error: 'Unauthorized' };
    },
  });

  await withServer(app, async (base) => {
    // 1. Direct fabrication of auditContext { action: 'Survey Approved' } without approval state transition -> 403
    const fabRes = await fetch(`${base}/api/workspace`, {
      method: 'PUT',
      headers: { Authorization: 'Bearer tok-admin', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        organisationId: 'org-sec',
        expectedRevision: 1,
        schemaVersion: 2,
        payload: {
          ...initialPayload,
          passengerMeasurements: [{ id: 'px-1', surveyId: 'srv-1', measuredMassKg: 79.0 }],
        },
        auditContext: {
          action: 'Survey Approved',
          entityType: 'survey',
          entityId: 'srv-1',
          summary: 'Fabricated approval string',
        },
      }),
    });
    assert.equal(fabRes.status, 403);

    // 2. Data Analyst cannot transition survey status to 'Approved' -> 403
    const analystApproveRes = await fetch(`${base}/api/workspace`, {
      method: 'PUT',
      headers: { Authorization: 'Bearer tok-analyst', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        organisationId: 'org-sec',
        expectedRevision: 1,
        schemaVersion: 2,
        payload: {
          ...initialPayload,
          surveys: [{ id: 'srv-1', name: 'Winter Survey', status: 'Approved' }],
        },
      }),
    });
    assert.equal(analystApproveRes.status, 403);

    // 3. Direct diff derivation blocks non-approving role
    assert.throws(() =>
      deriveAuditEventsFromWorkspaceDiff({
        organisationId: 'org-sec',
        existingPayload: initialPayload,
        nextPayload: {
          ...initialPayload,
          surveys: [{ id: 'srv-1', name: 'Winter Survey', status: 'Approved' }],
        },
        actorRole: 'Data Analyst',
      })
    );

    // 4. Administrator transitioning status -> 'Approved' produces authoritative 'Survey Approved' event
    const adminApproveRes = await fetch(`${base}/api/workspace`, {
      method: 'PUT',
      headers: { Authorization: 'Bearer tok-admin', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        organisationId: 'org-sec',
        expectedRevision: 1,
        schemaVersion: 2,
        payload: {
          ...initialPayload,
          surveys: [{ id: 'srv-1', name: 'Winter Survey', status: 'Approved' }],
        },
      }),
    });
    assert.equal(adminApproveRes.status, 200);
    const auditAfterApprove = await backend.listAuditEvents('org-sec', { page: 1, pageSize: 20 });
    assert.ok(auditAfterApprove.events.some((e) => e.action === 'Survey Approved' && e.actorRole === 'Administrator'));

    // 5. Simulated DB audit failure rolls back snapshot completely (revision stays 2)
    backend.setAuditFailureSimulation(true);
    const failSave = await fetch(`${base}/api/workspace`, {
      method: 'PUT',
      headers: { Authorization: 'Bearer tok-admin', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        organisationId: 'org-sec',
        expectedRevision: 2,
        schemaVersion: 2,
        payload: {
          ...initialPayload,
          surveys: [{ id: 'srv-1', name: 'Should Rollback', status: 'Approved' }],
        },
      }),
    });
    assert.equal(failSave.status, 502);
    const snapAfterFail = await backend.getSnapshot('org-sec');
    assert.equal(snapAfterFail?.revision, 2);
    assert.equal((snapAfterFail?.payload as { surveys: Array<{ name: string }> }).surveys[0].name, 'Winter Survey');
  });
});

test('Stage F.2 (Part D — Scenarios A-C, F, H): Audit deduplication matches canonical records, flags ambiguous entries, prevents re-runs, and enforces org isolation', async () => {
  const backend = new InMemoryTestWorkspaceBackend();
  const adminId = '11111111-1111-4111-8111-111111111111';
  backend.seedMembership({
    userId: adminId,
    organisationId: 'org-dedup',
    organisationName: 'Dedup Air',
    role: 'Administrator',
    status: 'active',
  });

  const nowIso = new Date().toISOString();
  const within1sIso = new Date(Date.now() + 500).toISOString();

  await backend.saveWorkspaceWithAudit({
    organisationId: 'org-dedup',
    expectedRevision: 0,
    payload: {
      organisation: { id: 'org-dedup', name: 'Dedup Air' },
      surveys: [{ id: 'srv-1', name: 'Survey One' }],
      auditEvents: [
        {
          id: 'AUD-EXACT-1',
          timestamp: nowIso,
          actionType: 'Survey Created',
          userName: 'Old Admin',
          userRole: 'Administrator',
          entityId: 'srv-1',
          entityType: 'survey',
          summary: 'Exact duplicate embedded event',
        },
        {
          id: 'AUD-DET-CLIENT-1',
          timestamp: within1sIso,
          actionType: 'Survey Created',
          userName: 'Old Admin',
          userRole: 'Administrator',
          entityId: 'srv-det',
          entityType: 'survey',
          summary: 'Deterministic timestamp match',
        },
        {
          id: 'AUD-AMB-CLIENT-1',
          timestamp: within1sIso,
          actionType: 'Measurement Updated',
          userName: 'Old Collector',
          userRole: 'Data Collector',
          entityId: 'px-amb',
          entityType: 'passenger_measurement',
          summary: 'Ambiguous timestamp client entry',
        },
        {
          id: 'AUD-UNMATCHED-1',
          timestamp: '2026-10-15T08:00:00Z',
          actionType: 'Device Registered',
          userName: 'Historical Staff',
          userRole: 'Administrator',
          entityId: 'DEV-OLD-1',
          entityType: 'device',
          summary: 'Unmatched historical device registration',
        },
      ],
    },
    schemaVersion: 2,
    updatedBy: adminId,
    actorRole: 'Administrator',
    auditEvents: [
      {
        id: 'AUD-EXACT-1',
        action: 'Survey Created',
        entityType: 'survey',
        entityId: 'srv-1',
        summary: 'Canonical exact event',
      },
      {
        id: 'AUD-CANON-DET-1',
        action: 'Survey Created',
        entityType: 'survey',
        entityId: 'srv-det',
        summary: 'Canonical deterministic event',
      },
      {
        id: 'AUD-CANON-AMB-1',
        action: 'Measurement Updated',
        entityType: 'passenger_measurement',
        entityId: 'px-amb',
        summary: 'Ambiguous candidate 1',
      },
      {
        id: 'AUD-CANON-AMB-2',
        action: 'Measurement Updated',
        entityType: 'passenger_measurement',
        entityId: 'px-amb',
        summary: 'Ambiguous candidate 2',
      },
    ],
  });

  // First migration run
  const mig1 = await backend.migrateLegacyAuditEvents('org-dedup', adminId);
  assert.equal(mig1.status, 'completed');
  assert.equal(mig1.existingCanonicalMatches, 2, 'Exact ID + Deterministic key matched canonical rows without duplication');
  assert.equal(mig1.migratedCount, 1, '1 unmatched legacy event imported');
  assert.equal(mig1.unresolvedCount, 1, '1 ambiguous entry preserved for review instead of silent merge');

  const mappings = backend.getLegacyAuditMappings('org-dedup');
  assert.equal(mappings.find((m) => m.legacyEventId === 'AUD-EXACT-1')?.matchingStrategy, 'exact_id');
  assert.equal(mappings.find((m) => m.legacyEventId === 'AUD-DET-CLIENT-1')?.matchingStrategy, 'deterministic_key');
  assert.equal(mappings.find((m) => m.legacyEventId === 'AUD-AMB-CLIENT-1')?.matchingStrategy, 'legacy_unverified');
  assert.equal(mappings.find((m) => m.legacyEventId === 'AUD-UNMATCHED-1')?.matchingStrategy, 'legacy_imported');

  // Verify audit listing now reports hasUnmigratedLegacy === false & total === 6 (4 canonical + 2 imported/preserved)
  const listAfter = await backend.listAuditEvents('org-dedup', { page: 1, pageSize: 50 });
  assert.equal(listAfter.hasUnmigratedLegacy, false);
  assert.equal(listAfter.auditMigrationState?.status, 'completed');
  assert.equal(listAfter.total, 6);

  // Second migration run -> idempotent 'already_completed' with 0 new insertions
  const mig2 = await backend.migrateLegacyAuditEvents('org-dedup', adminId);
  assert.equal(mig2.status, 'already_completed');
  assert.equal(mig2.migratedCount, 0);
});

test('Stage F.2 (Synthetic Staging Seed): Two-airline dataset meets EASA scale (>=2,000 pax/bags, >=100 flights) with zero PII', () => {
  const ds1 = buildTwoOrgSyntheticStagingDataset();
  const ds2 = buildTwoOrgSyntheticStagingDataset();

  assert.equal(ds1.organisations.length, 2);
  assert.equal(ds1.organisations[0].id, 'org-northstar-staging');
  assert.equal(ds1.organisations[1].id, 'org-bluewing-staging');
  assert.ok(ds1.summary.northstarPaxCount >= 2000);
  assert.ok(ds1.summary.northstarBaggageCount >= 2000);
  assert.ok(ds1.summary.northstarFlightCount >= 100);
  assert.ok(ds1.summary.northstarLegacyAuditCount >= 3);
  assert.ok(ds1.summary.bluewingPaxCount >= 50);

  // Deterministic output
  assert.equal(
    ds1.organisations[0].payload.passengerMeasurements[42].measuredMassKg,
    ds2.organisations[0].payload.passengerMeasurements[42].measuredMassKg
  );

  // Zero sensitive PII patterns in serialized seed
  const serialized = JSON.stringify(ds1).toLowerCase();
  for (const forbidden of ['passport', 'ssn', 'credit_card', 'real_pnr']) {
    assert.equal(serialized.includes(forbidden), false, `Forbidden PII term found: ${forbidden}`);
  }
});




