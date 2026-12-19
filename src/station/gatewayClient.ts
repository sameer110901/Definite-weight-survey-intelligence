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

export async function verifyServerEndpoints(organisationId?: string | null): Promise<ServerReadinessReport> {
  const res = await fetch('/api/stations/verify', {
    method: 'POST',
    credentials: 'include',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(organisationId ? { organisationId } : {}),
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

export async function fetchGatewayEvents(
  sinceSeq: number,
  organisationId?: string | null
): Promise<{
  events: GatewayTelemetryEvent[];
  latestSeq: number;
  serverTime: string;
}> {
  const safeSince = Number.isFinite(sinceSeq) && sinceSeq > 0 ? Math.floor(sinceSeq) : 0;
  const qs = new URLSearchParams({ since: String(safeSince) });
  if (organisationId) qs.set('organisationId', organisationId);
  const res = await fetch(`/api/stations/events?${qs.toString()}`, {
    method: 'GET',
    credentials: 'include',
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

export async function pullUpstreamStationTelemetry(
  organisationId?: string | null
): Promise<UpstreamPullResult> {
  const res = await fetch('/api/stations/pull-upstream', {
    method: 'POST',
    credentials: 'include',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(organisationId ? { organisationId } : {}),
    cache: 'no-store',
  });
  const body = (await res.json()) as UpstreamPullResult & { error?: string };
  if (!res.ok) {
    throw new Error(body.message || body.error || `Upstream pull failed (HTTP ${res.status}).`);
  }
  return body;
}

export function createGatewayEventSource(
  sinceSeq: number,
  organisationId?: string | null
): EventSource | null {
  if (typeof window === 'undefined' || typeof EventSource !== 'function') {
    return null;
  }
  const safeSince = Number.isFinite(sinceSeq) && sinceSeq > 0 ? Math.floor(sinceSeq) : 0;
  const qs = new URLSearchParams({ since: String(safeSince) });
  if (organisationId) qs.set('organisationId', organisationId);
  return new EventSource(`/api/stations/stream?${qs.toString()}`, { withCredentials: true });
}
