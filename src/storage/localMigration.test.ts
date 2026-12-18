import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import {
  buildLocalWorkspaceBackupJson,
  computeCanonicalWorkspaceChecksum,
  detectLocalWorkspaces,
  LOCAL_STORAGE_KEYS,
  verifyMigrationIntegrity,
} from './localMigration.ts';
import {
  computePayloadChecksumSha256,
  InMemoryTestWorkspaceBackend,
  readSupabaseServerConfig,
  SupabasePostgrestWorkspaceBackend,
  validateStartupEnvironment,
  type TelemetryPersistenceRecord,
} from '../server/supabaseWorkspace.ts';
import { createServerApp } from '../../server.ts';

function createMemoryStorage(initial: Record<string, string>) {
  const data = new Map<string, string>(Object.entries(initial));
  return {
    getItem: (key: string) => data.get(key) ?? null,
    snapshot: () => new Map(data),
  };
}

test('detectLocalWorkspaces inspects v2/v1 read-only and handles empty or malformed JSON', () => {
  const v2Obj = {
    schemaVersion: 2,
    surveys: [{ id: 's-1', name: 'MUC-BKK Winter' }],
    passengerMeasurements: [{ id: 'm-1' }, { id: 'm-2' }],
    baggageMeasurements: [{ id: 'b-1' }],
    devices: [{ id: 'd-1' }],
    calibrationRecords: [],
    smartStations: [],
  };
  const v1Obj = {
    surveys: [{ id: 's-old', name: 'Legacy Survey' }],
    passengerMeasurements: [{ id: 'm-old' }],
  };
  const storage = createMemoryStorage({
    [LOCAL_STORAGE_KEYS.v2]: JSON.stringify(v2Obj),
    [LOCAL_STORAGE_KEYS.v1]: JSON.stringify(v1Obj),
  });

  const detected = detectLocalWorkspaces(storage);
  assert.equal(detected.length, 2);

  const d2 = detected.find((d) => d.key === LOCAL_STORAGE_KEYS.v2)!;
  assert.equal(d2.validJson, true);
  assert.equal(d2.schemaVersion, 2);
  assert.equal(d2.recordCounts.surveys, 1);
  assert.equal(d2.recordCounts.passengerMeasurements, 2);
  assert.deepEqual(d2.surveyNames, ['MUC-BKK Winter']);
  assert.equal(d2.checksumSha256, computePayloadChecksumSha256(v2Obj));

  const d1 = detected.find((d) => d.key === LOCAL_STORAGE_KEYS.v1)!;
  assert.equal(d1.validJson, true);
  assert.equal(d1.schemaVersion, 1);
  assert.equal(d1.recordCounts.passengerMeasurements, 1);

  // Storage was not mutated
  assert.equal(storage.snapshot().size, 2);

  // Malformed JSON and empty storage
  const broken = detectLocalWorkspaces(
    createMemoryStorage({
      [LOCAL_STORAGE_KEYS.v2]: '{bad json',
      [LOCAL_STORAGE_KEYS.v1]: '   ',
    })
  );
  assert.equal(broken.length, 1);
  assert.equal(broken[0].validJson, false);
  assert.equal(broken[0].checksumSha256, null);
  assert.ok(broken[0].parseError);

  assert.deepEqual(detectLocalWorkspaces(createMemoryStorage({})), []);
  assert.deepEqual(detectLocalWorkspaces(null), []);
});

test('buildLocalWorkspaceBackupJson emits verifiable envelope matching server checksum', () => {
  const payload = {
    schemaVersion: 2,
    surveys: [{ id: 's-1', name: 'Test Survey' }],
    passengerMeasurements: [{ id: 'p-1', massKg: 78.4 }],
    devices: [],
  };
  const json = buildLocalWorkspaceBackupJson(JSON.stringify(payload), LOCAL_STORAGE_KEYS.v2, 2);
  const parsed = JSON.parse(json) as {
    format: string;
    sourceKey: string;
    schemaVersion: number;
    checksumSha256: string;
    recordCounts: { surveys: number; passengerMeasurements: number };
    workspace: typeof payload;
  };
  assert.equal(parsed.format, 'definite-weight-local-migration-backup');
  assert.equal(parsed.sourceKey, LOCAL_STORAGE_KEYS.v2);
  assert.equal(parsed.schemaVersion, 2);
  assert.equal(parsed.checksumSha256, computeCanonicalWorkspaceChecksum(payload));
  assert.equal(parsed.checksumSha256, computePayloadChecksumSha256(payload));
  assert.equal(parsed.recordCounts.surveys, 1);
  assert.equal(parsed.recordCounts.passengerMeasurements, 1);
});

