import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import net from 'node:net';

export const MIN_SECRET_LENGTH = 16;
export const DEFAULT_HEALTH_PATH = '/api/v1/health';
export const DEFAULT_TELEMETRY_PATH = '/api/v1/stations/telemetry';
export const MAX_EVENT_BUFFER = 500;
export const MAX_IDEMPOTENCY_KEYS = 5000;
export const MAX_BATCH_RECORDS = 100;

export type ProbeStatus =
  | 'unconfigured'
  | 'not_tested'
  | 'invalid_config'
  | 'blocked_host'
  | 'verified'
  | 'unauthorized'
  | 'unreachable'
  | 'error';

export interface UpstreamProbeResult {
  ok: boolean;
  status: ProbeStatus;
  httpStatus: number | null;
  latencyMs: number | null;
  endpointOrigin: string | null;
  pathChecked: string | null;
  message: string;
  checkedAt: string;
}

export interface ServerReadinessReport {
  checkedAt: string;
  serverTime: string;
  readyForHardwareIngestion: boolean;
  activeTopology: 'none' | 'inbound' | 'outbound' | 'bidirectional';
  inbound: {
    configured: boolean;
    keyLength: number;
    keyMeetsMinLength: boolean;
    minKeyLength: number;
    envVar: 'SMART_STATION_INGEST_API_KEY';
    endpointPath: '/api/v1/stations/measurements';
    heartbeatPath: '/api/v1/stations/heartbeat';
    authHeader: 'Authorization: Bearer <token> or X-Station-Api-Key';
    publicOrigin: string | null;
    tlsOnPublicOrigin: boolean | null;
    message: string;
  };
  outbound: {
    configured: boolean;
    baseUrlConfigured: boolean;
    baseUrlValid: boolean;
    baseUrlOrigin: string | null;
    baseUrlTls: boolean;
    baseUrlError: string | null;
    apiKeyConfigured: boolean;
    apiKeyMeetsMinLength: boolean;
    healthPath: string;
    telemetryPath: string;
    envVars: {
      baseUrl: 'SMART_STATION_API_BASE_URL';
      apiKey: 'SMART_STATION_API_KEY';
      healthPath: 'SMART_STATION_HEALTH_PATH';
      telemetryPath: 'SMART_STATION_TELEMETRY_PATH';
    };
    probe: UpstreamProbeResult;
  };
  missingRequirements: string[];
  bufferedEventsCount: number;
  latestEventSeq: number;
  registeredStationsCount: number;
  sseSubscribersCount: number;
}

export interface StationGatewayConfig {
  inboundApiKey: string;
  inboundConfigured: boolean;
  inboundMeetsMinLength: boolean;
  outboundBaseUrlRaw: string;
  outboundBaseUrlValidation: UrlValidationResult;
  outboundApiKey: string;
  outboundApiKeyConfigured: boolean;
  outboundApiKeyMeetsMinLength: boolean;
  healthPath: string;
  telemetryPath: string;
  allowInsecureHttp: boolean;
  publicOrigin: string | null;
}

export interface UrlValidationResult {
  valid: boolean;
  normalizedOrigin: string | null;
  normalizedBase: string | null;
  hostname: string | null;
  usesTls: boolean;
  error: string | null;
  blockedReason: 'none' | 'scheme' | 'credentials' | 'syntax' | 'private_host';
}

export type GatewayEventKind =
  | 'register'
  | 'heartbeat'
  | 'measurement'
  | 'diagnostics'
  | 'upstream_pull';

export interface SanitisedInboundMeasurement {
  measurementId: string;
  sessionId: string;
  idempotencyKey: string;
  stationId: string;
  surveyId: string;
  flightId?: string;
  flightNumber: string;
  deviceId?: string;
  combinedMassKg: number;
  originalMass: number;
  unit: 'kg' | 'lb';
  passengerCategory: 'Male' | 'Female' | 'Adult (All)' | 'Child' | 'Infant';
  personalBelongingsIncluded: 'Yes' | 'No' | 'Unknown';
  handBaggageIncluded: 'Yes' | 'No' | 'Unknown';
  capturedAt: string;
  notes?: string;
  hardwareVersion?: string;
  firmwareVersion?: string;
  simulated: false;
  captureSource: 'smart-station-hardware';
  discardedPiiFields: string[];
}

export interface GatewayTelemetryEvent {
  seq: number;
  kind: GatewayEventKind;
  receivedAt: string;
  stationId: string;
  source: 'inbound_hardware' | 'upstream_api';
  payload: Record<string, unknown>;
}

export interface InboundIngestResult {
  httpStatus: number;
  outcome: 'Accepted' | 'Duplicate' | 'Rejected';
  duplicate: boolean;
  message: string;
  idempotencyKey?: string;
  measurementId?: string;
  eventSeq?: number;
  organisationId?: string;
  persistenceStatus?: 'persisted' | 'queued' | 'duplicate' | 'unscoped_rejected' | 'disabled';
  errors?: string[];
  discardedPiiFields?: string[];
}

export interface TrustedStationRegistration {
  stationId: string;
  organisationId: string;
  apiKeyHash?: Buffer;
}

/**
 * Parses optional server-side SMART_STATION_REGISTRY_JSON env mapping:
 * { "STATION-01": { "organisationId": "org-a", "apiKey": "min-16-char-secret" } }
 * Uses SHA-256 hashes in memory so raw secrets are not retained on station entries.
 */
export function parseStationRegistryEnv(
  rawJson: string | undefined
): TrustedStationRegistration[] {
  if (!rawJson || !rawJson.trim()) return [];
  try {
    const parsed = JSON.parse(rawJson) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return [];
    const results: TrustedStationRegistration[] = [];
    for (const [stationId, entry] of Object.entries(parsed as Record<string, unknown>)) {
      const safeId = stationId.trim();
      if (!safeId || !/^[A-Za-z0-9._:-]+$/.test(safeId)) continue;
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
      const obj = entry as Record<string, unknown>;
      const orgId = typeof obj.organisationId === 'string' ? obj.organisationId.trim() : '';
      if (!orgId) continue;
      const rawKey = typeof obj.apiKey === 'string' ? obj.apiKey.trim() : '';
      const validKey = isConfiguredSecret(rawKey) && rawKey.length >= MIN_SECRET_LENGTH;
      results.push({
        stationId: safeId,
        organisationId: orgId,
        apiKeyHash: validKey ? sha256Buffer(rawKey) : undefined,
      });
    }
    return results;
  } catch {
    return [];
  }
}

export interface UpstreamPullResult {
  ok: boolean;
  httpStatus: number;
  fetchedCount: number;
  acceptedCount: number;
  duplicateCount: number;
  rejectedCount: number;
  latencyMs: number | null;
  message: string;
  checkedAt: string;
}

const PII_FIELD_NAMES = new Set([
  'passengername',
  'passenger_name',
  'name',
  'fullname',
  'full_name',
  'firstname',
  'lastname',
  'pnr',
  'bookingreference',
  'booking_reference',
  'recordlocator',
  'record_locator',
  'ticketnumber',
  'ticket_number',
  'eticket',
  'rawbarcode',
  'raw_barcode',
  'bcbp',
  'rawbcbp',
  'passportnumber',
  'passport_number',
  'frequentflyernumber',
  'frequent_flyer_number',
  'email',
  'phone',
  'dateofbirth',
  'dob',
]);

