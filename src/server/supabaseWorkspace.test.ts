import test from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { createServerApp } from '../../server.ts';
import {
  buildStorageStatusReport,
  InMemoryTestWorkspaceBackend,
  readSupabaseServerConfig,
  verifySupabaseAccessToken,
  type SupabaseServerConfig,
} from './supabaseWorkspace.ts';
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