test('verifyMigrationIntegrity confirms matching checksums/counts and flags mismatches', () => {
  const checksum = 'abcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890';
  const okRes = verifyMigrationIntegrity({
    localCounts: { surveys: 3, passengerMeasurements: 120, devices: 5 },
    remoteCounts: { surveys: 3, passengerMeasurements: 120, devices: 5 },
    localChecksum: checksum,
    remoteChecksum: checksum.toUpperCase(),
  });
  assert.equal(okRes.ok, true);
  assert.equal(okRes.checksumMatch, true);
  assert.equal(okRes.countsMatch, true);
  assert.equal(okRes.mismatches.length, 0);

  const badRes = verifyMigrationIntegrity({
    localCounts: { surveys: 3, passengerMeasurements: 120 },
    remoteCounts: { surveys: 3, passengerMeasurements: 118 },
    localChecksum: checksum,
    remoteChecksum: '0000000000000000000000000000000000000000000000000000000000000000',
  });
  assert.equal(badRes.ok, false);
  assert.equal(badRes.countsMatch, false);
  assert.equal(badRes.checksumMatch, false);
  assert.ok(badRes.mismatches.length >= 2);
  assert.match(badRes.recommendation, /Do NOT delete/i);
});

test('validateStartupEnvironment distinguishes clean demo env from malformed or weak secrets', () => {
  const demo = validateStartupEnvironment({});
  assert.equal(demo.errors.length, 0);
  assert.equal(demo.warnings.length, 0);

  const weak = validateStartupEnvironment({
    SUPABASE_URL: 'not-a-valid-url',
    SMART_STATION_INGEST_API_KEY: 'too-short',
    TELEMETRY_ORGANISATION_ID: 'org-lh',
    SMART_STATION_API_BASE_URL: 'http://user:pass@example.com',
  });
  assert.ok(weak.errors.some((e) => e.includes('SUPABASE_URL')));
  assert.ok(weak.errors.some((e) => e.includes('embedded credentials')));
  assert.ok(weak.warnings.some((w) => w.includes('SMART_STATION_INGEST_API_KEY')));
  // Never leaks secret values in messages
  assert.equal(weak.warnings.join(' ').includes('too-short'), false);
  assert.equal(weak.errors.join(' ').includes('user:pass'), false);
});

