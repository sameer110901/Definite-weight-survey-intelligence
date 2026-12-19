import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractStationToken,
  FixedWindowRateLimiter,
  isConfiguredSecret,
  isPrivateOrReservedIp,
  isSameOriginRequest,
  parseStationRegistryEnv,
  probeUpstreamEndpoint,
  pullUpstreamTelemetry,
  readServerGatewayConfig,
  sanitizeRelativePath,
  StationGatewayStore,
  validateInboundMeasurementPayload,
  validateUpstreamBaseUrl,
  verifyStationAuthToken,
} from './stationGateway';
import { evaluateRealHardwareReadiness } from '../station/syncService';
import { createDemoAppState } from '../data/seedData';

const VALID_SECRET = 'dw_test_station_secret_token_9876543210';

test('Gateway 1: isConfiguredSecret rejects empty and placeholder values, readServerGatewayConfig parses safely', () => {
  assert.equal(isConfiguredSecret(undefined), false);
  assert.equal(isConfiguredSecret(''), false);
  assert.equal(isConfiguredSecret('   '), false);
  assert.equal(isConfiguredSecret('MY_API_KEY'), false);
  assert.equal(isConfiguredSecret('YOUR_SECRET_HERE'), false);
  assert.equal(isConfiguredSecret('<paste-token>'), false);
  assert.equal(isConfiguredSecret('short'), true);
  assert.equal(isConfiguredSecret(VALID_SECRET), true);

  const emptyCfg = readServerGatewayConfig({});
  assert.equal(emptyCfg.inboundConfigured, false);
  assert.equal(emptyCfg.inboundMeetsMinLength, false);
  assert.equal(emptyCfg.outboundBaseUrlValidation.valid, false);
  assert.equal(emptyCfg.outboundApiKeyConfigured, false);
  assert.equal(emptyCfg.healthPath, '/api/v1/health');
  assert.equal(emptyCfg.telemetryPath, '/api/v1/stations/telemetry');

  const shortCfg = readServerGatewayConfig({ SMART_STATION_INGEST_API_KEY: 'too_short' });
  assert.equal(shortCfg.inboundConfigured, true);
  assert.equal(shortCfg.inboundMeetsMinLength, false);

  const goodCfg = readServerGatewayConfig({
    SMART_STATION_INGEST_API_KEY: VALID_SECRET,
    SMART_STATION_API_BASE_URL: 'https://ingest.airline-ops.example/gw/',
    SMART_STATION_API_KEY: VALID_SECRET,
    SMART_STATION_HEALTH_PATH: '/custom/health',
    SMART_STATION_TELEMETRY_PATH: '//evil.example/steal',
    APP_URL: 'https://definite-weight.example.com',
  });
  assert.equal(goodCfg.inboundMeetsMinLength, true);
  assert.equal(goodCfg.outboundBaseUrlValidation.valid, true);
  assert.equal(goodCfg.outboundBaseUrlValidation.normalizedOrigin, 'https://ingest.airline-ops.example');
  assert.equal(goodCfg.outboundBaseUrlValidation.normalizedBase, 'https://ingest.airline-ops.example/gw');
  assert.equal(goodCfg.healthPath, '/custom/health');
  assert.equal(goodCfg.telemetryPath, '/api/v1/stations/telemetry');
  assert.equal(goodCfg.publicOrigin, 'https://definite-weight.example.com');
});

test('Gateway 2: URL validator and IP filter block insecure schemes, credentials, and private/metadata hosts', () => {
  assert.equal(validateUpstreamBaseUrl('https://ingest.airline-ops.example').valid, true);
  assert.equal(validateUpstreamBaseUrl('http://ingest.airline-ops.example').valid, false);
  assert.equal(validateUpstreamBaseUrl('http://ingest.airline-ops.example').blockedReason, 'scheme');
  assert.equal(validateUpstreamBaseUrl('https://user:pass@ingest.airline-ops.example').blockedReason, 'credentials');
  assert.equal(validateUpstreamBaseUrl('https://localhost:8443').blockedReason, 'private_host');
  assert.equal(validateUpstreamBaseUrl('https://127.0.0.1').blockedReason, 'private_host');
  assert.equal(validateUpstreamBaseUrl('https://169.254.169.254').blockedReason, 'private_host');
  assert.equal(validateUpstreamBaseUrl('https://metadata.google.internal').blockedReason, 'private_host');
  assert.equal(validateUpstreamBaseUrl('https://10.0.1.5').blockedReason, 'private_host');
  assert.equal(validateUpstreamBaseUrl('https://172.16.4.2').blockedReason, 'private_host');
  assert.equal(validateUpstreamBaseUrl('https://192.168.1.20').blockedReason, 'private_host');
  assert.equal(validateUpstreamBaseUrl('https://printer.local').blockedReason, 'private_host');
  assert.equal(validateUpstreamBaseUrl('https://[::1]').blockedReason, 'private_host');

  assert.equal(isPrivateOrReservedIp('93.184.216.34'), false);
  assert.equal(isPrivateOrReservedIp('2606:2800:220:1:248:1893:25c8:1946'), false);
  assert.equal(isPrivateOrReservedIp('127.0.0.1'), true);
  assert.equal(isPrivateOrReservedIp('169.254.169.254'), true);
  assert.equal(isPrivateOrReservedIp('100.64.0.1'), true);
  assert.equal(isPrivateOrReservedIp('::ffff:127.0.0.1'), true);
  assert.equal(isPrivateOrReservedIp('fc00::1'), true);
  assert.equal(isPrivateOrReservedIp('fe80::1'), true);

  assert.equal(sanitizeRelativePath('/api/v1/health', '/fallback'), '/api/v1/health');
  assert.equal(sanitizeRelativePath('/api/../admin', '/fallback'), '/fallback');
  assert.equal(sanitizeRelativePath('//evil.com/x', '/fallback'), '/fallback');
  assert.equal(sanitizeRelativePath('https://evil.com/x', '/fallback'), '/fallback');
});