const VALID_CATEGORIES = new Set(['Male', 'Female', 'Adult (All)', 'Child', 'Infant']);
const VALID_INCLUSIONS = new Set(['Yes', 'No', 'Unknown']);
const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'ip6-localhost',
  'ip6-loopback',
  'metadata.google.internal',
  'metadata',
  'metadata.goog',
  'instance-data',
]);

const PLACEHOLDER_PATTERNS = [
  /^MY_/i,
  /^YOUR_/i,
  /^REPLACE_/i,
  /^CHANGEME/i,
  /^CHANGE_ME/i,
  /^EXAMPLE/i,
  /^PLACEHOLDER/i,
  /^TODO/i,
  /^<.*>$/,
  /^\[.*\]$/,
];

export function isConfiguredSecret(value: string | undefined): boolean {
  if (!value) return false;
  const trimmed = value.trim();
  if (!trimmed) return false;
  return !PLACEHOLDER_PATTERNS.some((re) => re.test(trimmed));
}

export function sanitizeRelativePath(raw: string | undefined, fallback: string): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return fallback;
  if (!trimmed.startsWith('/')) return fallback;
  if (trimmed.startsWith('//') || trimmed.includes('\\')) return fallback;
  if (/[\s\u0000-\u001f\u007f]/.test(trimmed)) return fallback;
  if (trimmed.split('/').some((seg) => seg === '..')) return fallback;
  if (trimmed.length > 200) return fallback;
  return trimmed;
}

function parseIpv4ToInt(ip: string): number | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  let num = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const octet = Number(part);
    if (octet < 0 || octet > 255) return null;
    num = (num * 256) + octet;
  }
  return num >>> 0;
}

