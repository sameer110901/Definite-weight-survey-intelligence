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
  probeUpstreamEndpoint,
  pullUpstreamTelemetry,
  readServerGatewayConfig,
  StationGatewayStore,
  verifyStationAuthToken,
} from './src/server/stationGateway.ts';
import {
  buildStorageStatusReport,
  readSupabaseServerConfig,
  ROLE_PERMISSIONS_SERVER,
  SupabasePostgrestWorkspaceBackend,
  validateStartupEnvironment,
  verifySupabaseAccessToken,
  type SupabaseServerConfig,
  type TelemetryPersistenceRecord,
  type VerifiedAuthUser,
  type WorkspaceRepositoryBackend,
} from './src/server/supabaseWorkspace.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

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
    onTelemetryPersist?: (record: TelemetryPersistenceRecord) => Promise<unknown>;
  } = {}
) {
  const app = express();
  const store = options.store || new StationGatewayStore();
  const probeLimiter = new FixedWindowRateLimiter(20, 60_000);
  const ingestLimiter = new FixedWindowRateLimiter(240, 60_000);
  const workspaceLimiter = new FixedWindowRateLimiter(60, 60_000);

  if (options.onTelemetryPersist && options.telemetryOrganisationId) {
    const orgId = options.telemetryOrganisationId;
    const persistFn = options.onTelemetryPersist;
    store.subscribe((event) => {
      const payload = event.payload || {};
      const idempotencyKey =
        typeof payload.idempotencyKey === 'string' && payload.idempotencyKey.trim()
          ? payload.idempotencyKey.trim()
          : null;
      const recordedAt =
        typeof payload.capturedAt === 'string' && payload.capturedAt.trim()
          ? payload.capturedAt.trim()
          : event.receivedAt;
      void persistFn({
        organisationId: orgId,
        stationId: event.stationId,
        eventType: event.kind,
        seq: event.seq,
        idempotencyKey,
        payload,
        recordedAt,
        receivedAt: event.receivedAt,
      }).catch((err) => {
        console.error(
          'Telemetry persistence error:',
          err instanceof Error ? err.message : 'Unknown error'
        );
      });
    });
  }

  const getSupabaseConfig = () => options.supabaseConfigOverride || readSupabaseServerConfig();
  const getWorkspaceBackend = (config: SupabaseServerConfig): WorkspaceRepositoryBackend =>
    options.workspaceBackend || new SupabasePostgrestWorkspaceBackend(config);
  const verifyToken = (authHeader: string | undefined, config: SupabaseServerConfig) =>
    options.verifyTokenOverride
      ? options.verifyTokenOverride(authHeader, config)
      : verifySupabaseAccessToken(authHeader, config);

  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  // Security headers compatible with iframe hosting (no X-Frame-Options)
  app.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    next();
  });

  app.use(express.json({ limit: '256kb' }));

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
    const config = readServerGatewayConfig();
    if (!config.inboundConfigured || !config.inboundMeetsMinLength) {
      res.status(503).json({
        error:
          'Smart Station inbound ingestion credentials are not configured on the server. Set SMART_STATION_INGEST_API_KEY in Secrets.',
      });
      return;
    }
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
      uptimeSec: Math.floor(process.uptime()),
      storageMode: supabaseConfig.configured ? 'supabase_configured' : 'demo_only',
      inboundGatewayArmed: gatewayConfig.inboundConfigured && gatewayConfig.inboundMeetsMinLength,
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
    const authHeader =
      typeof req.headers.authorization === 'string' ? req.headers.authorization : undefined;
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
    next();
  };

  app.get('/api/stations/readiness', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const config = readServerGatewayConfig();
    res.json(store.buildReadinessReport(config));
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
      const events = store.getEventsSince(sinceParam);
      const config = readServerGatewayConfig();
      res.json({
        events,
        latestSeq: store.buildReadinessReport(config).latestEventSeq,
        serverTime: new Date().toISOString(),
      });
    }
  );

  app.get(
    '/api/stations/stream',
    requireStationAuthIfConfigured,
    (req: Request, res: Response) => {
      const config = readServerGatewayConfig();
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
          serverTime: new Date().toISOString(),
        })}\n\n`
      );

      for (const backlog of store.getEventsSince(sinceParam)) {
        res.write(`id: ${backlog.seq}\nevent: telemetry\ndata: ${JSON.stringify(backlog)}\n\n`);
      }

      const unsubscribe = store.subscribe((event) => {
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
    res.status(result.httpStatus).json(result);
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

    const rate = workspaceLimiter.allow(getClientIp(req));
    if (!rate.allowed) {
      res.setHeader('Retry-After', String(rate.retryAfterSec));
      res.status(429).json({ error: 'Workspace API rate limit exceeded.' });
      return null;
    }

    const authHeader =
      typeof req.headers.authorization === 'string' ? req.headers.authorization : undefined;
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
    express.json({ limit: '2mb' }),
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

      try {
        const result = await ctx.backend.saveSnapshotOptimistic({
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
        res.json({ ok: true, revision: result.currentRevision, organisationId: ctx.organisationId });
      } catch {
        res.status(502).json({ error: 'Failed to save workspace snapshot to database.' });
      }
    }
  );

  app.post(
    '/api/workspace/migrate',
    requireSameOrigin,
    express.json({ limit: '2mb' }),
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

  // Return JSON 404 for unknown API paths instead of SPA HTML
  app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  // Safe JSON error handler (handles malformed JSON payloads without leaking stack traces)
  app.use((err: unknown, req: Request, res: Response, next: NextFunction) => {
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
  const telemetryBackend =
    supabaseConfig.configured && supabaseConfig.serviceRoleKeyConfigured && telemetryOrgId
      ? new SupabasePostgrestWorkspaceBackend(supabaseConfig)
      : null;

  const { app } = createServerApp(
    telemetryBackend
      ? {
          telemetryOrganisationId: telemetryOrgId,
          onTelemetryPersist: (record) => telemetryBackend.persistTelemetryEvent(record),
        }
      : {}
  );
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