test('Gateway 3: Constant-time token auth, same-origin check, and rate limiter', () => {
  assert.equal(
    extractStationToken({ authorization: `Bearer ${VALID_SECRET}` }),
    VALID_SECRET
  );
  assert.equal(
    extractStationToken({ 'x-station-api-key': VALID_SECRET }),
    VALID_SECRET
  );
  assert.equal(extractStationToken({ authorization: 'Basic abc' }), null);

  assert.equal(verifyStationAuthToken(VALID_SECRET, VALID_SECRET), true);
  assert.equal(verifyStationAuthToken(`${VALID_SECRET}x`, VALID_SECRET), false);
  assert.equal(verifyStationAuthToken('', VALID_SECRET), false);
  assert.equal(verifyStationAuthToken(VALID_SECRET, undefined), false);
  assert.equal(verifyStationAuthToken('short', 'short'), false);

  assert.equal(isSameOriginRequest({ host: 'app.example.com' }), true);
  assert.equal(
    isSameOriginRequest({ origin: 'https://app.example.com', host: 'app.example.com' }),
    true
  );
  assert.equal(
    isSameOriginRequest({
      origin: 'https://proxy.example.com',
      host: 'localhost:3000',
      'x-forwarded-host': 'proxy.example.com',
    }),
    true
  );
  assert.equal(
    isSameOriginRequest({ origin: 'https://evil.example.com', host: 'app.example.com' }),
    false
  );

  const limiter = new FixedWindowRateLimiter(2, 10_000);
  assert.equal(limiter.allow('1.2.3.4', 1000).allowed, true);
  assert.equal(limiter.allow('1.2.3.4', 1500).allowed, true);
  assert.equal(limiter.allow('1.2.3.4', 2000).allowed, false);
  assert.equal(limiter.allow('1.2.3.4', 11_001).allowed, true);
});