test('GET /api/health returns safe non-secret health payload and telemetry hook persists events', async () => {
  const persisted: TelemetryPersistenceRecord[] = [];
  const { app, store } = createServerApp({
    supabaseConfigOverride: readSupabaseServerConfig({}),
    telemetryOrganisationId: 'org-test',
    onTelemetryPersist: async (record) => {
      persisted.push(record);
    },
  });

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    const res = await fetch(`${baseUrl}/api/health`);
    assert.equal(res.status, 200);
    const body = (await res.json()) as Record<string, unknown>;
    assert.equal(body.ok, true);
    assert.equal(body.status, 'healthy');
    assert.equal(body.storageMode, 'demo_only');
    assert.equal('serviceRoleKey' in body, false);
    assert.equal('apiKey' in body, false);

    // Emit a station registration event through store and confirm hook receives it
    const reg = store.registerStation({
      stationId: 'ST-TEST-01',
      stationName: 'Gate A1 Test',
      airportCode: 'MUC',
    });
    assert.equal(reg.httpStatus, 201);
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(persisted.length, 1);
    assert.equal(persisted[0].organisationId, 'org-test');
    assert.equal(persisted[0].stationId, 'ST-TEST-01');
    assert.equal(persisted[0].eventType, 'register');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('SupabasePostgrestWorkspaceBackend persists and loads station telemetry idempotently', async () => {
  const calls: { url: string; method: string; headers: Record<string, string>; body?: string }[] = [];
  const fakeFetch: typeof fetch = async (input, init) => {
    const url = String(input);
    const method = init?.method || 'GET';
    const headers = (init?.headers || {}) as Record<string, string>;
    calls.push({ url, method, headers, body: init?.body ? String(init.body) : undefined });

    if (method === 'POST') {
      return new Response(null, { status: 201 });
    }
    return new Response(
      JSON.stringify([
        {
          organisation_id: 'org-lh',
          station_id: 'ST-01',
          event_type: 'measurement',
          seq: 42,
          idempotency_key: 'idem-42',
          payload: { combinedMassKg: 81.2 },
          recorded_at: '2026-12-18T10:00:00.000Z',
          received_at: '2026-12-18T10:00:01.000Z',
        },
      ]),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  };

  const config = readSupabaseServerConfig({
    SUPABASE_URL: 'https://example-project.supabase.co',
    SUPABASE_ANON_KEY: 'anon-key-value-123456',
    SUPABASE_SERVICE_ROLE_KEY: 'service-role-secret-123456',
  });
  const backend = new SupabasePostgrestWorkspaceBackend(config, fakeFetch);

  const res = await backend.persistTelemetryEvent({
    organisationId: 'org-lh',
    stationId: 'ST-01',
    eventType: 'measurement',
    seq: 42,
    idempotencyKey: 'idem-42',
    payload: { combinedMassKg: 81.2 },
    recordedAt: '2026-12-18T10:00:00.000Z',
    receivedAt: '2026-12-18T10:00:01.000Z',
  });
  assert.deepEqual(res, { ok: true, duplicate: false });
  assert.equal(calls[0].method, 'POST');
  assert.ok(calls[0].url.endsWith('/rest/v1/station_telemetry_events'));
  assert.match(calls[0].headers.Prefer || '', /ignore-duplicates/);
  const sent = JSON.parse(calls[0].body || '{}') as Record<string, unknown>;
  assert.equal(sent.organisation_id, 'org-lh');
  assert.equal(sent.idempotency_key, 'idem-42');
  assert.equal(sent.seq, 42);

  const loaded = await backend.loadTelemetryEvents('org-lh', 10);
  assert.equal(loaded.length, 1);
  assert.equal(loaded[0].seq, 42);
  assert.equal(loaded[0].stationId, 'ST-01');
  assert.equal(loaded[0].idempotencyKey, 'idem-42');
});

test('User-facing station telemetry endpoints enforce auth and org membership when Supabase is configured', async () => {
  const backend = new InMemoryTestWorkspaceBackend();
  backend.seedMembership({
    userId: 'usr-pilot',
    organisationId: 'org-lh',
    role: 'Survey Manager',
    status: 'active',
  });

  const supaConfig = readSupabaseServerConfig({
    SUPABASE_URL: 'https://example-project.supabase.co',
    SUPABASE_ANON_KEY: 'anon-key-value-123456',
  });

  const { app } = createServerApp({
    supabaseConfigOverride: supaConfig,
    workspaceBackend: backend,
    verifyTokenOverride: async (authHeader) => {
      if (authHeader === 'Bearer valid-token') {
        return {
          ok: true,
          user: { id: 'usr-pilot', email: 'pilot@example.com' },
          token: 'valid-token',
        };
      }
      return { ok: false, status: 401, error: 'Missing or invalid Bearer token.' };
    },
  });

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    // Non-secret readiness remains accessible
    const readinessRes = await fetch(`${baseUrl}/api/stations/readiness`);
    assert.equal(readinessRes.status, 200);

    // Unauthenticated telemetry reads and actions rejected with 401
    assert.equal((await fetch(`${baseUrl}/api/stations/events`)).status, 401);
    assert.equal((await fetch(`${baseUrl}/api/stations/stream`)).status, 401);
    assert.equal(
      (await fetch(`${baseUrl}/api/stations/verify`, { method: 'POST' })).status,
      401
    );
    assert.equal(
      (await fetch(`${baseUrl}/api/stations/pull-upstream`, { method: 'POST' })).status,
      401
    );

    // Authenticated without organisationId rejected with 400
    assert.equal(
      (
        await fetch(`${baseUrl}/api/stations/events`, {
          headers: { Authorization: 'Bearer valid-token' },
        })
      ).status,
      400
    );

    // Authenticated cross-org access rejected with 403
    assert.equal(
      (
        await fetch(`${baseUrl}/api/stations/events?organisationId=org-other`, {
          headers: { Authorization: 'Bearer valid-token' },
        })
      ).status,
      403
    );

    // Authenticated active member allowed
    const okRes = await fetch(`${baseUrl}/api/stations/events?organisationId=org-lh`, {
      headers: { Authorization: 'Bearer valid-token' },
    });
    assert.equal(okRes.status, 200);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
