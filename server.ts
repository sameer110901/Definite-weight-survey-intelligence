import 'dotenv/config';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  extractStationToken,
  FixedWindowRateLimiter,
  isSameOriginRequest,
  parseStationRegistryEnv,
  probeUpstreamEndpoint,
  pullUpstreamTelemetry,
  readServerGatewayConfig,
  StationGatewayStore,
  verifyStationAuthToken,
  type TrustedStationRegistration,
} from './src/server/stationGateway.ts';
import {
  buildStorageStatusReport,
  deriveAuditEventsFromWorkspaceDiff,
  readSupabaseServerConfig,
  refreshSupabaseAccessToken,
  revokeSupabaseSession,
  ROLE_PERMISSIONS_SERVER,
  signInWithSupabasePassword,
  SupabasePostgrestWorkspaceBackend,
  TelemetryPersistenceQueue,
  validateAuditEventAppend,
  validateStartupEnvironment,
  validateWorkspaceWritePermissions,
  verifySupabaseAccessToken,
  type AuthoritativeAuditEvent,
  type DerivedAuditEventInput,
  type SupabaseServerConfig,
  type TelemetryPersistenceRecord,
  type TelemetryPersistenceStatus,
  type VerifiedAuthUser,
  type WorkspaceRepositoryBackend,
} from './src/server/supabaseWorkspace.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const ACCESS_COOKIE_NAME = 'dw_access_token';
const REFRESH_COOKIE_NAME = 'dw_refresh_token';

function parseCookieHeader(cookieHeader: string | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (!cookieHeader) return result;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    try {
      result[key] = decodeURIComponent(val);
    } catch {
      result[key] = val;
    }
  }
  return result;
}

function setSessionCookies(res: Response, accessToken: string, refreshToken: string, expiresInSec: number) {
  const maxAgeAccess = Math.max(60, Math.min(86400, Math.floor(expiresInSec || 3600)));
  const maxAgeRefresh = 60 * 60 * 24 * 14;
  res.append(
    'Set-Cookie',
    `${ACCESS_COOKIE_NAME}=${encodeURIComponent(accessToken)}; Path=/; Max-Age=${maxAgeAccess}; HttpOnly; Secure; SameSite=None; Partitioned`
  );
  res.append(
    'Set-Cookie',
    `${REFRESH_COOKIE_NAME}=${encodeURIComponent(refreshToken)}; Path=/; Max-Age=${maxAgeRefresh}; HttpOnly; Secure; SameSite=None; Partitioned`
  );
}

function clearSessionCookies(res: Response) {
  res.append(
    'Set-Cookie',
    `${ACCESS_COOKIE_NAME}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=None; Partitioned`
  );
  res.append(
    'Set-Cookie',
    `${REFRESH_COOKIE_NAME}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=None; Partitioned`
  );
}

function resolveAuthHeader(req: Request): string | undefined {
  if (typeof req.headers.authorization === 'string' && req.headers.authorization.trim()) {
    return req.headers.authorization;
  }
  const cookies = parseCookieHeader(
    typeof req.headers.cookie === 'string' ? req.headers.cookie : undefined
  );
  const accessToken = cookies[ACCESS_COOKIE_NAME];
  return accessToken ? `Bearer ${accessToken}` : undefined;
}