test('Gateway 4: StationGatewayStore strips PII, preserves Unknown inclusion, deduplicates, and batches cleanly', () => {
  const store = new StationGatewayStore();
  const received: number[] = [];
  const unsub = store.subscribe((ev) => received.push(ev.seq));

  const parsed = validateInboundMeasurementPayload(
    {
      stationId: 'STN-MUC-H24-01',
      surveyId: 'srv-muc-bkk',
      flightId: 'FLT-BW772',
      combinedMassKg: 176.37,
      unit: 'lb',
      passengerName: 'JANE DOE',
      pnr: 'ABC123',
      rawBarcode: 'M1DOE/JANE EABC123 MUCBKKBW 0772',
    },
    'IDEMP-001',
    '2026-12-17T12:00:00.000Z'
  );
  assert.equal(parsed.ok, true);
  if (parsed.ok) {
    assert.equal(parsed.measurement.unit, 'lb');
    assert.equal(parsed.measurement.originalMass, 176.37);
    assert.equal(parsed.measurement.combinedMassKg, 80);
    // Unknown inclusion is never assumed to be Yes
    assert.equal(parsed.measurement.personalBelongingsIncluded, 'Unknown');
    assert.equal(parsed.measurement.handBaggageIncluded, 'Unknown');
    assert.equal(parsed.measurement.simulated, false);
    assert.equal(parsed.measurement.captureSource, 'smart-station-hardware');
    assert.deepEqual(parsed.measurement.discardedPiiFields.sort(), ['passengerName', 'pnr', 'rawBarcode']);
  }

  const first = store.ingestMeasurement(
    {
      stationId: 'STN-MUC-H24-01',
      combinedMassKg: 82.4,
      personalBelongingsIncluded: 'Yes',
      handBaggageIncluded: 'Yes',
      ticketNumber: '0011234567890',
    },
    'IDEMP-DUP-1',
    'inbound_hardware',
    '2026-12-17T12:01:00.000Z'
  );
  assert.equal(first.httpStatus, 201);
  assert.equal(first.outcome, 'Accepted');
  assert.deepEqual(first.discardedPiiFields, ['ticketNumber']);

  const dup = store.ingestMeasurement(
    { stationId: 'STN-MUC-H24-01', combinedMassKg: 82.4 },
    'IDEMP-DUP-1'
  );
  assert.equal(dup.httpStatus, 409);
  assert.equal(dup.outcome, 'Duplicate');

  const bad = store.ingestMeasurement({ stationId: 'STN-MUC-H24-01', combinedMassKg: -5 }, 'IDEMP-BAD');
  assert.equal(bad.httpStatus, 422);
  assert.equal(bad.outcome, 'Rejected');

  const batch = store.ingestBatch({
    stationId: 'STN-MUC-H24-01',
    records: [
      { idempotencyKey: 'B-1', combinedMassKg: 71.2 },
      { idempotencyKey: 'B-1', combinedMassKg: 71.2 },
      { idempotencyKey: 'B-2', combinedMassKg: 0 },
    ],
  });
  assert.equal(batch.httpStatus, 207);
  assert.equal(batch.body.accepted, 1);
  assert.equal(batch.body.duplicateIgnored, 1);
  assert.equal(batch.body.rejected, 1);

  const hb = store.recordHeartbeat({ stationId: 'STN-MUC-H24-01', zeroOffsetKg: 0.01 });
  assert.equal(hb.httpStatus, 200);
  unsub();
  assert.equal(received.length, 3);
  assert.equal(store.getEventsSince(1).length, 2);
});

test('Gateway 5: evaluateRealHardwareReadiness cannot be bypassed by client checkboxes when server is unconfigured', () => {
  const demo = createDemoAppState();
  const spoofedSettings = {
    ...demo.stationIntegrationSettings,
    backendBaseUrl: 'https://spoofed.example.com',
    apiKeyConfigured: true,
    scannerDriverConfigured: true,
    loadCellDriverConfigured: true,
  };

  const store = new StationGatewayStore();
  const unconfiguredReport = store.buildReadinessReport(readServerGatewayConfig({}));
  assert.equal(unconfiguredReport.readyForHardwareIngestion, false);

  const blockedByServer = evaluateRealHardwareReadiness(spoofedSettings, unconfiguredReport);
  assert.equal(blockedByServer.allowed, false);
  assert.ok(blockedByServer.missingRequirements.some((m) => m.includes('SMART_STATION_INGEST_API_KEY')));

  const blockedWhenNull = evaluateRealHardwareReadiness(spoofedSettings, null);
  assert.equal(blockedWhenNull.allowed, false);

  const armedReport = store.buildReadinessReport(
    readServerGatewayConfig({
      SMART_STATION_INGEST_API_KEY: VALID_SECRET,
      APP_URL: 'https://definite-weight.example.com',
    })
  );
  assert.equal(armedReport.readyForHardwareIngestion, true);
  assert.equal(armedReport.activeTopology, 'inbound');

  const allowedWhenArmed = evaluateRealHardwareReadiness(spoofedSettings, armedReport);
  assert.equal(allowedWhenArmed.allowed, true);
  assert.equal(allowedWhenArmed.missingRequirements.length, 0);

  // Without local bridge confirmation, Mode B remains blocked
  const blockedWithoutBridges = evaluateRealHardwareReadiness(
    { ...spoofedSettings, loadCellDriverConfigured: false },
    armedReport
  );
  assert.equal(blockedWithoutBridges.allowed, false);
});