export function isPrivateOrReservedIp(rawIp: string): boolean {
  const ip = rawIp.trim().replace(/^\[|\]$/g, '').split('%')[0].toLowerCase();
  const version = net.isIP(ip);
  if (version === 4) {
    const n = parseIpv4ToInt(ip);
    if (n === null) return true;
    const inRange = (start: string, maskBits: number): boolean => {
      const s = parseIpv4ToInt(start)!;
      const mask = maskBits === 0 ? 0 : (~0 << (32 - maskBits)) >>> 0;
      return (n & mask) === (s & mask);
    };
    return (
      inRange('0.0.0.0', 8) || // "this" network
      inRange('10.0.0.0', 8) || // RFC 1918
      inRange('100.64.0.0', 10) || // CGNAT / shared space
      inRange('127.0.0.0', 8) || // loopback
      inRange('169.254.0.0', 16) || // link-local / cloud metadata
      inRange('172.16.0.0', 12) || // RFC 1918
      inRange('192.0.0.0', 24) || // IETF protocol assignments
      inRange('192.0.2.0', 24) || // TEST-NET-1
      inRange('192.168.0.0', 16) || // RFC 1918
      inRange('198.18.0.0', 15) || // benchmarking
      inRange('198.51.100.0', 24) || // TEST-NET-2
      inRange('203.0.113.0', 24) || // TEST-NET-3
      inRange('224.0.0.0', 4) || // multicast
      inRange('240.0.0.0', 4) // reserved / broadcast
    );
  }
  if (version === 6) {
    // Handle IPv4-mapped IPv6 addresses like ::ffff:127.0.0.1 or ::ffff:7f00:1
    if (ip.startsWith('::ffff:')) {
      const tail = ip.slice('::ffff:'.length);
      if (net.isIP(tail) === 4) {
        return isPrivateOrReservedIp(tail);
      }
      const hexMatch = /^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(tail);
      if (hexMatch) {
        const hi = parseInt(hexMatch[1], 16);
        const lo = parseInt(hexMatch[2], 16);
        const v4 = `${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`;
        return isPrivateOrReservedIp(v4);
      }
    }
    if (ip === '::' || ip === '::1') return true;
    // Expand first hextet
    const first = ip.split(':')[0] || '0';
    const firstVal = parseInt(first, 16);
    if (Number.isNaN(firstVal)) return true;
    if ((firstVal & 0xfe00) === 0xfc00) return true; // fc00::/7 unique local
    if ((firstVal & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
    if ((firstVal & 0xff00) === 0xff00) return true; // ff00::/8 multicast
    if (firstVal === 0x2001 && ip.startsWith('2001:db8:')) return true; // documentation
    return false;
  }
  return true;
}

export function validateUpstreamBaseUrl(
  rawUrl: string | undefined,
  allowInsecureHttp = false
): UrlValidationResult {
  const empty = (
    error: string | null,
    blockedReason: UrlValidationResult['blockedReason'] = 'none'
  ): UrlValidationResult => ({
    valid: false,
    normalizedOrigin: null,
    normalizedBase: null,
    hostname: null,
    usesTls: false,
    error,
    blockedReason,
  });

  if (!rawUrl || !rawUrl.trim()) {
    return empty('SMART_STATION_API_BASE_URL is not set.');
  }
  const trimmed = rawUrl.trim();
  if (!isConfiguredSecret(trimmed)) {
    return empty('SMART_STATION_API_BASE_URL still contains a placeholder value.', 'syntax');
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return empty('SMART_STATION_API_BASE_URL is not a valid URL.', 'syntax');
  }

  if (parsed.protocol !== 'https:' && !(allowInsecureHttp && parsed.protocol === 'http:')) {
    return empty('SMART_STATION_API_BASE_URL must use https:// (TLS required).', 'scheme');
  }

  if (parsed.username || parsed.password) {
    return empty(
      'Embedded credentials are not allowed in SMART_STATION_API_BASE_URL; use SMART_STATION_API_KEY instead.',
      'credentials'
    );
  }

  const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!hostname) {
    return empty('SMART_STATION_API_BASE_URL is missing a hostname.', 'syntax');
  }

  if (
    BLOCKED_HOSTNAMES.has(hostname) ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.internal') ||
    hostname.endsWith('.home.arpa')
  ) {
    return empty(
      `Host "${hostname}" is a loopback or internal hostname and cannot be probed from the server.`,
      'private_host'
    );
  }

  if (net.isIP(hostname) !== 0 && isPrivateOrReservedIp(hostname)) {
    return empty(
      `IP address "${hostname}" is in a private, loopback, or link-local range and is blocked.`,
      'private_host'
    );
  }

  // Strip trailing slashes from pathname while preserving optional base prefix (e.g. /gateway)
  const cleanPath = parsed.pathname.replace(/\/+$/, '');
  const normalizedBase = `${parsed.origin}${cleanPath}`;

  return {
    valid: true,
    normalizedOrigin: parsed.origin,
    normalizedBase,
    hostname,
    usesTls: parsed.protocol === 'https:',
    error: null,
    blockedReason: 'none',
  };
}

export function readServerGatewayConfig(
  env: Record<string, string | undefined> = process.env
): StationGatewayConfig {
  const allowInsecureHttp = env.SMART_STATION_ALLOW_INSECURE_HTTP === 'true';
  const inboundApiKey = (env.SMART_STATION_INGEST_API_KEY || '').trim();
  const inboundConfigured = isConfiguredSecret(inboundApiKey);
  const inboundMeetsMinLength = inboundConfigured && inboundApiKey.length >= MIN_SECRET_LENGTH;

  const outboundBaseUrlRaw = (env.SMART_STATION_API_BASE_URL || '').trim();
  const outboundBaseUrlValidation = validateUpstreamBaseUrl(outboundBaseUrlRaw, allowInsecureHttp);

  const outboundApiKey = (env.SMART_STATION_API_KEY || '').trim();
  const outboundApiKeyConfigured = isConfiguredSecret(outboundApiKey);
  const outboundApiKeyMeetsMinLength =
    outboundApiKeyConfigured && outboundApiKey.length >= MIN_SECRET_LENGTH;

  const healthPath = sanitizeRelativePath(env.SMART_STATION_HEALTH_PATH, DEFAULT_HEALTH_PATH);
  const telemetryPath = sanitizeRelativePath(
    env.SMART_STATION_TELEMETRY_PATH,
    DEFAULT_TELEMETRY_PATH
  );

  let publicOrigin: string | null = null;
  const appUrlRaw = (env.APP_URL || '').trim();
  if (appUrlRaw && isConfiguredSecret(appUrlRaw)) {
    try {
      const u = new URL(appUrlRaw);
      if (u.protocol === 'https:' || u.protocol === 'http:') {
        publicOrigin = u.origin;
      }
    } catch {
      publicOrigin = null;
    }
  }

  return {
    inboundApiKey,
    inboundConfigured,
    inboundMeetsMinLength,
    outboundBaseUrlRaw,
    outboundBaseUrlValidation,
    outboundApiKey,
    outboundApiKeyConfigured,
    outboundApiKeyMeetsMinLength,
    healthPath,
    telemetryPath,
    allowInsecureHttp,
    publicOrigin,
  };
}

function sha256Buffer(value: string): Buffer {
  return crypto.createHash('sha256').update(value, 'utf8').digest();
}

export function extractStationToken(headers: {
  authorization?: string;
  'x-station-api-key'?: string;
}): string | null {
  const auth = headers.authorization;
  if (typeof auth === 'string') {
    const match = /^Bearer\s+(\S+)$/i.exec(auth.trim());
    if (match && match[1]) return match[1].trim();
  }
  const alt = headers['x-station-api-key'];
  if (typeof alt === 'string' && alt.trim()) {
    return alt.trim();
  }
  return null;
}

export function verifyStationAuthToken(
  providedToken: string | null | undefined,
  expectedSecret: string | undefined
): boolean {
  if (!expectedSecret || !isConfiguredSecret(expectedSecret)) return false;
  if (expectedSecret.trim().length < MIN_SECRET_LENGTH) return false;
  if (!providedToken || !providedToken.trim()) return false;
  const a = sha256Buffer(providedToken.trim());
  const b = sha256Buffer(expectedSecret.trim());
  return crypto.timingSafeEqual(a, b);
}

export function isSameOriginRequest(headers: {
  origin?: string;
  host?: string;
  'x-forwarded-host'?: string;
}): boolean {
  const origin = headers.origin?.trim();
  if (!origin) return true; // Non-CORS / same-origin CLI or navigation requests without Origin
  const forwardedHost = headers['x-forwarded-host']?.split(',')[0]?.trim().toLowerCase();
  const host = headers.host?.trim().toLowerCase();
  if (!forwardedHost && !host) return false;
  try {
    const parsed = new URL(origin);
    const originHost = parsed.host.toLowerCase();
    return originHost === forwardedHost || originHost === host;
  } catch {
    return false;
  }
}

export class FixedWindowRateLimiter {
  private readonly maxRequests: number;
  private readonly windowMs: number;
  private readonly buckets: Map<string, { count: number; resetAt: number }>;

  constructor(maxRequests = 20, windowMs = 60_000) {
    this.maxRequests = maxRequests;
    this.windowMs = windowMs;
    this.buckets = new Map();
  }

  allow(key: string, now = Date.now()): { allowed: boolean; retryAfterSec: number } {
    const existing = this.buckets.get(key);
    if (!existing || now >= existing.resetAt) {
      this.buckets.set(key, { count: 1, resetAt: now + this.windowMs });
      if (this.buckets.size > 1000) {
        for (const [k, v] of this.buckets.entries()) {
          if (now >= v.resetAt) this.buckets.delete(k);
        }
      }
      return { allowed: true, retryAfterSec: 0 };
    }
    if (existing.count >= this.maxRequests) {
      return {
        allowed: false,
        retryAfterSec: Math.max(1, Math.ceil((existing.resetAt - now) / 1000)),
      };
    }
    existing.count += 1;
    return { allowed: true, retryAfterSec: 0 };
  }
}

function clampString(val: unknown, maxLen: number): string {
  if (typeof val !== 'string') return '';
  return val.trim().slice(0, maxLen);
}

function stripPiiFromObject(raw: Record<string, unknown>): {
  clean: Record<string, unknown>;
  discarded: string[];
} {
  const clean: Record<string, unknown> = {};
  const discarded: string[] = [];
  for (const [k, v] of Object.entries(raw)) {
    const norm = k.toLowerCase().replace(/[^a-z0-9_]/g, '');
    if (PII_FIELD_NAMES.has(norm)) {
      discarded.push(k);
      continue;
    }
    clean[k] = v;
  }
  return { clean, discarded };
}

function isPlainObject(val: unknown): val is Record<string, unknown> {
  return typeof val === 'object' && val !== null && !Array.isArray(val);
}

function safeIso(raw: unknown, fallback: string): string {
  if (typeof raw !== 'string' || !raw.trim()) return fallback;
  const parsed = Date.parse(raw);
  return Number.isNaN(parsed) ? fallback : new Date(parsed).toISOString();
}

export function validateInboundMeasurementPayload(
  rawBody: unknown,
  headerIdempotencyKey: string | undefined,
  nowIso: string
):
  | { ok: true; measurement: SanitisedInboundMeasurement }
  | { ok: false; errors: string[]; discardedPiiFields: string[] } {
  if (!isPlainObject(rawBody)) {
    return { ok: false, errors: ['Payload must be a JSON object.'], discardedPiiFields: [] };
  }

  const { clean, discarded } = stripPiiFromObject(rawBody);
  const errors: string[] = [];

  const stationId = clampString(clean.stationId, 80);
  if (!stationId || !/^[A-Za-z0-9._:-]+$/.test(stationId)) {
    errors.push('stationId is required and may only contain alphanumeric, ., _, :, - characters.');
  }

  const idempotencyKey = clampString(headerIdempotencyKey || clean.idempotencyKey, 128);
  if (!idempotencyKey) {
    errors.push('X-Idempotency-Key header (or idempotencyKey field) is required.');
  }

  const surveyId = clampString(clean.surveyId, 80);
  const flightId = clampString(clean.flightId, 80) || undefined;
  const flightNumber = clampString(clean.flightNumber || clean.flightId || 'UNASSIGNED', 24);
  const deviceId = clampString(clean.deviceId, 80) || undefined;

  const rawUnit = clampString(clean.unit || 'kg', 8).toLowerCase();
  let unit: 'kg' | 'lb' = 'kg';
  if (rawUnit === 'kg' || rawUnit === 'lb') {
    unit = rawUnit;
  } else {
    errors.push('unit must be "kg" or "lb".');
  }

  const rawMass = Number(clean.combinedMassKg ?? clean.measuredMassKg);
  if (!Number.isFinite(rawMass) || rawMass <= 0 || rawMass > 1000) {
    errors.push('combinedMassKg must be a finite positive number (<= 1000).');
  }
  const combinedMassKg =
    unit === 'lb' ? Math.round(rawMass * 0.45359237 * 100) / 100 : Math.round(rawMass * 100) / 100;

  let passengerCategory: SanitisedInboundMeasurement['passengerCategory'] = 'Adult (All)';
  if (clean.passengerCategory !== undefined && clean.passengerCategory !== '') {
    const cat = clampString(clean.passengerCategory, 32);
    if (VALID_CATEGORIES.has(cat)) {
      passengerCategory = cat as SanitisedInboundMeasurement['passengerCategory'];
    } else {
      errors.push('passengerCategory must be one of Male, Female, Adult (All), Child, or Infant.');
    }
  }

  // Never assume unknown inclusion is Yes
  const rawPersonal = clampString(clean.personalBelongingsIncluded, 16);
  const personalBelongingsIncluded: 'Yes' | 'No' | 'Unknown' = VALID_INCLUSIONS.has(rawPersonal)
    ? (rawPersonal as 'Yes' | 'No' | 'Unknown')
    : 'Unknown';

  const rawHandBag = clampString(clean.handBaggageIncluded, 16);
  const handBaggageIncluded: 'Yes' | 'No' | 'Unknown' = VALID_INCLUSIONS.has(rawHandBag)
    ? (rawHandBag as 'Yes' | 'No' | 'Unknown')
    : 'Unknown';

  if (errors.length > 0) {
    return { ok: false, errors, discardedPiiFields: discarded };
  }

  const measurementId =
    clampString(clean.measurementId, 80) ||
    `SM-HW-${crypto.randomBytes(6).toString('hex').toUpperCase()}`;
  const sessionId =
    clampString(clean.sessionId, 80) ||
    `SES-HW-${crypto.randomBytes(6).toString('hex').toUpperCase()}`;

  return {
    ok: true,
    measurement: {
      measurementId,
      sessionId,
      idempotencyKey,
      stationId,
      surveyId,
      flightId,
      flightNumber,
      deviceId,
      combinedMassKg,
      originalMass: Math.round(rawMass * 100) / 100,
      unit,
      passengerCategory,
      personalBelongingsIncluded,
      handBaggageIncluded,
      capturedAt: safeIso(clean.capturedAt ?? clean.measurementTimestamp ?? clean.timestamp, nowIso),
      notes: clampString(clean.notes, 400) || undefined,
      hardwareVersion: clampString(clean.hardwareVersion, 60) || undefined,
      firmwareVersion: clampString(clean.firmwareVersion, 60) || undefined,
      simulated: false,
      captureSource: 'smart-station-hardware',
      discardedPiiFields: discarded,
    },
  };
}

export class StationGatewayStore {
  private seq = 0;
  private readonly events: GatewayTelemetryEvent[] = [];
  private readonly idempotencyKeys = new Set<string>();
  private readonly registeredStations = new Map<string, Record<string, unknown>>();
  private readonly trustedStations = new Map<string, TrustedStationRegistration>();
  private readonly subscribers = new Set<(event: GatewayTelemetryEvent) => void>();
  private lastProbe: UpstreamProbeResult | null = null;

  private pushEvent(
    kind: GatewayEventKind,
    stationId: string,
    source: 'inbound_hardware' | 'upstream_api',
    payload: Record<string, unknown>,
    nowIso: string
  ): GatewayTelemetryEvent {
    this.seq += 1;
    const event: GatewayTelemetryEvent = {
      seq: this.seq,
      kind,
      receivedAt: nowIso,
      stationId,
      source,
      payload,
    };
    this.events.push(event);
    if (this.events.length > MAX_EVENT_BUFFER) {
      this.events.splice(0, this.events.length - MAX_EVENT_BUFFER);
    }
    for (const cb of this.subscribers) {
      try {
        cb(event);
      } catch {
        // Isolate individual subscriber failures
      }
    }
    return event;
  }

  private rememberIdempotencyKey(key: string): void {
    this.idempotencyKeys.add(key);
    if (this.idempotencyKeys.size > MAX_IDEMPOTENCY_KEYS) {
      const oldest = this.idempotencyKeys.values().next().value;
      if (oldest !== undefined) this.idempotencyKeys.delete(oldest);
    }
  }

  subscribe(cb: (event: GatewayTelemetryEvent) => void): () => void {
    this.subscribers.add(cb);
    return () => {
      this.subscribers.delete(cb);
    };
  }

  registerTrustedStation(reg: TrustedStationRegistration): void {
    const safeId = reg.stationId.trim();
    const safeOrg = reg.organisationId.trim();
    if (!safeId || !safeOrg) return;
    this.trustedStations.set(safeId, {
      stationId: safeId,
      organisationId: safeOrg,
      apiKeyHash: reg.apiKeyHash,
    });
  }

  hasTrustedRegistry(): boolean {
    return this.trustedStations.size > 0;
  }

  getTrustedStation(stationId: string): TrustedStationRegistration | null {
    return this.trustedStations.get(stationId.trim()) || null;
  }

  listTrustedOrganisationIds(): string[] {
    const orgs = new Set<string>();
    for (const reg of this.trustedStations.values()) {
      orgs.add(reg.organisationId);
    }
    return Array.from(orgs);
  }

  /**
   * Verifies a per-station credential when registered in the trusted station registry.
   * Returns: 'matched' | 'mismatch' | 'unregistered'
   */
  verifyTrustedStationCredential(
    stationId: string,
    providedToken: string | null | undefined
  ): 'matched' | 'mismatch' | 'unregistered' {
    const trusted = this.trustedStations.get(stationId.trim());
    if (!trusted || !trusted.apiKeyHash) return 'unregistered';
    if (!providedToken || !providedToken.trim()) return 'mismatch';
    const providedHash = sha256Buffer(providedToken.trim());
    return crypto.timingSafeEqual(providedHash, trusted.apiKeyHash) ? 'matched' : 'mismatch';
  }

  /**
   * Resolves the authoritative organisation ID strictly from trusted server-side station registration.
   * Rejects any client-supplied organisationId that conflicts with the authoritative registration.
   */
  resolveAuthoritativeOrganisationId(
    stationId: string,
    claimedOrganisationId?: string | null
  ): { ok: true; organisationId: string | null; source: 'trusted_registry' | 'station_registration' | 'none' } | { ok: false; error: string } {
    const claimed = (claimedOrganisationId || '').trim();
    const trusted = this.trustedStations.get(stationId.trim());
    if (trusted) {
      if (claimed && claimed !== trusted.organisationId) {
        return {
          ok: false,
          error: `Station organisation mismatch: station '${stationId}' is registered to a different organisation.`,
        };
      }
      return { ok: true, organisationId: trusted.organisationId, source: 'trusted_registry' };
    }
    const regOrg = this.getStationOrganisationId(stationId);
    if (regOrg) {
      if (claimed && claimed !== regOrg) {
        return {
          ok: false,
          error: `Station organisation mismatch: station '${stationId}' is bound to a different organisation.`,
        };
      }
      return { ok: true, organisationId: regOrg, source: 'station_registration' };
    }
    // Never trust an unverified client-supplied orgId when trusted registry is active
    if (this.trustedStations.size > 0) {
      return {
        ok: false,
        error: `Station '${stationId}' is not registered in the server-side station registry.`,
      };
    }
    return { ok: true, organisationId: claimed || null, source: 'none' };
  }

  getEventsSince(sinceSeq: number, organisationId?: string): GatewayTelemetryEvent[] {
    const safeSince = Number.isFinite(sinceSeq) && sinceSeq > 0 ? Math.floor(sinceSeq) : 0;
    const filterOrg = (organisationId || '').trim();
    return this.events.filter((e) => {
      if (e.seq <= safeSince) return false;
      if (!filterOrg) return true;
      const evtOrg =
        (typeof e.payload.organisationId === 'string' && e.payload.organisationId.trim()) ||
        this.getTrustedStation(e.stationId)?.organisationId ||
        this.getStationOrganisationId(e.stationId) ||
        '';
      return evtOrg === filterOrg;
    });
  }

  getStationOrganisationId(stationId: string): string | null {
    const trusted = this.trustedStations.get(stationId.trim());
    if (trusted) return trusted.organisationId;
    const reg = this.registeredStations.get(stationId);
    const orgId = reg && typeof reg.organisationId === 'string' ? reg.organisationId.trim() : '';
    return orgId || null;
  }

  /**
   * Restores a previously persisted telemetry event after server restart without
   * re-emitting subscriber callbacks (prevents duplicate write amplification).
   */
  restorePersistedEvent(record: {
    seq: number;
    kind: GatewayEventKind;
    stationId: string;
    organisationId?: string | null;
    idempotencyKey?: string | null;
    payload: Record<string, unknown>;
    receivedAt: string;
  }): boolean {
    if (record.idempotencyKey && this.idempotencyKeys.has(record.idempotencyKey)) {
      return false;
    }
    const alreadyExists = this.events.some(
      (e) =>
        e.seq === record.seq &&
        e.stationId === record.stationId &&
        e.kind === record.kind
    );
    if (alreadyExists) {
      return false;
    }

    if (record.idempotencyKey) {
      this.rememberIdempotencyKey(record.idempotencyKey);
    }
    if (record.kind === 'register') {
      this.registeredStations.set(record.stationId, {
        ...record.payload,
        stationId: record.stationId,
        ...(record.organisationId ? { organisationId: record.organisationId } : {}),
      });
    }
    if (record.seq > this.seq) {
      this.seq = record.seq;
    }
    this.events.push({
      seq: record.seq,
      kind: record.kind,
      receivedAt: record.receivedAt,
      stationId: record.stationId,
      source: 'inbound_hardware',
      payload: {
        ...record.payload,
        ...(record.organisationId ? { organisationId: record.organisationId } : {}),
      },
    });
    if (this.events.length > MAX_EVENT_BUFFER) {
      this.events.splice(0, this.events.length - MAX_EVENT_BUFFER);
    }
    return true;
  }

  setLastProbe(probe: UpstreamProbeResult): void {
    this.lastProbe = probe;
  }

  getLastProbe(): UpstreamProbeResult | null {
    return this.lastProbe;
  }

  getStationConfiguration(stationId: string): Record<string, unknown> {
    const safeId = clampString(stationId, 80);
    const reg = this.registeredStations.get(safeId);
    return {
      stationId: safeId,
      registered: Boolean(reg),
      samplingRule: {
        method: 'interval',
        mode: 'SAMPLE_ONLY',
        intervalN: 3,
        randomStartOffset: 1,
      },
      stabilityConfig: {
        windowMs: 2200,
        maxSpreadKg: 0.3,
        overloadKg: 250,
        zeroToleranceKg: 0.15,
        samplingRateHz: 10,
      },
      serverTime: new Date().toISOString(),
    };
  }

  registerStation(rawBody: unknown, nowIso = new Date().toISOString()): {
    httpStatus: number;
    body: Record<string, unknown>;
  } {
    if (!isPlainObject(rawBody)) {
      return { httpStatus: 400, body: { error: 'Payload must be a JSON object.' } };
    }
    const { clean } = stripPiiFromObject(rawBody);
    const stationId = clampString(clean.stationId, 80);
    if (!stationId || !/^[A-Za-z0-9._:-]+$/.test(stationId)) {
      return { httpStatus: 422, body: { error: 'Valid stationId is required.' } };
    }
    const claimedOrg = clampString(clean.organisationId, 120);
    const orgCheck = this.resolveAuthoritativeOrganisationId(stationId, claimedOrg);
    if (!orgCheck.ok) {
      return { httpStatus: 403, body: { error: orgCheck.error } };
    }
    const orgId = orgCheck.organisationId || '';
    const record: Record<string, unknown> = {
      stationId,
      ...(orgId ? { organisationId: orgId } : {}),
      airport: clampString(clean.airport, 8).toUpperCase() || undefined,
      boardingGate: clampString(clean.boardingGate, 16) || undefined,
      deviceId: clampString(clean.deviceId, 80) || undefined,
      hardwareVersion: clampString(clean.hardwareVersion, 60) || undefined,
      firmwareVersion: clampString(clean.firmwareVersion, 60) || undefined,
      registeredAt: nowIso,
      simulated: false,
    };
    this.registeredStations.set(stationId, record);
    const evt = this.pushEvent('register', stationId, 'inbound_hardware', record, nowIso);
    return {
      httpStatus: 201,
      body: {
        status: 'registered',
        stationId,
        ...(orgId ? { organisationId: orgId } : {}),
        httpStatus: 201,
        eventSeq: evt.seq,
      },
    };
  }

  recordHeartbeat(rawBody: unknown, nowIso = new Date().toISOString()): {
    httpStatus: number;
    body: Record<string, unknown>;
  } {
    if (!isPlainObject(rawBody)) {
      return { httpStatus: 400, body: { error: 'Payload must be a JSON object.' } };
    }
    const { clean } = stripPiiFromObject(rawBody);
    const stationId = clampString(clean.stationId, 80);
    if (!stationId || !/^[A-Za-z0-9._:-]+$/.test(stationId)) {
      return { httpStatus: 422, body: { error: 'Valid stationId is required.' } };
    }
    const zeroOffset = Number(clean.zeroOffsetKg);
    const orgCheck = this.resolveAuthoritativeOrganisationId(
      stationId,
      clampString(clean.organisationId, 120)
    );
    if (!orgCheck.ok) {
      return { httpStatus: 403, body: { error: orgCheck.error } };
    }
    const orgId = orgCheck.organisationId || undefined;
    const payload: Record<string, unknown> = {
      stationId,
      ...(orgId ? { organisationId: orgId } : {}),
      operationalStatus: clampString(clean.operationalStatus, 40) || 'WAITING FOR PASSENGER',
      sensorConnected: clean.sensorConnected !== false,
      scannerConnected: clean.scannerConnected !== false,
      cpuHealthy: clean.cpuHealthy !== false,
      zeroOffsetKg: Number.isFinite(zeroOffset) ? Math.round(zeroOffset * 1000) / 1000 : undefined,
      simulated: false,
      serverTime: nowIso,
    };
    const evt = this.pushEvent('heartbeat', stationId, 'inbound_hardware', payload, nowIso);
    return {
      httpStatus: 200,
      body: { acknowledged: true, serverTime: nowIso, eventSeq: evt.seq },
    };
  }

  recordDiagnostics(rawBody: unknown, nowIso = new Date().toISOString()): {
    httpStatus: number;
    body: Record<string, unknown>;
  } {
    if (!isPlainObject(rawBody)) {
      return { httpStatus: 400, body: { error: 'Payload must be a JSON object.' } };
    }
    const { clean } = stripPiiFromObject(rawBody);
    const stationId = clampString(clean.stationId, 80);
    if (!stationId || !/^[A-Za-z0-9._:-]+$/.test(stationId)) {
      return { httpStatus: 422, body: { error: 'Valid stationId is required.' } };
    }
    const zeroOffset = Number(clean.zeroOffsetKg);
    const pendingQueueCount = Number(clean.pendingQueueCount);
    const orgCheck = this.resolveAuthoritativeOrganisationId(
      stationId,
      clampString(clean.organisationId, 120)
    );
    if (!orgCheck.ok) {
      return { httpStatus: 403, body: { error: orgCheck.error } };
    }
    const orgId = orgCheck.organisationId || undefined;
    const payload: Record<string, unknown> = {
      stationId,
      ...(orgId ? { organisationId: orgId } : {}),
      loadCellOk: clean.loadCellOk !== false,
      scannerOk: clean.scannerOk !== false,
      zeroOffsetKg: Number.isFinite(zeroOffset) ? zeroOffset : undefined,
      pendingQueueCount: Number.isFinite(pendingQueueCount) ? Math.max(0, pendingQueueCount) : 0,
      summary: clampString(clean.summary, 300) || undefined,
      simulated: false,
      loggedAt: nowIso,
    };
    const evt = this.pushEvent('diagnostics', stationId, 'inbound_hardware', payload, nowIso);
    return {
      httpStatus: 201,
      body: { logged: true, httpStatus: 201, eventSeq: evt.seq },
    };
  }

  ingestMeasurement(
    rawBody: unknown,
    headerIdempotencyKey: string | undefined,
    source: 'inbound_hardware' | 'upstream_api' = 'inbound_hardware',
    nowIso = new Date().toISOString()
  ): InboundIngestResult {
    const validated = validateInboundMeasurementPayload(rawBody, headerIdempotencyKey, nowIso);
    if (!validated.ok) {
      return {
        httpStatus: 422,
        outcome: 'Rejected',
        duplicate: false,
        message: validated.errors.join(' '),
        errors: validated.errors,
        discardedPiiFields: validated.discardedPiiFields,
      };
    }

    const { measurement } = validated;
    const claimedOrg =
      isPlainObject(rawBody) && typeof rawBody.organisationId === 'string'
        ? rawBody.organisationId.trim()
        : '';
    const orgCheck = this.resolveAuthoritativeOrganisationId(measurement.stationId, claimedOrg);
    if (!orgCheck.ok) {
      return {
        httpStatus: 403,
        outcome: 'Rejected',
        duplicate: false,
        message: orgCheck.error,
        idempotencyKey: measurement.idempotencyKey,
        measurementId: measurement.measurementId,
        errors: [orgCheck.error],
      };
    }

    const orgScopedKey = orgCheck.organisationId
      ? `${orgCheck.organisationId}::${measurement.idempotencyKey}`
      : measurement.idempotencyKey;
    if (this.idempotencyKeys.has(orgScopedKey) || this.idempotencyKeys.has(measurement.idempotencyKey)) {
      return {
        httpStatus: 409,
        outcome: 'Duplicate',
        duplicate: true,
        message: `Duplicate idempotency key "${measurement.idempotencyKey}" ignored.`,
        idempotencyKey: measurement.idempotencyKey,
        measurementId: measurement.measurementId,
        organisationId: orgCheck.organisationId || undefined,
        persistenceStatus: 'duplicate',
      };
    }

    this.rememberIdempotencyKey(orgScopedKey);
    const evtPayload: Record<string, unknown> = {
      ...(measurement as unknown as Record<string, unknown>),
      ...(orgCheck.organisationId ? { organisationId: orgCheck.organisationId } : {}),
    };
    const evt = this.pushEvent(
      'measurement',
      measurement.stationId,
      source,
      evtPayload,
      nowIso
    );

    return {
      httpStatus: 201,
      outcome: 'Accepted',
      duplicate: false,
      message: `Accepted hardware measurement ${measurement.measurementId} (${measurement.combinedMassKg.toFixed(2)} kg).`,
      idempotencyKey: measurement.idempotencyKey,
      measurementId: measurement.measurementId,
      eventSeq: evt.seq,
      organisationId: orgCheck.organisationId || undefined,
      discardedPiiFields:
        measurement.discardedPiiFields.length > 0 ? measurement.discardedPiiFields : undefined,
    };
  }

  ingestBatch(
    rawBody: unknown,
    source: 'inbound_hardware' | 'upstream_api' = 'inbound_hardware',
    nowIso = new Date().toISOString()
  ): {
    httpStatus: number;
    body: {
      accepted: number;
      duplicateIgnored: number;
      rejected: number;
      httpStatus: number;
      results: InboundIngestResult[];
      error?: string;
    };
  } {
    if (!isPlainObject(rawBody) || !Array.isArray(rawBody.records)) {
      return {
        httpStatus: 400,
        body: {
          accepted: 0,
          duplicateIgnored: 0,
          rejected: 0,
          httpStatus: 400,
          results: [],
          error: 'Payload must contain a records array.',
        },
      };
    }
    if (rawBody.records.length > MAX_BATCH_RECORDS) {
      return {
        httpStatus: 413,
        body: {
          accepted: 0,
          duplicateIgnored: 0,
          rejected: 0,
          httpStatus: 413,
          results: [],
          error: `Batch exceeds maximum of ${MAX_BATCH_RECORDS} records per request.`,
        },
      };
    }
    const defaultStationId = clampString(rawBody.stationId, 80);
    let accepted = 0;
    let duplicateIgnored = 0;
    let rejected = 0;
    const results: InboundIngestResult[] = [];

    for (const item of rawBody.records) {
      const enriched =
        isPlainObject(item) && !item.stationId && defaultStationId
          ? { ...item, stationId: defaultStationId }
          : item;
      const res = this.ingestMeasurement(enriched, undefined, source, nowIso);
      results.push(res);
      if (res.outcome === 'Accepted') accepted += 1;
      else if (res.outcome === 'Duplicate') duplicateIgnored += 1;
      else rejected += 1;
    }

    return {
      httpStatus: 207,
      body: { accepted, duplicateIgnored, rejected, httpStatus: 207, results },
    };
  }

  buildReadinessReport(
    config: StationGatewayConfig,
    nowIso = new Date().toISOString()
  ): ServerReadinessReport {
    const inboundReady = config.inboundConfigured && config.inboundMeetsMinLength;
    const outboundConfigured =
      config.outboundBaseUrlValidation.valid &&
      config.outboundApiKeyConfigured &&
      config.outboundApiKeyMeetsMinLength;

    let probe: UpstreamProbeResult;
    if (!config.outboundBaseUrlRaw) {
      probe = {
        ok: false,
        status: 'unconfigured',
        httpStatus: null,
        latencyMs: null,
        endpointOrigin: null,
        pathChecked: config.healthPath,
        message: 'No external upstream telemetry endpoint is configured in the server environment.',
        checkedAt: nowIso,
      };
    } else if (!config.outboundBaseUrlValidation.valid) {
      probe = {
        ok: false,
        status:
          config.outboundBaseUrlValidation.blockedReason === 'private_host'
            ? 'blocked_host'
            : 'invalid_config',
        httpStatus: null,
        latencyMs: null,
        endpointOrigin: config.outboundBaseUrlValidation.normalizedOrigin,
        pathChecked: config.healthPath,
        message: config.outboundBaseUrlValidation.error || 'Invalid upstream endpoint URL.',
        checkedAt: nowIso,
      };
    } else if (
      this.lastProbe &&
      this.lastProbe.endpointOrigin === config.outboundBaseUrlValidation.normalizedOrigin &&
      this.lastProbe.pathChecked === config.healthPath
    ) {
      probe = this.lastProbe;
    } else {
      probe = {
        ok: false,
        status: 'not_tested',
        httpStatus: null,
        latencyMs: null,
        endpointOrigin: config.outboundBaseUrlValidation.normalizedOrigin,
        pathChecked: config.healthPath,
        message: 'Endpoint URL is valid. Run "Verify credentials & endpoints" to test connectivity.',
        checkedAt: nowIso,
      };
    }

    const outboundReady = outboundConfigured && probe.ok;
    const missingRequirements: string[] = [];

    if (!inboundReady) {
      if (!config.inboundConfigured) {
        missingRequirements.push(
          'Inbound gateway token SMART_STATION_INGEST_API_KEY is not set in server Secrets.'
        );
      } else {
        missingRequirements.push(
          `SMART_STATION_INGEST_API_KEY must be at least ${MIN_SECRET_LENGTH} characters.`
        );
      }
    }

    if (!config.outboundBaseUrlRaw) {
      missingRequirements.push(
        'Outbound upstream endpoint SMART_STATION_API_BASE_URL is not set (optional if stations push directly to this server).'
      );
    } else if (!config.outboundBaseUrlValidation.valid) {
      missingRequirements.push(
        config.outboundBaseUrlValidation.error || 'SMART_STATION_API_BASE_URL is invalid.'
      );
    } else if (!config.outboundApiKeyConfigured) {
      missingRequirements.push(
        'Outbound API credential SMART_STATION_API_KEY is not set for SMART_STATION_API_BASE_URL.'
      );
    } else if (!config.outboundApiKeyMeetsMinLength) {
      missingRequirements.push(
        `SMART_STATION_API_KEY must be at least ${MIN_SECRET_LENGTH} characters.`
      );
    } else if (!probe.ok) {
      missingRequirements.push(
        probe.status === 'not_tested'
          ? 'Run the live endpoint probe to verify SMART_STATION_API_BASE_URL accepts SMART_STATION_API_KEY.'
          : `Upstream endpoint probe failed: ${probe.message}`
      );
    }

    let activeTopology: ServerReadinessReport['activeTopology'] = 'none';
    if (inboundReady && outboundReady) activeTopology = 'bidirectional';
    else if (inboundReady) activeTopology = 'inbound';
    else if (outboundReady) activeTopology = 'outbound';

    return {
      checkedAt: nowIso,
      serverTime: nowIso,
      readyForHardwareIngestion: inboundReady || outboundReady,
      activeTopology,
      inbound: {
        configured: inboundReady,
        keyLength: config.inboundConfigured ? config.inboundApiKey.length : 0,
        keyMeetsMinLength: config.inboundMeetsMinLength,
        minKeyLength: MIN_SECRET_LENGTH,
        envVar: 'SMART_STATION_INGEST_API_KEY',
        endpointPath: '/api/v1/stations/measurements',
        heartbeatPath: '/api/v1/stations/heartbeat',
        authHeader: 'Authorization: Bearer <token> or X-Station-Api-Key',
        publicOrigin: config.publicOrigin,
        tlsOnPublicOrigin: config.publicOrigin ? config.publicOrigin.startsWith('https://') : null,
        message: inboundReady
          ? 'Inbound /api/v1/stations/* endpoints are armed and enforcing constant-time Bearer authentication.'
          : 'Not configured — /api/v1/stations/* endpoints fail closed (HTTP 503) until SMART_STATION_INGEST_API_KEY is set.',
      },
      outbound: {
        configured: outboundConfigured,
        baseUrlConfigured: Boolean(config.outboundBaseUrlRaw) && isConfiguredSecret(config.outboundBaseUrlRaw),
        baseUrlValid: config.outboundBaseUrlValidation.valid,
        baseUrlOrigin: config.outboundBaseUrlValidation.normalizedOrigin,
        baseUrlTls: config.outboundBaseUrlValidation.usesTls,
        baseUrlError: config.outboundBaseUrlRaw ? config.outboundBaseUrlValidation.error : null,
        apiKeyConfigured: config.outboundApiKeyConfigured,
        apiKeyMeetsMinLength: config.outboundApiKeyMeetsMinLength,
        healthPath: config.healthPath,
        telemetryPath: config.telemetryPath,
        envVars: {
          baseUrl: 'SMART_STATION_API_BASE_URL',
          apiKey: 'SMART_STATION_API_KEY',
          healthPath: 'SMART_STATION_HEALTH_PATH',
          telemetryPath: 'SMART_STATION_TELEMETRY_PATH',
        },
        probe,
      },
      missingRequirements,
      bufferedEventsCount: this.events.length,
      latestEventSeq: this.seq,
      registeredStationsCount: this.registeredStations.size,
      sseSubscribersCount: this.subscribers.size,
    };
  }
}

export type DnsLookupFn = (hostname: string) => Promise<Array<{ address: string; family: number }>>;

const defaultDnsLookup: DnsLookupFn = async (hostname) => {
  const results = await dns.lookup(hostname, { all: true, verbatim: true });
  return results.map((r) => ({ address: r.address, family: r.family }));
};

async function assertHostResolvesPublic(
  hostname: string,
  dnsLookupFn: DnsLookupFn
): Promise<{ ok: true } | { ok: false; status: 'blocked_host' | 'unreachable'; message: string }> {
  if (net.isIP(hostname) !== 0) {
    if (isPrivateOrReservedIp(hostname)) {
      return {
        ok: false,
        status: 'blocked_host',
        message: 'Target IP address is in a private, loopback, or link-local range.',
      };
    }
    return { ok: true };
  }
  try {
    const records = await dnsLookupFn(hostname);
    if (!records || records.length === 0) {
      return {
        ok: false,
        status: 'unreachable',
        message: `DNS returned no addresses for "${hostname}".`,
      };
    }
    for (const rec of records) {
      if (isPrivateOrReservedIp(rec.address)) {
        return {
          ok: false,
          status: 'blocked_host',
          message: `Hostname "${hostname}" resolved to a private or loopback IP address and was blocked.`,
        };
      }
    }
    return { ok: true };
  } catch {
    return {
      ok: false,
      status: 'unreachable',
      message: `Unable to resolve hostname "${hostname}" via DNS.`,
    };
  }
}

export async function probeUpstreamEndpoint(
  config: StationGatewayConfig,
  deps: { fetchFn?: typeof fetch; dnsLookupFn?: DnsLookupFn; timeoutMs?: number } = {}
): Promise<UpstreamProbeResult> {
  const checkedAt = new Date().toISOString();
  const v = config.outboundBaseUrlValidation;

  if (!config.outboundBaseUrlRaw) {
    return {
      ok: false,
      status: 'unconfigured',
      httpStatus: null,
      latencyMs: null,
      endpointOrigin: null,
      pathChecked: config.healthPath,
      message: 'SMART_STATION_API_BASE_URL is not configured.',
      checkedAt,
    };
  }
  if (!v.valid || !v.normalizedBase || !v.hostname) {
    return {
      ok: false,
      status: v.blockedReason === 'private_host' ? 'blocked_host' : 'invalid_config',
      httpStatus: null,
      latencyMs: null,
      endpointOrigin: v.normalizedOrigin,
      pathChecked: config.healthPath,
      message: v.error || 'SMART_STATION_API_BASE_URL failed validation.',
      checkedAt,
    };
  }
  if (!config.outboundApiKeyConfigured || !config.outboundApiKeyMeetsMinLength) {
    return {
      ok: false,
      status: 'invalid_config',
      httpStatus: null,
      latencyMs: null,
      endpointOrigin: v.normalizedOrigin,
      pathChecked: config.healthPath,
      message: !config.outboundApiKeyConfigured
        ? 'SMART_STATION_API_KEY is not configured; probe skipped.'
        : `SMART_STATION_API_KEY must be at least ${MIN_SECRET_LENGTH} characters.`,
      checkedAt,
    };
  }

  const dnsCheck = await assertHostResolvesPublic(v.hostname, deps.dnsLookupFn || defaultDnsLookup);
  if (!dnsCheck.ok) {
    return {
      ok: false,
      status: dnsCheck.status,
      httpStatus: null,
      latencyMs: null,
      endpointOrigin: v.normalizedOrigin,
      pathChecked: config.healthPath,
      message: dnsCheck.message,
      checkedAt,
    };
  }

  const targetUrl = `${v.normalizedBase}${config.healthPath}`;
  const fetchFn = deps.fetchFn || fetch;
  const timeoutMs = deps.timeoutMs ?? 6000;
  const started = Date.now();

  try {
    const res = await fetchFn(targetUrl, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${config.outboundApiKey}`,
        'User-Agent': 'DefiniteWeight-GatewayProbe/1.0',
      },
      redirect: 'manual',
      signal: AbortSignal.timeout(timeoutMs),
    });
    const latencyMs = Date.now() - started;

    if (res.status >= 200 && res.status < 300) {
      return {
        ok: true,
        status: 'verified',
        httpStatus: res.status,
        latencyMs,
        endpointOrigin: v.normalizedOrigin,
        pathChecked: config.healthPath,
        message: `Verified upstream endpoint responded HTTP ${res.status} in ${latencyMs} ms.`,
        checkedAt,
      };
    }
    if (res.status === 401 || res.status === 403) {
      return {
        ok: false,
        status: 'unauthorized',
        httpStatus: res.status,
        latencyMs,
        endpointOrigin: v.normalizedOrigin,
        pathChecked: config.healthPath,
        message: `Upstream endpoint rejected credentials (HTTP ${res.status}). Check SMART_STATION_API_KEY.`,
        checkedAt,
      };
    }
    if (res.status >= 300 && res.status < 400) {
      return {
        ok: false,
        status: 'error',
        httpStatus: res.status,
        latencyMs,
        endpointOrigin: v.normalizedOrigin,
        pathChecked: config.healthPath,
        message: `Upstream endpoint returned redirect HTTP ${res.status}; redirects are not followed for telemetry credentials.`,
        checkedAt,
      };
    }
    return {
      ok: false,
      status: 'error',
      httpStatus: res.status,
      latencyMs,
      endpointOrigin: v.normalizedOrigin,
      pathChecked: config.healthPath,
      message: `Upstream endpoint responded with HTTP ${res.status}.`,
      checkedAt,
    };
  } catch (err) {
    const latencyMs = Date.now() - started;
    const isTimeout =
      err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
    return {
      ok: false,
      status: 'unreachable',
      httpStatus: null,
      latencyMs,
      endpointOrigin: v.normalizedOrigin,
      pathChecked: config.healthPath,
      message: isTimeout
        ? `Connection to ${v.normalizedOrigin} timed out after ${timeoutMs} ms.`
        : `Unable to reach ${v.normalizedOrigin}. Confirm host, firewall, and TLS certificate.`,
      checkedAt,
    };
  }
}

export async function pullUpstreamTelemetry(
  config: StationGatewayConfig,
  store: StationGatewayStore,
  deps: { fetchFn?: typeof fetch; dnsLookupFn?: DnsLookupFn; timeoutMs?: number } = {}
): Promise<UpstreamPullResult> {
  const checkedAt = new Date().toISOString();
  const v = config.outboundBaseUrlValidation;

  if (
    !v.valid ||
    !v.normalizedBase ||
    !v.hostname ||
    !config.outboundApiKeyConfigured ||
    !config.outboundApiKeyMeetsMinLength
  ) {
    return {
      ok: false,
      httpStatus: 503,
      fetchedCount: 0,
      acceptedCount: 0,
      duplicateCount: 0,
      rejectedCount: 0,
      latencyMs: null,
      message:
        'Upstream telemetry backend is not configured. Set SMART_STATION_API_BASE_URL and SMART_STATION_API_KEY in server Secrets.',
      checkedAt,
    };
  }

  const dnsCheck = await assertHostResolvesPublic(v.hostname, deps.dnsLookupFn || defaultDnsLookup);
  if (!dnsCheck.ok) {
    return {
      ok: false,
      httpStatus: 502,
      fetchedCount: 0,
      acceptedCount: 0,
      duplicateCount: 0,
      rejectedCount: 0,
      latencyMs: null,
      message: dnsCheck.message,
      checkedAt,
    };
  }

  const targetUrl = `${v.normalizedBase}${config.telemetryPath}`;
  const fetchFn = deps.fetchFn || fetch;
  const timeoutMs = deps.timeoutMs ?? 8000;
  const started = Date.now();

  try {
    const res = await fetchFn(targetUrl, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${config.outboundApiKey}`,
        'User-Agent': 'DefiniteWeight-GatewayPull/1.0',
      },
      redirect: 'manual',
      signal: AbortSignal.timeout(timeoutMs),
    });
    const latencyMs = Date.now() - started;

    if (!res.ok) {
      return {
        ok: false,
        httpStatus: res.status === 401 || res.status === 403 ? 502 : res.status,
        fetchedCount: 0,
        acceptedCount: 0,
        duplicateCount: 0,
        rejectedCount: 0,
        latencyMs,
        message: `Upstream telemetry pull failed with HTTP ${res.status}.`,
        checkedAt,
      };
    }

    const body: unknown = await res.json();
    const records = Array.isArray(body)
      ? body
      : isPlainObject(body) && Array.isArray(body.records)
      ? body.records
      : isPlainObject(body) && Array.isArray(body.measurements)
      ? body.measurements
      : null;

    if (!records) {
      return {
        ok: false,
        httpStatus: 502,
        fetchedCount: 0,
        acceptedCount: 0,
        duplicateCount: 0,
        rejectedCount: 0,
        latencyMs,
        message: 'Upstream telemetry payload must be a JSON array or { records: [...] }.',
        checkedAt,
      };
    }

    const slice = records.slice(0, MAX_BATCH_RECORDS);
    const batch = store.ingestBatch({ records: slice }, 'upstream_api', checkedAt);

    return {
      ok: true,
      httpStatus: 200,
      fetchedCount: slice.length,
      acceptedCount: batch.body.accepted,
      duplicateCount: batch.body.duplicateIgnored,
      rejectedCount: batch.body.rejected,
      latencyMs,
      message: `Pulled ${slice.length} upstream record(s): ${batch.body.accepted} accepted, ${batch.body.duplicateIgnored} duplicate ignored, ${batch.body.rejected} rejected.`,
      checkedAt,
    };
  } catch {
    return {
      ok: false,
      httpStatus: 502,
      fetchedCount: 0,
      acceptedCount: 0,
      duplicateCount: 0,
      rejectedCount: 0,
      latencyMs: Date.now() - started,
      message: `Failed to pull telemetry from ${v.normalizedOrigin}.`,
      checkedAt,
    };
  }
}
