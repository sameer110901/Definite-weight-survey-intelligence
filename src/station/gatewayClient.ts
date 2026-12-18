import type {
  GatewayTelemetryEvent,
  ServerReadinessReport,
  UpstreamPullResult,
} from '../types/domain';

export async function fetchServerReadiness(): Promise<ServerReadinessReport> {
  const res = await fetch('/api/stations/readiness', {
    method: 'GET',
    headers: { Accept: 'application/json' },
    cache: 'no-store',
  });
  if (!res.ok) {
    throw new Error(`Readiness check failed (HTTP ${res.status}).`);
  }
  return (await res.json()) as ServerReadinessReport;
}

export async function verifyServerEndpoints(): Promise<ServerReadinessReport> {
  const res = await fetch('/api/stations/verify', {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    body: '{}',
    cache: 'no-store',
  });
  if (!res.ok) {
    let detail = `HTTP ${res.status}`;
    try {
      const body = (await res.json()) as { error?: string };
      if (body.error) detail = body.error;
    } catch {
      // ignore non-JSON error body
    }
    throw new Error(`Endpoint verification failed: ${detail}`);
  }
  return (await res.json()) as ServerReadinessReport;
}

export async function fetchGatewayEvents(sinceSeq: number): Promise<{
  events: GatewayTelemetryEvent[];
  latestSeq: number;
  serverTime: string;
}> {
  const safeSince = Number.isFinite(sinceSeq) && sinceSeq > 0 ? Math.floor(sinceSeq) : 0;
  const res = await fetch(`/api/stations/events?since=${safeSince}`, {
    method: 'GET',
    headers: { Accept: 'application/json' },
    cache: 'no-store',
  });
  if (!res.ok) {
    throw new Error(`Failed to fetch gateway events (HTTP ${res.status}).`);
  }
  return (await res.json()) as {
    events: GatewayTelemetryEvent[];
    latestSeq: number;
    serverTime: string;
  };
}

export async function pullUpstreamStationTelemetry(): Promise<UpstreamPullResult> {
  const res = await fetch('/api/stations/pull-upstream', {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    body: '{}',
    cache: 'no-store',
  });
  const body = (await res.json()) as UpstreamPullResult & { error?: string };
  if (!res.ok) {
    throw new Error(body.message || body.error || `Upstream pull failed (HTTP ${res.status}).`);
  }
  return body;
}

export function createGatewayEventSource(sinceSeq: number): EventSource | null {
  if (typeof window === 'undefined' || typeof EventSource !== 'function') {
    return null;
  }
  const safeSince = Number.isFinite(sinceSeq) && sinceSeq > 0 ? Math.floor(sinceSeq) : 0;
  return new EventSource(`/api/stations/stream?since=${safeSince}`);
}