export function createServerApp(
  options: {
    store?: StationGatewayStore;
    workspaceBackend?: WorkspaceRepositoryBackend;
    supabaseConfigOverride?: SupabaseServerConfig;
    verifyTokenOverride?: (
      authHeader: string | undefined,
      config: SupabaseServerConfig
    ) => Promise<{ ok: true; user: VerifiedAuthUser; token: string } | { ok: false; status: number; error: string }>;
    telemetryOrganisationId?: string;
    onTelemetryPersist?: (record: TelemetryPersistenceRecord) => Promise<{ ok: boolean; duplicate?: boolean } | unknown>;
    telemetryRetryOptions?: { maxRetries?: number; baseDelayMs?: number };
    signInOverride?: typeof signInWithSupabasePassword;
    refreshOverride?: typeof refreshSupabaseAccessToken;
    revokeOverride?: typeof revokeSupabaseSession;
    stationRegistry?: TrustedStationRegistration[];
  } = {}
) {
  const app = express();
  const store = options.store || new StationGatewayStore();
  const registryEntries =
    options.stationRegistry ?? parseStationRegistryEnv(process.env.SMART_STATION_REGISTRY_JSON);
  for (const reg of registryEntries) {
    store.registerTrustedStation(reg);
  }
  const probeLimiter = new FixedWindowRateLimiter(20, 60_000);
  const ingestLimiter = new FixedWindowRateLimiter(240, 60_000);
  const workspaceLimiter = new FixedWindowRateLimiter(60, 60_000);
  const authLimiter = new FixedWindowRateLimiter(60, 60_000);

  const telemetryQueue = options.onTelemetryPersist
    ? new TelemetryPersistenceQueue(options.onTelemetryPersist, options.telemetryRetryOptions)
    : null;
  let telemetryUnscopedDropped = 0;

  if (telemetryQueue) {
    store.subscribe((event) => {
      const payload = event.payload || {};
      const payloadOrg =
        typeof payload.organisationId === 'string' && payload.organisationId.trim()
          ? payload.organisationId.trim()
          : '';
      // Authoritative resolution: trusted server-side registry ALWAYS overrides payload claims
      const orgId =
        store.getTrustedStation(event.stationId)?.organisationId ||
        store.getStationOrganisationId(event.stationId) ||
        payloadOrg ||
        (options.telemetryOrganisationId || '').trim();
      if (!orgId) {
        telemetryUnscopedDropped += 1;
        console.error(
          `[telemetry persistence] Missing organisationId for station '${event.stationId}' seq=${event.seq}; event not persisted.`
        );
        return;
      }
      const idempotencyKey =
        typeof payload.idempotencyKey === 'string' && payload.idempotencyKey.trim()
          ? payload.idempotencyKey.trim()
          : null;
      const recordedAt =
        typeof payload.capturedAt === 'string' && payload.capturedAt.trim()
          ? payload.capturedAt.trim()
          : event.receivedAt;
      void telemetryQueue.enqueue({
        organisationId: orgId,
        stationId: event.stationId,
        eventType: event.kind,
        seq: event.seq,
        idempotencyKey,
        payload,
        recordedAt,
        receivedAt: event.receivedAt,
      });
    });
  }

  const getTelemetryPersistenceStatus = (): TelemetryPersistenceStatus & {
    unscopedRejectedCount: number;
  } => {
    if (!telemetryQueue) {
      return {
        enabled: false,
        persistedCount: 0,
        duplicateCount: 0,
        failedCount: 0,
        pendingCount: 0,
        retriedCount: 0,
        deadLetterCount: 0,
        lastError: null,
        lastSuccessAt: null,
        unscopedRejectedCount: telemetryUnscopedDropped,
      };
    }
    return {
      ...telemetryQueue.getStatus(),
      unscopedRejectedCount: telemetryUnscopedDropped,
    };
  };

  const getSupabaseConfig = () => options.supabaseConfigOverride || readSupabaseServerConfig();
  const getWorkspaceBackend = (config: SupabaseServerConfig): WorkspaceRepositoryBackend =>
    options.workspaceBackend || new SupabasePostgrestWorkspaceBackend(config);
  const verifyToken = (authHeader: string | undefined, config: SupabaseServerConfig) =>
    options.verifyTokenOverride
      ? options.verifyTokenOverride(authHeader, config)
      : verifySupabaseAccessToken(authHeader, config);
  const signInImpl = options.signInOverride || signInWithSupabasePassword;
  const refreshImpl = options.refreshOverride || refreshSupabaseAccessToken;
  const revokeImpl = options.revokeOverride || revokeSupabaseSession;

  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  // Security headers compatible with iframe hosting (no X-Frame-Options)
  app.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    next();
  });

  // Route-scoped JSON body parsers: /api/workspace* supports 12mb interim snapshots (~10k records); all other routes cap at 256kb
  const workspaceJsonParser = express.json({ limit: '12mb' });
  const defaultJsonParser = express.json({ limit: '256kb' });
  app.use((req: Request, res: Response, next: NextFunction) => {
    const parser =
      req.path === '/api/workspace' || req.path.startsWith('/api/workspace/')
        ? workspaceJsonParser
        : defaultJsonParser;
    parser(req, res, (err: unknown) => {
      if (err && typeof err === 'object') {
        const bodyErr = err as { type?: string; status?: number; message?: string };
        if (bodyErr.type === 'entity.too.large' || bodyErr.status === 413) {
          const isWorkspace = req.path === '/api/workspace' || req.path.startsWith('/api/workspace/');
          res.status(413).json({
            error: isWorkspace
              ? 'Workspace snapshot exceeds the 12 MB interim JSON ceiling. Migrate oversized (>10k-row) datasets to the normalised PostgreSQL tables.'
              : 'Request payload exceeds the 256 KB endpoint size limit.',
          });
          return;
        }
        if (bodyErr.type === 'entity.parse.failed' || bodyErr.status === 400) {
          res.status(400).json({ error: 'Malformed JSON request body.' });
          return;
        }
      }
      next(err);
    });
  });

  const getClientIp = (req: Request): string => req.ip || req.socket.remoteAddress || 'unknown';

  const requireSameOrigin = (req: Request, res: Response, next: NextFunction) => {
    const ok = isSameOriginRequest({
      origin: typeof req.headers.origin === 'string' ? req.headers.origin : undefined,
      host: typeof req.headers.host === 'string' ? req.headers.host : undefined,
      'x-forwarded-host':
        typeof req.headers['x-forwarded-host'] === 'string'
          ? req.headers['x-forwarded-host']
          : undefined,
    });
    if (!ok) {
      res.status(403).json({ error: 'Cross-origin request rejected.' });
      return;
    }
    next();
  };

  const requireStationAuth = (req: Request, res: Response, next: NextFunction) => {
    const rate = ingestLimiter.allow(getClientIp(req));
    if (!rate.allowed) {
      res.setHeader('Retry-After', String(rate.retryAfterSec));
      res.status(429).json({ error: 'Rate limit exceeded. Retry shortly.' });
      return;
    }
    const token = extractStationToken({
      authorization:
        typeof req.headers.authorization === 'string' ? req.headers.authorization : undefined,
      'x-station-api-key':
        typeof req.headers['x-station-api-key'] === 'string'
          ? req.headers['x-station-api-key']
          : undefined,
    });
    const stationId =
      typeof req.body?.stationId === 'string'
        ? req.body.stationId.trim()
        : typeof req.query.stationId === 'string'
        ? req.query.stationId.trim()
        : '';

    if (stationId && store.hasTrustedRegistry()) {
      const credCheck = store.verifyTrustedStationCredential(stationId, token);
      if (credCheck === 'matched') {
        next();
        return;
      }
      if (credCheck === 'mismatch') {
        res.status(401).json({ error: 'Unauthorized station credential.' });
        return;
      }
    }

    const config = readServerGatewayConfig();
    if (!config.inboundConfigured || !config.inboundMeetsMinLength) {
      res.status(503).json({
        error:
          'Smart Station inbound ingestion credentials are not configured on the server. Set SMART_STATION_INGEST_API_KEY in Secrets.',
      });
      return;
    }
    if (!verifyStationAuthToken(token, config.inboundApiKey)) {
      res.status(401).json({ error: 'Unauthorized station credential.' });
      return;
    }
    next();
  };

  // =========================================================================
  // Platform Health Check (no secrets; safe for load balancers & monitors)
  // =========================================================================

  app.get('/api/health', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const gatewayConfig = readServerGatewayConfig();
    const supabaseConfig = getSupabaseConfig();
    res.json({
      ok: true,
      status: 'healthy',
      env: process.env.NODE_ENV === 'production' ? 'production' : 'development',
      appEnv: supabaseConfig.appEnv || (supabaseConfig.configured ? 'production' : 'demo'),
      stagingGuardrailOk: supabaseConfig.stagingGuardrailOk ?? true,
      uptimeSec: Math.floor(process.uptime()),
      storageMode: supabaseConfig.configured ? 'supabase_configured' : 'demo_only',
      inboundGatewayArmed: gatewayConfig.inboundConfigured && gatewayConfig.inboundMeetsMinLength,
      telemetryPersistence: getTelemetryPersistenceStatus(),
      serverTime: new Date().toISOString(),
    });
  });

  // =========================================================================
  // Browser-facing Gateway Readiness, Verification & Live Telemetry Stream
  // (Never exposes secrets; returns structured non-secret configuration state)
  // =========================================================================

  const requireStationAuthIfConfigured = async (
    req: Request,
    res: Response,
    next: NextFunction
  ) => {
    const supaConfig = getSupabaseConfig();
    if (!supaConfig.configured) {
      // Demo mode (central database unconfigured): preserve simulator/local workflow
      next();
      return;
    }
    const authHeader = resolveAuthHeader(req);
    const authResult = await verifyToken(authHeader, supaConfig);
    if (!authResult.ok) {
      res.status(authResult.status).json({ error: authResult.error });
      return;
    }
    const organisationId =
      typeof req.query.organisationId === 'string'
        ? req.query.organisationId.trim()
        : typeof req.body?.organisationId === 'string'
        ? req.body.organisationId.trim()
        : '';
    if (!organisationId) {
      res.status(400).json({ error: 'organisationId is required in production mode.' });
      return;
    }
    const backend = getWorkspaceBackend(supaConfig);
    const membership = await backend.getMembership(
      authResult.user.id,
      organisationId,
      authResult.token
    );
    if (!membership || membership.status !== 'active') {
      res
        .status(403)
        .json({ error: 'Access denied: user is not an active member of this organisation.' });
      return;
    }
    res.locals.stationOrganisationId = organisationId;
    next();
  };

  app.get('/api/stations/readiness', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const config = readServerGatewayConfig();
    res.json({
      ...store.buildReadinessReport(config),
      telemetryPersistence: getTelemetryPersistenceStatus(),
    });
  });

  app.post(
    '/api/stations/verify',
    requireSameOrigin,
    requireStationAuthIfConfigured,
    async (req: Request, res: Response) => {
      res.setHeader('Cache-Control', 'no-store');
      const rate = probeLimiter.allow(getClientIp(req));
      if (!rate.allowed) {
        res.setHeader('Retry-After', String(rate.retryAfterSec));
        res.status(429).json({ error: 'Too many verification checks. Please wait a moment.' });
        return;
      }
      const config = readServerGatewayConfig();
      const probe = await probeUpstreamEndpoint(config);
      store.setLastProbe(probe);
      res.json(store.buildReadinessReport(config, probe.checkedAt));
    }
  );

  app.get(
    '/api/stations/events',
    requireStationAuthIfConfigured,
    (req: Request, res: Response) => {
      res.setHeader('Cache-Control', 'no-store');
      const sinceParam = typeof req.query.since === 'string' ? Number(req.query.since) : 0;
      const filterOrg =
        typeof res.locals.stationOrganisationId === 'string' && res.locals.stationOrganisationId
          ? res.locals.stationOrganisationId
          : typeof req.query.organisationId === 'string'
          ? req.query.organisationId.trim()
          : '';
      const events = store.getEventsSince(sinceParam, filterOrg || undefined);
      const config = readServerGatewayConfig();
      res.json({
        events,
        organisationId: filterOrg || null,
        latestSeq: store.buildReadinessReport(config).latestEventSeq,
        serverTime: new Date().toISOString(),
      });
    }
  );

  app.get(
    '/api/stations/dead-letter',
    requireStationAuthIfConfigured,
    (req: Request, res: Response) => {
      res.setHeader('Cache-Control', 'no-store');
      const filterOrg =
        typeof res.locals.stationOrganisationId === 'string' && res.locals.stationOrganisationId
          ? res.locals.stationOrganisationId
          : typeof req.query.organisationId === 'string'
          ? req.query.organisationId.trim()
          : '';
      res.json({
        organisationId: filterOrg || null,
        deadLetters: telemetryQueue ? telemetryQueue.getDeadLetterEvents(filterOrg || undefined) : [],
        status: getTelemetryPersistenceStatus(),
      });
    }
  );

  app.post(
    '/api/stations/dead-letter/retry',
    requireSameOrigin,
    requireStationAuthIfConfigured,
    async (req: Request, res: Response) => {
      res.setHeader('Cache-Control', 'no-store');
      const supaConfig = getSupabaseConfig();
      if (supaConfig.configured) {
        const ctx = await requireWorkspaceMember(req, res, 'canWriteWorkspace');
        if (!ctx) return;
      }
      const filterOrg =
        typeof res.locals.stationOrganisationId === 'string' && res.locals.stationOrganisationId
          ? res.locals.stationOrganisationId
          : typeof req.body?.organisationId === 'string'
          ? req.body.organisationId.trim()
          : typeof req.query.organisationId === 'string'
          ? req.query.organisationId.trim()
          : '';
      if (!telemetryQueue) {
        res.status(503).json({ error: 'Telemetry persistence queue is not enabled.' });
        return;
      }
      const result = await telemetryQueue.retryDeadLetterEvents(filterOrg || undefined);
      res.json({
        organisationId: filterOrg || null,
        result,
        status: getTelemetryPersistenceStatus(),
      });
    }
  );

  app.get(
    '/api/stations/stream',
    requireStationAuthIfConfigured,
    (req: Request, res: Response) => {
      const config = readServerGatewayConfig();
      const filterOrg =
        typeof res.locals.stationOrganisationId === 'string' && res.locals.stationOrganisationId
          ? res.locals.stationOrganisationId
          : typeof req.query.organisationId === 'string'
          ? req.query.organisationId.trim()
          : '';
      res.setHeader('Content-Type', 'text/event-stream');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.flushHeaders?.();

      const sinceParam =
        typeof req.query.since === 'string'
          ? Number(req.query.since)
          : typeof req.headers['last-event-id'] === 'string'
          ? Number(req.headers['last-event-id'])
          : 0;

      res.write(
        `event: readiness\ndata: ${JSON.stringify({
          ready: config.inboundConfigured && config.inboundMeetsMinLength,
          organisationId: filterOrg || null,
          serverTime: new Date().toISOString(),
        })}\n\n`
      );

      for (const backlog of store.getEventsSince(sinceParam, filterOrg || undefined)) {
        res.write(`id: ${backlog.seq}\nevent: telemetry\ndata: ${JSON.stringify(backlog)}\n\n`);
      }

      const unsubscribe = store.subscribe((event) => {
        if (filterOrg) {
          const evtOrg =
            store.getTrustedStation(event.stationId)?.organisationId ||
            store.getStationOrganisationId(event.stationId) ||
            (typeof event.payload?.organisationId === 'string'
              ? event.payload.organisationId.trim()
              : '');
          if (evtOrg !== filterOrg) return;
        }
        res.write(`id: ${event.seq}\nevent: telemetry\ndata: ${JSON.stringify(event)}\n\n`);
      });

      const keepAlive = setInterval(() => {
        res.write(`: keepalive ${Date.now()}\n\n`);
      }, 25_000);

      req.on('close', () => {
        clearInterval(keepAlive);
        unsubscribe();
      });
    }
  );

  app.post(
    '/api/stations/pull-upstream',
    requireSameOrigin,
    requireStationAuthIfConfigured,
    async (req: Request, res: Response) => {
      res.setHeader('Cache-Control', 'no-store');
      const rate = probeLimiter.allow(`pull:${getClientIp(req)}`);
      if (!rate.allowed) {
        res.setHeader('Retry-After', String(rate.retryAfterSec));
        res.status(429).json({ error: 'Too many upstream pull requests. Please wait a moment.' });
        return;
      }
      const config = readServerGatewayConfig();
      const result = await pullUpstreamTelemetry(config, store);
      res.status(result.httpStatus).json(result);
    }
  );

  // =========================================================================
  // Versioned /api/v1 Hardware Station Ingestion Endpoints
  // (Authenticated with SMART_STATION_INGEST_API_KEY; fail-closed 503 if unset)
  // =========================================================================

  app.get('/api/v1/health', (_req: Request, res: Response) => {
    const config = readServerGatewayConfig();
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      service: 'definite-weight-station-gateway',
      inboundArmed: config.inboundConfigured && config.inboundMeetsMinLength,
      serverTime: new Date().toISOString(),
    });
  });

  app.post('/api/v1/stations/register', requireStationAuth, (req: Request, res: Response) => {
    const result = store.registerStation(req.body);
    res.status(result.httpStatus).json(result.body);
  });

  app.post('/api/v1/stations/heartbeat', requireStationAuth, (req: Request, res: Response) => {
    const result = store.recordHeartbeat(req.body);
    res.status(result.httpStatus).json(result.body);
  });

  app.post('/api/v1/stations/measurements', requireStationAuth, (req: Request, res: Response) => {
    const headerKey =
      typeof req.headers['x-idempotency-key'] === 'string'
        ? req.headers['x-idempotency-key']
        : undefined;
    const result = store.ingestMeasurement(req.body, headerKey, 'inbound_hardware');
    let persistenceStatus = result.persistenceStatus;
    if (!persistenceStatus) {
      if (result.httpStatus === 409 || result.outcome === 'Duplicate') {
        persistenceStatus = 'duplicate';
      } else if (result.httpStatus === 403) {
        persistenceStatus = 'unscoped_rejected';
      } else if (result.outcome === 'Accepted') {
        if (!telemetryQueue) {
          persistenceStatus = 'disabled';
        } else {
          const stationId =
            typeof req.body?.stationId === 'string' ? req.body.stationId.trim() : '';
          const resolvedOrg =
            result.organisationId ||
            store.getTrustedStation(stationId)?.organisationId ||
            store.getStationOrganisationId(stationId) ||
            (options.telemetryOrganisationId || '').trim();
          persistenceStatus = resolvedOrg ? 'queued' : 'unscoped_rejected';
        }
      }
    }
    res.status(result.httpStatus).json({ ...result, persistenceStatus });
  });

  app.post(
    '/api/v1/stations/measurements/batch',
    requireStationAuth,
    (req: Request, res: Response) => {
      const result = store.ingestBatch(req.body, 'inbound_hardware');
      res.status(result.httpStatus).json(result.body);
    }
  );

  app.post('/api/v1/stations/diagnostics', requireStationAuth, (req: Request, res: Response) => {
    const result = store.recordDiagnostics(req.body);
    res.status(result.httpStatus).json(result.body);
  });

  app.get('/api/v1/stations/configuration', requireStationAuth, (req: Request, res: Response) => {
    const stationId = typeof req.query.stationId === 'string' ? req.query.stationId : '';
    if (!stationId.trim()) {
      res.status(400).json({ error: 'stationId query parameter is required.' });
      return;
    }
    res.json(store.getStationConfiguration(stationId));
  });

  // =========================================================================
  // Stage 2: Central Storage Status & Protected Workspace Snapshot APIs
  // (Fail-closed 503 when Supabase is unconfigured; 401/403/409 enforced server-side)
  // =========================================================================

  // =========================================================================
  // Supabase Auth Session Proxy (HttpOnly cookies; zero tokens in localStorage)
  // =========================================================================

  app.post('/api/auth/login', requireSameOrigin, async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const config = getSupabaseConfig();
    if (!config.configured) {
      res.status(503).json({
        error: 'Supabase authentication is not configured on the server. Configure SUPABASE_URL and SUPABASE_ANON_KEY.',
      });
      return;
    }
    const rate = authLimiter.allow(getClientIp(req));
    if (!rate.allowed) {
      res.setHeader('Retry-After', String(rate.retryAfterSec));
      res.status(429).json({ error: 'Too many sign-in attempts. Please wait and retry.' });
      return;
    }
    const email = typeof req.body?.email === 'string' ? req.body.email.trim() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (!email || !password) {
      res.status(400).json({ error: 'Email and password are required.' });
      return;
    }
    const result = await signInImpl(email, password, config);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    setSessionCookies(
      res,
      result.session.accessToken,
      result.session.refreshToken,
      result.session.expiresIn
    );
    const backend = getWorkspaceBackend(config);
    const organisations = backend.listMemberships
      ? await backend.listMemberships(result.session.user.id, result.session.accessToken)
      : [];
    res.json({
      authenticated: true,
      user: result.session.user,
      organisations,
    });
  });

  app.post('/api/auth/refresh', requireSameOrigin, async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const config = getSupabaseConfig();
    if (!config.configured) {
      res.status(503).json({ error: 'Supabase authentication is not configured.' });
      return;
    }
    const cookies = parseCookieHeader(
      typeof req.headers.cookie === 'string' ? req.headers.cookie : undefined
    );
    const refreshToken = cookies[REFRESH_COOKIE_NAME];
    if (!refreshToken) {
      res.status(401).json({ error: 'No refresh session cookie present.' });
      return;
    }
    const result = await refreshImpl(refreshToken, config);
    if (!result.ok) {
      clearSessionCookies(res);
      res.status(result.status).json({ error: result.error });
      return;
    }
    setSessionCookies(
      res,
      result.session.accessToken,
      result.session.refreshToken,
      result.session.expiresIn
    );
    res.json({ authenticated: true, user: result.session.user });
  });

  app.post('/api/auth/logout', requireSameOrigin, async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const config = getSupabaseConfig();
    const authHeader = resolveAuthHeader(req);
    const bearer =
      authHeader && authHeader.toLowerCase().startsWith('bearer ')
        ? authHeader.slice(7).trim()
        : '';
    let revokedOnProvider = false;
    if (config.configured && bearer) {
      const revoked = await revokeImpl(bearer, config);
      revokedOnProvider = revoked.ok;
    }
    clearSessionCookies(res);
    res.json({ authenticated: false, loggedOut: true, revokedOnProvider });
  });

  app.get('/api/auth/session', async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const config = getSupabaseConfig();
    if (!config.configured) {
      res.json({ configured: false, authenticated: false, user: null, organisations: [] });
      return;
    }

    const hasExplicitBearer =
      typeof req.headers.authorization === 'string' && req.headers.authorization.trim().length > 0;
    const authHeader = resolveAuthHeader(req);
    let authResult = authHeader ? await verifyToken(authHeader, config) : null;

    if ((!authResult || (!authResult.ok && authResult.status === 401)) && !hasExplicitBearer) {
      const cookies = parseCookieHeader(
        typeof req.headers.cookie === 'string' ? req.headers.cookie : undefined
      );
      const refreshToken = cookies[REFRESH_COOKIE_NAME];
      if (refreshToken) {
        const refreshed = await refreshImpl(refreshToken, config);
        if (refreshed.ok) {
          setSessionCookies(
            res,
            refreshed.session.accessToken,
            refreshed.session.refreshToken,
            refreshed.session.expiresIn
          );
          authResult = {
            ok: true,
            user: refreshed.session.user,
            token: refreshed.session.accessToken,
          };
        } else {
          clearSessionCookies(res);
          res.json({ configured: true, authenticated: false, user: null, organisations: [] });
          return;
        }
      }
    }

    if (!authResult || !authResult.ok) {
      res.json({ configured: true, authenticated: false, user: null, organisations: [] });
      return;
    }
    const backend = getWorkspaceBackend(config);
    const organisations = backend.listMemberships
      ? await backend.listMemberships(authResult.user.id, authResult.token)
      : [];
    res.json({
      configured: true,
      authenticated: true,
      user: authResult.user,
      organisations,
    });
  });

  app.get('/api/organisations', async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const config = getSupabaseConfig();
    if (!config.configured) {
      res.status(503).json({ error: 'Central database (Supabase) is not configured.' });
      return;
    }
    const authResult = await verifyToken(resolveAuthHeader(req), config);
    if (!authResult.ok) {
      res.status(authResult.status).json({ error: authResult.error });
      return;
    }
    const backend = getWorkspaceBackend(config);
    const organisations = backend.listMemberships
      ? await backend.listMemberships(authResult.user.id, authResult.token)
      : [];
    res.json({ organisations });
  });

  app.get('/api/storage/status', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(buildStorageStatusReport(getSupabaseConfig()));
  });

  const requireWorkspaceMember = async (
    req: Request,
    res: Response,
    requiredPermission: 'canReadWorkspace' | 'canWriteWorkspace' | 'canMigrateWorkspace'
  ) => {
    const config = getSupabaseConfig();
    if (!config.configured) {
      res.status(503).json({
        error:
          'Central database (Supabase) is not configured on the server. Configure SUPABASE_URL and SUPABASE_ANON_KEY in Secrets.',
      });
      return null;
    }

    if (config.stagingGuardrailOk === false && config.stagingGuardrailError) {
      res.status(503).json({ error: config.stagingGuardrailError });
      return null;
    }

    const rate = workspaceLimiter.allow(getClientIp(req));
    if (!rate.allowed) {
      res.setHeader('Retry-After', String(rate.retryAfterSec));
      res.status(429).json({ error: 'Workspace API rate limit exceeded.' });
      return null;
    }

    const authHeader = resolveAuthHeader(req);
    const authResult = await verifyToken(authHeader, config);
    if (!authResult.ok) {
      res.status(authResult.status).json({ error: authResult.error });
      return null;
    }

    const organisationId =
      typeof req.query.organisationId === 'string'
        ? req.query.organisationId.trim()
        : typeof req.body?.organisationId === 'string'
        ? req.body.organisationId.trim()
        : '';
    if (!organisationId) {
      res.status(400).json({ error: 'organisationId is required.' });
      return null;
    }

    const backend = getWorkspaceBackend(config);
    const membership = await backend.getMembership(authResult.user.id, organisationId, authResult.token);
    if (!membership || membership.status !== 'active') {
      res.status(403).json({ error: 'Access denied: user is not an active member of this organisation.' });
      return null;
    }

    const perms = ROLE_PERMISSIONS_SERVER[membership.role];
    if (!perms || !perms[requiredPermission]) {
      res.status(403).json({
        error: `Access denied: role '${membership.role}' does not have permission for this action.`,
      });
      return null;
    }

    return { backend, user: authResult.user, token: authResult.token, membership, organisationId };
  };

  app.get('/api/workspace', async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const ctx = await requireWorkspaceMember(req, res, 'canReadWorkspace');
    if (!ctx) return;
    try {
      const snapshot = await ctx.backend.getSnapshot(ctx.organisationId, ctx.token);
      res.json({
        organisationId: ctx.organisationId,
        role: ctx.membership.role,
        snapshot,
      });
    } catch {
      res.status(502).json({ error: 'Failed to retrieve workspace snapshot from database.' });
    }
  });

  app.get('/api/workspace/revision', async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const ctx = await requireWorkspaceMember(req, res, 'canReadWorkspace');
    if (!ctx) return;
    try {
      const revision = await ctx.backend.getRevision(ctx.organisationId, ctx.token);
      res.json({ organisationId: ctx.organisationId, revision });
    } catch {
      res.status(502).json({ error: 'Failed to retrieve workspace revision.' });
    }
  });

  app.put(
    '/api/workspace',
    requireSameOrigin,
    async (req: Request, res: Response) => {
      res.setHeader('Cache-Control', 'no-store');
      const ctx = await requireWorkspaceMember(req, res, 'canWriteWorkspace');
      if (!ctx) return;

      const expectedRevision = req.body?.expectedRevision;
      const schemaVersion = req.body?.schemaVersion;
      const payload = req.body?.payload;

      if (!Number.isInteger(expectedRevision) || expectedRevision < 0) {
        res.status(400).json({ error: 'expectedRevision must be a non-negative integer.' });
        return;
      }
      if (!Number.isInteger(schemaVersion) || schemaVersion < 1) {
        res.status(400).json({ error: 'schemaVersion must be a positive integer.' });
        return;
      }
      if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
        res.status(400).json({ error: 'payload must be a JSON workspace object.' });
        return;
      }

      // Reject client-supplied actor/role spoofing (server always derives identity from verified session)
      const spoofedUpdatedBy =
        typeof req.body?.updatedBy === 'string' ? req.body.updatedBy.trim() : '';
      const spoofedActorId =
        typeof req.body?.actorId === 'string' ? req.body.actorId.trim() : '';
      const spoofedRole =
        typeof req.body?.role === 'string' ? req.body.role.trim() : '';
      if (
        (spoofedUpdatedBy && spoofedUpdatedBy !== ctx.user.id) ||
        (spoofedActorId && spoofedActorId !== ctx.user.id) ||
        (spoofedRole && spoofedRole !== ctx.membership.role)
      ) {
        res.status(403).json({
          error: 'Access denied: client-supplied actor identity or role does not match verified session.',
        });
        return;
      }

      try {
        // Section-level RBAC + cross-org payload check before writing snapshot
        const existing = await ctx.backend.getSnapshot(ctx.organisationId, ctx.token);
        const rbacCheck = validateWorkspaceWritePermissions(
          ctx.membership.role,
          existing?.payload ?? null,
          payload,
          ctx.organisationId
        );
        if (!rbacCheck.allowed) {
          res.status(403).json({
            error: rbacCheck.error,
            forbiddenSections: rbacCheck.forbiddenSections,
          });
          return;
        }

        // Validate optional explicit auditContext (rejecting spoofing or unlinked corrections)
        const rawAuditContext = req.body?.auditContext as
          | {
              organisationId?: string;
              actorId?: string | null;
              actorRole?: string | null;
              action?: string;
              entityType?: string;
              entityId?: string;
              correctionOfEventId?: string | null;
              correctionReason?: string | null;
              summary?: string;
              previousValue?: string | null;
              newValue?: string | null;
              surveyId?: string | null;
              metadata?: Record<string, unknown>;
            }
          | undefined;

        let derivedAuditEvents: DerivedAuditEventInput[] = [];
        if (rawAuditContext && typeof rawAuditContext === 'object') {
          const checkedCtx = validateAuditEventAppend(
            ctx.user.id,
            ctx.membership.role,
            ctx.organisationId,
            {
              organisationId: rawAuditContext.organisationId || ctx.organisationId,
              actorId: rawAuditContext.actorId ?? ctx.user.id,
              actorRole: rawAuditContext.actorRole ?? ctx.membership.role,
              action: rawAuditContext.action || '',
              entityType: rawAuditContext.entityType || '',
              entityId: rawAuditContext.entityId || '',
              correctionOfEventId: rawAuditContext.correctionOfEventId,
              correctionReason: rawAuditContext.correctionReason,
              metadata: rawAuditContext.metadata,
            }
          );
          if (!checkedCtx.ok) {
            res.status(checkedCtx.status).json({ error: checkedCtx.error });
            return;
          }
          if (/\bapprov/i.test(checkedCtx.event.action)) {
            res.status(403).json({
              error:
                'Fabricated approval audit actions are prohibited. Survey approvals must originate from an authorised survey approval status transition.',
            });
            return;
          }
          derivedAuditEvents = [
            {
              id: `AUD-SRV-${Date.now().toString(36).toUpperCase()}-${Math.random()
                .toString(36)
                .slice(2, 7)
                .toUpperCase()}`,
              action: checkedCtx.event.action,
              entityType: checkedCtx.event.entityType,
              entityId: checkedCtx.event.entityId,
              surveyId:
                typeof rawAuditContext.surveyId === 'string' ? rawAuditContext.surveyId : null,
              summary:
                (typeof rawAuditContext.summary === 'string' && rawAuditContext.summary.trim()) ||
                `${checkedCtx.event.action} on ${checkedCtx.event.entityId}`,
              previousValue:
                typeof rawAuditContext.previousValue === 'string'
                  ? rawAuditContext.previousValue
                  : null,
              newValue:
                typeof rawAuditContext.newValue === 'string' ? rawAuditContext.newValue : null,
              correctionOfEventId: checkedCtx.event.correctionOfEventId,
              correctionReason: checkedCtx.event.correctionReason,
              metadata: checkedCtx.event.metadata,
            },
          ];
        } else {
          let existingAuditEvents: AuthoritativeAuditEvent[] = [];
          if (ctx.backend.listAuditEvents) {
            const page = await ctx.backend.listAuditEvents(ctx.organisationId, {
              page: 1,
              pageSize: 50,
              userToken: ctx.token,
            });
            existingAuditEvents = page.events;
          }
          derivedAuditEvents = deriveAuditEventsFromWorkspaceDiff({
            organisationId: ctx.organisationId,
            existingPayload: existing?.payload ?? null,
            nextPayload: payload,
            existingAuditEvents,
            actorRole: ctx.membership.role,
          });
        }

        const result = ctx.backend.saveWorkspaceWithAudit
          ? await ctx.backend.saveWorkspaceWithAudit({
              organisationId: ctx.organisationId,
              expectedRevision,
              payload,
              schemaVersion,
              updatedBy: ctx.user.id,
              actorRole: ctx.membership.role,
              auditEvents: derivedAuditEvents,
              userToken: ctx.token,
            })
          : await ctx.backend.saveSnapshotOptimistic({
              organisationId: ctx.organisationId,
              expectedRevision,
              payload,
              schemaVersion,
              updatedBy: ctx.user.id,
              userToken: ctx.token,
            });
        if (!result.applied) {
          res.status(409).json({
            error: result.conflictMessage || 'Workspace revision conflict.',
            currentRevision: result.currentRevision,
            submittedRevision: expectedRevision,
          });
          return;
        }
        res.json({
          ok: true,
          revision: result.currentRevision,
          organisationId: ctx.organisationId,
          recordedAuditCount:
            'recordedAuditCount' in result ? result.recordedAuditCount ?? derivedAuditEvents.length : 0,
        });
      } catch {
        res.status(502).json({ error: 'Failed to save workspace snapshot to database.' });
      }
    }
  );

  // =========================================================================
  // Authoritative Organisation-Scoped Audit Ledger Endpoints
  // =========================================================================
  app.get('/api/audit-events', async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const ctx = await requireWorkspaceMember(req, res, 'canReadWorkspace');
    if (!ctx) return;
    if (!ctx.backend.listAuditEvents) {
      res.status(501).json({ error: 'Authoritative audit ledger is not supported by active backend.' });
      return;
    }
    const page = Number(req.query.page ?? 1);
    const pageSize = Number(req.query.pageSize ?? 25);
    const surveyId =
      typeof req.query.surveyId === 'string' && req.query.surveyId.trim()
        ? req.query.surveyId.trim()
        : null;
    try {
      const result = await ctx.backend.listAuditEvents(ctx.organisationId, {
        page: Number.isFinite(page) ? page : 1,
        pageSize: Number.isFinite(pageSize) ? pageSize : 25,
        surveyId,
        userToken: ctx.token,
      });
      res.json(result);
    } catch {
      res.status(502).json({ error: 'Failed to query authoritative audit ledger.' });
    }
  });

  app.post(
    '/api/audit-events/migrate-legacy',
    requireSameOrigin,
    async (req: Request, res: Response) => {
      res.setHeader('Cache-Control', 'no-store');
      const ctx = await requireWorkspaceMember(req, res, 'canMigrateWorkspace');
      if (!ctx) return;
      if (!ctx.backend.migrateLegacyAuditEvents) {
        res.status(501).json({ error: 'Legacy audit migration is not supported by active backend.' });
        return;
      }
      try {
        const result = await ctx.backend.migrateLegacyAuditEvents(
          ctx.organisationId,
          ctx.user.id,
          ctx.token
        );
        res.json(result);
      } catch {
        res.status(502).json({ error: 'Failed to migrate embedded legacy audit history.' });
      }
    }
  );

  // Direct client insertion, update, or deletion of authoritative audit records is strictly blocked across ALL roles.
  app.post('/api/audit-events', requireSameOrigin, async (req: Request, res: Response) => {
    const config = getSupabaseConfig();
    if (!config.configured) {
      res.status(503).json({ error: 'Central database (Supabase) is not configured.' });
      return;
    }
    const authResult = await verifyToken(resolveAuthHeader(req), config);
    if (!authResult.ok) {
      res.status(authResult.status).json({ error: authResult.error });
      return;
    }
    res.status(403).json({
      error:
        'Direct client audit event insertion is prohibited. Audit events are derived and committed transactionally by validated server operations.',
    });
  });

  app.put('/api/audit-events/:id', requireSameOrigin, async (req: Request, res: Response) => {
    const config = getSupabaseConfig();
    if (!config.configured) {
      res.status(503).json({ error: 'Central database (Supabase) is not configured.' });
      return;
    }
    const authResult = await verifyToken(resolveAuthHeader(req), config);
    if (!authResult.ok) {
      res.status(authResult.status).json({ error: authResult.error });
      return;
    }
    res.status(403).json({
      error: 'Audit ledger is strictly append-only: UPDATE prohibited across all roles.',
    });
  });

  app.patch('/api/audit-events/:id', requireSameOrigin, async (req: Request, res: Response) => {
    const config = getSupabaseConfig();
    if (!config.configured) {
      res.status(503).json({ error: 'Central database (Supabase) is not configured.' });
      return;
    }
    const authResult = await verifyToken(resolveAuthHeader(req), config);
    if (!authResult.ok) {
      res.status(authResult.status).json({ error: authResult.error });
      return;
    }
    res.status(403).json({
      error: 'Audit ledger is strictly append-only: PATCH prohibited across all roles.',
    });
  });

  app.delete('/api/audit-events/:id', requireSameOrigin, async (req: Request, res: Response) => {
    const config = getSupabaseConfig();
    if (!config.configured) {
      res.status(503).json({ error: 'Central database (Supabase) is not configured.' });
      return;
    }
    const authResult = await verifyToken(resolveAuthHeader(req), config);
    if (!authResult.ok) {
      res.status(authResult.status).json({ error: authResult.error });
      return;
    }
    res.status(403).json({
      error: 'Audit ledger is strictly append-only: DELETE prohibited across all roles.',
    });
  });

  app.post(
    '/api/workspace/migrate',
    requireSameOrigin,
    async (req: Request, res: Response) => {
      res.setHeader('Cache-Control', 'no-store');
      const ctx = await requireWorkspaceMember(req, res, 'canMigrateWorkspace');
      if (!ctx) return;

      const sourceSchemaVersion = Number(req.body?.sourceSchemaVersion ?? 1);
      const destinationSchemaVersion = Number(req.body?.destinationSchemaVersion ?? 2);
      const allowOverwriteExisting = Boolean(req.body?.allowOverwriteExisting);
      const payload = req.body?.payload;

      if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
        res.status(400).json({ error: 'payload must be a JSON workspace object.' });
        return;
      }

      try {
        const result = await ctx.backend.migrateWorkspace({
          organisationId: ctx.organisationId,
          sourceSchemaVersion: Number.isInteger(sourceSchemaVersion) ? sourceSchemaVersion : 1,
          destinationSchemaVersion: Number.isInteger(destinationSchemaVersion)
            ? destinationSchemaVersion
            : 2,
          payload,
          migratedBy: ctx.user.id,
          allowOverwriteExisting,
          userToken: ctx.token,
        });
        if (result.status === 'conflict') {
          res.status(409).json(result);
          return;
        }
        res.status(result.status === 'completed' ? 201 : 200).json(result);
      } catch {
        res.status(502).json({ error: 'Database migration failed. Local workspace preserved.' });
      }
    }
  );

  // =========================================================================
  // Restricted Server-Only Normalized Parity Verification Endpoint
  // (Requires authenticated HttpOnly/Bearer session + active Admin / Survey Manager)
  // =========================================================================
  app.post(
    '/api/admin/workspaces/verify-normalized-parity',
    requireSameOrigin,
    async (req: Request, res: Response) => {
      res.setHeader('Cache-Control', 'no-store');
      const ctx = await requireWorkspaceMember(req, res, 'canMigrateWorkspace');
      if (!ctx) return;

      if (ctx.membership.role !== 'Administrator' && ctx.membership.role !== 'Survey Manager') {
        res.status(403).json({
          error: `Access denied: role '${ctx.membership.role}' is not authorised for parity verification.`,
        });
        return;
      }

      // Reject any client attempt to spoof requesterId, userId, actorId, or role in request body
      const bodyRequester =
        typeof req.body?.requesterId === 'string'
          ? req.body.requesterId.trim()
          : typeof req.body?.userId === 'string'
          ? req.body.userId.trim()
          : typeof req.body?.actorId === 'string'
          ? req.body.actorId.trim()
          : '';
      const bodyRole = typeof req.body?.role === 'string' ? req.body.role.trim() : '';
      if ((bodyRequester && bodyRequester !== ctx.user.id) || (bodyRole && bodyRole !== ctx.membership.role)) {
        res.status(403).json({
          error: 'Access denied: requester identity and role are bound strictly to verified session.',
        });
        return;
      }

      if (!ctx.backend.verifyNormalizedParity) {
        res.status(501).json({
          error: 'Normalized parity verification is not supported by active backend.',
        });
        return;
      }

      try {
        const report = await ctx.backend.verifyNormalizedParity(ctx.organisationId, ctx.user.id);
        res.json(report);
      } catch {
        res.status(502).json({ error: 'Normalized parity verification failed.' });
      }
    }
  );

  // Return JSON 404 for unknown API paths instead of SPA HTML
  app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  // Safe JSON error handler (handles malformed/oversized JSON payloads without leaking stack traces)
  app.use((err: unknown, req: Request, res: Response, next: NextFunction) => {
    const errObj = err as { type?: string; status?: number };
    if (errObj?.type === 'entity.too.large' || errObj?.status === 413) {
      res.status(413).json({ error: 'Request payload exceeds allowed size limit.' });
      return;
    }
    if (err instanceof SyntaxError && 'body' in err) {
      res.status(400).json({ error: 'Malformed JSON request body.' });
      return;
    }
    if (req.path.startsWith('/api')) {
      res.status(500).json({ error: 'Internal server error.' });
      return;
    }
    next(err);
  });

  return { app, store };
}

