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

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export function createServerApp(options: { store?: StationGatewayStore } = {}) {
  const app = express();
  const store = options.store || new StationGatewayStore();
  const probeLimiter = new FixedWindowRateLimiter(20, 60_000);
  const ingestLimiter = new FixedWindowRateLimiter(240, 60_000);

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
  // Browser-facing Gateway Readiness, Verification & Live Telemetry Stream
  // (Never exposes secrets; returns structured non-secret configuration state)
  // =========================================================================

  app.get('/api/stations/readiness', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const config = readServerGatewayConfig();
    res.json(store.buildReadinessReport(config));
  });

  app.post('/api/stations/verify', requireSameOrigin, async (req: Request, res: Response) => {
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
  });

  app.get('/api/stations/events', (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const sinceParam = typeof req.query.since === 'string' ? Number(req.query.since) : 0;
    const events = store.getEventsSince(sinceParam);
    const config = readServerGatewayConfig();
    res.json({
      events,
      latestSeq: store.buildReadinessReport(config).latestEventSeq,
      serverTime: new Date().toISOString(),
    });
  });

  app.get('/api/stations/stream', (req: Request, res: Response) => {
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
  });

  app.post(
    '/api/stations/pull-upstream',
    requireSameOrigin,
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
  const { app } = createServerApp();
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
    const distDir = path.resolve(__dirname, 'dist');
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
    console.log(`Definite Weight server listening on http://0.0.0.0:${port}`);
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
