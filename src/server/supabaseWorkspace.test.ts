import test from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { createServerApp } from '../../server.ts';
import {
  buildStorageStatusReport,
  InMemoryTestWorkspaceBackend,
  readSupabaseServerConfig,
  TelemetryPersistenceQueue,
  validateWorkspaceWritePermissions,
  verifySupabaseAccessToken,
  type SupabaseServerConfig,
} from './supabaseWorkspace.ts';
import { StationGatewayStore } from './stationGateway.ts';
import { createWorkspaceRepository } from '../storage/workspaceRepository.ts';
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