async function startServer() {
  const envCheck = validateStartupEnvironment(process.env);
  for (const warn of envCheck.warnings) {
    console.warn(`[startup warning] ${warn}`);
  }
  for (const err of envCheck.errors) {
    console.error(`[startup config error] ${err}`);
  }

  const supabaseConfig = readSupabaseServerConfig(process.env);
  const telemetryOrgId = (process.env.TELEMETRY_ORGANISATION_ID || '').trim();
  const parsedRegistry = parseStationRegistryEnv(process.env.SMART_STATION_REGISTRY_JSON);
  const registryOrgIds = Array.from(new Set(parsedRegistry.map((r) => r.organisationId)));
  const allRestoreOrgIds = Array.from(
    new Set([telemetryOrgId, ...registryOrgIds].filter(Boolean))
  );
  const telemetryBackend =
    supabaseConfig.configured &&
    supabaseConfig.serviceRoleKeyConfigured &&
    allRestoreOrgIds.length > 0
      ? new SupabasePostgrestWorkspaceBackend(supabaseConfig)
      : null;

  const { app, store } = createServerApp(
    telemetryBackend
      ? {
          telemetryOrganisationId: telemetryOrgId,
          stationRegistry: parsedRegistry,
          onTelemetryPersist: (record) => telemetryBackend.persistTelemetryEvent(record),
        }
      : { stationRegistry: parsedRegistry }
  );

  // Restore persisted telemetry events after server restart across all configured organisations
  if (telemetryBackend && allRestoreOrgIds.length > 0) {
    for (const orgId of allRestoreOrgIds) {
      try {
        const restored = await telemetryBackend.loadTelemetryEvents(orgId, 0);
        let count = 0;
        for (const rec of restored) {
          if (
            store.restorePersistedEvent({
              seq: rec.seq,
              kind: rec.eventType,
              stationId: rec.stationId,
              organisationId: rec.organisationId,
              idempotencyKey: rec.idempotencyKey,
              payload: rec.payload,
              receivedAt: rec.receivedAt,
            })
          ) {
            count += 1;
          }
        }
        if (count > 0) {
          console.log(`[startup] Restored ${count} persisted telemetry event(s) for ${orgId}.`);
        }
      } catch (err) {
        console.warn(
          `[startup warning] Failed to restore persisted telemetry events for ${orgId}: ${err instanceof Error ? err.message : 'Unknown error'}`
        );
      }
    }
  }
  const isProd = process.env.NODE_ENV === 'production';
  const port = Number(process.env.PORT) || 3000;

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const candidateDistDirs = [
      path.resolve(__dirname, 'dist'),
      path.resolve(__dirname, '../dist'),
      path.resolve(process.cwd(), 'dist'),
    ];
    const distDir =
      candidateDistDirs.find((dir) => fs.existsSync(path.join(dir, 'index.html'))) ||
      path.resolve(process.cwd(), 'dist');
    const indexHtml = path.join(distDir, 'index.html');
    app.use(express.static(distDir, { index: false }));
    app.get('*', (_req: Request, res: Response) => {
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
        return;
      }
      res.status(503).send('Application build missing. Run npm run build.');
    });
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(
      `Definite Weight server listening on http://0.0.0.0:${port} (${isProd ? 'production' : 'development'})`
    );
  });
}

const isMainModule =
  Boolean(process.argv[1]) && path.resolve(process.argv[1]) === path.resolve(__filename);

if (isMainModule) {
  startServer().catch((err) => {
    console.error('Failed to start server:', err instanceof Error ? err.message : 'Unknown error');
    process.exit(1);
  });
}