test('Gateway 6: probeUpstreamEndpoint and pullUpstreamTelemetry enforce DNS public check, handle auth errors, and strip PII', async () => {
  const cfg = readServerGatewayConfig({
    SMART_STATION_API_BASE_URL: 'https://ingest.airline-ops.example',
    SMART_STATION_API_KEY: VALID_SECRET,
  });

  // DNS resolving to private metadata IP is blocked
  const blockedProbe = await probeUpstreamEndpoint(cfg, {
    dnsLookupFn: async () => [{ address: '169.254.169.254', family: 4 }],
  });
  assert.equal(blockedProbe.ok, false);
  assert.equal(blockedProbe.status, 'blocked_host');

  // Public IP + 401 unauthorized
  const publicDns = async () => [{ address: '93.184.216.34', family: 4 }];
  let seenAuthHeader = '';
  const unauthProbe = await probeUpstreamEndpoint(cfg, {
    dnsLookupFn: publicDns,
    fetchFn: async (_url, init) => {
      seenAuthHeader = String((init?.headers as Record<string, string>)?.Authorization || '');
      return new Response('nope', { status: 401 });
    },
  });
  assert.equal(seenAuthHeader, `Bearer ${VALID_SECRET}`);
  assert.equal(unauthProbe.ok, false);
  assert.equal(unauthProbe.status, 'unauthorized');
  assert.equal(unauthProbe.message.includes(VALID_SECRET), false);

  // Redirect is rejected
  const redirProbe = await probeUpstreamEndpoint(cfg, {
    dnsLookupFn: publicDns,
    fetchFn: async () => new Response(null, { status: 302, headers: { location: 'http://127.0.0.1' } }),
  });
  assert.equal(redirProbe.ok, false);
  assert.equal(redirProbe.status, 'error');

  // 200 OK verified
  const okProbe = await probeUpstreamEndpoint(cfg, {
    dnsLookupFn: publicDns,
    fetchFn: async () => new Response(JSON.stringify({ ok: true }), { status: 200 }),
  });
  assert.equal(okProbe.ok, true);
  assert.equal(okProbe.status, 'verified');
  assert.equal(okProbe.httpStatus, 200);

  // pullUpstreamTelemetry ingests, deduplicates, and strips PII
  const store = new StationGatewayStore();
  const pullRes = await pullUpstreamTelemetry(cfg, store, {
    dnsLookupFn: publicDns,
    fetchFn: async () =>
      new Response(
        JSON.stringify({
          records: [
            {
              idempotencyKey: 'UP-1',
              stationId: 'STN-MUC-H24-01',
              combinedMassKg: 78.5,
              personalBelongingsIncluded: 'Yes',
              handBaggageIncluded: 'Yes',
              passengerName: 'SHOULD BE STRIPPED',
            },
            {
              idempotencyKey: 'UP-1',
              stationId: 'STN-MUC-H24-01',
              combinedMassKg: 78.5,
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      ),
  });
  assert.equal(pullRes.ok, true);
  assert.equal(pullRes.fetchedCount, 2);
  assert.equal(pullRes.acceptedCount, 1);
  assert.equal(pullRes.duplicateCount, 1);
  const events = store.getEventsSince(0);
  assert.equal(events.length, 1);
  assert.equal('passengerName' in events[0].payload, false);
  assert.equal(events[0].payload.simulated, false);
});

test('Stage F5: parseStationRegistryEnv hashes keys, rejects invalid entries, and scopes idempotency keys per organisation', () => {
  const parsed = parseStationRegistryEnv(
    JSON.stringify({
      'STN-1': { organisationId: 'org-a', apiKey: 'secret_alpha_key_123456' },
      'STN-2': { organisationId: 'org-b', apiKey: 'secret_beta_key_654321' },
      'STN-BAD': { organisationId: '', apiKey: 'x' },
    })
  );
  assert.equal(parsed.length, 2);
  assert.ok(Buffer.isBuffer(parsed[0].apiKeyHash));

  const store = new StationGatewayStore();
  for (const reg of parsed) store.registerTrustedStation(reg);

  assert.equal(store.verifyTrustedStationCredential('STN-1', 'secret_alpha_key_123456'), 'matched');
  assert.equal(store.verifyTrustedStationCredential('STN-1', 'secret_beta_key_654321'), 'mismatch');
  assert.equal(store.verifyTrustedStationCredential('STN-UNKNOWN', 'anything'), 'unregistered');

  // Unregistered station rejected when trusted registry is active
  const unknownIngest = store.ingestMeasurement(
    {
      stationId: 'STN-UNKNOWN',
      idempotencyKey: 'SHARED-IDEMP-1',
      combinedMassKg: 75,
    },
    undefined
  );
  assert.equal(unknownIngest.httpStatus, 403);

  // Same idempotencyKey accepted independently for org-a and org-b
  const ingestA = store.ingestMeasurement(
    {
      stationId: 'STN-1',
      idempotencyKey: 'SHARED-IDEMP-1',
      combinedMassKg: 76.2,
    },
    undefined
  );
  const ingestB = store.ingestMeasurement(
    {
      stationId: 'STN-2',
      idempotencyKey: 'SHARED-IDEMP-1',
      combinedMassKg: 84.9,
    },
    undefined
  );
  assert.equal(ingestA.httpStatus, 201);
  assert.equal(ingestB.httpStatus, 201);
  assert.equal(store.getEventsSince(0, 'org-a').length, 1);
  assert.equal(store.getEventsSince(0, 'org-b').length, 1);
  assert.equal(store.getEventsSince(0, 'org-c').length, 0);
});

