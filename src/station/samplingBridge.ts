import type {
  PassengerMeasurement,
  StationQueuedRecord,
  StationSamplingEvent,
  StationSamplingRule,
} from '../types/domain';

export interface SamplingDecision {
  selected: boolean;
  promptMessage: string;
  reason: string;
  methodUsed: StationSamplingRule['method'];
  mode: StationSamplingRule['mode'];
  selectionProbability: number | null;
  probabilityKnown: boolean;
}

/**
 * Generates an opaque, cryptographically random (when available) session identifier.
 * Never derived from passenger name, PNR, ticket number, or barcode hash.
 */
export function generateStationSessionId(): string {
  const randHex =
    typeof globalThis !== 'undefined' &&
    globalThis.crypto &&
    typeof globalThis.crypto.randomUUID === 'function'
      ? globalThis.crypto.randomUUID().replace(/-/g, '').slice(0, 12).toUpperCase()
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`.toUpperCase();
  return `SES-${randHex}`;
}

/**
 * Generates a unique Smart Station measurement identifier.
 */
export function generateStationMeasurementId(stationId: string): string {
  const cleanStation = stationId.replace(/[^A-Z0-9]/gi, '').slice(-6).toUpperCase() || 'STN';
  const entropy =
    typeof globalThis !== 'undefined' &&
    globalThis.crypto &&
    typeof globalThis.crypto.randomUUID === 'function'
      ? globalThis.crypto.randomUUID().replace(/-/g, '').slice(0, 8).toUpperCase()
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`.toUpperCase();
  return `SM-${cleanStation}-${entropy}`;
}

/**
 * Evaluates whether a boarding passenger is selected for weighing under the station's
 * configured sampling rule. Defaults to SAMPLE_ONLY with random/interval/stratified rules.
 * Never silently replaces declined or unavailable passengers.
 */
export function evaluateStationSamplingSelection(params: {
  rule: StationSamplingRule;
  passengerSequenceIndex: number; // 1-indexed boarding sequence on this station/flight
  randomValue?: number; // 0..1 optional injected PRNG value for deterministic testing
  stratumProgress?: { currentCount: number; targetCount: number };
}): SamplingDecision {
  const { rule, passengerSequenceIndex, stratumProgress } = params;
  const rand =
    params.randomValue !== undefined
      ? params.randomValue
      : typeof globalThis !== 'undefined' &&
        globalThis.crypto &&
        typeof globalThis.crypto.getRandomValues === 'function'
      ? globalThis.crypto.getRandomValues(new Uint32Array(1))[0] / 4294967296
      : Math.random();

  if (rule.mode === 'ALL_PASSENGERS') {
    return {
      selected: true,
      promptMessage: 'Please step onto the platform with your carry-on baggage.',
      reason: 'Station configured to ALL_PASSENGERS protocol.',
      methodUsed: rule.method,
      mode: rule.mode,
      selectionProbability: 1,
      probabilityKnown: true,
    };
  }

  if (rule.method === 'interval') {
    const interval = Math.max(1, Math.round(rule.intervalN));
    const offset = Math.max(1, Math.min(interval, Math.round(rule.randomStartOffset)));
    const isHit =
      passengerSequenceIndex >= offset && (passengerSequenceIndex - offset) % interval === 0;
    return isHit
      ? {
          selected: true,
          promptMessage: 'Please step onto the platform with your carry-on baggage.',
          reason: `Selected by systematic interval sampling (every ${interval} passengers, random start #${offset}; sequence #${passengerSequenceIndex}).`,
          methodUsed: 'interval',
          mode: 'SAMPLE_ONLY',
          selectionProbability: 1 / interval,
          probabilityKnown: true,
        }
      : {
          selected: false,
          promptMessage: 'Thank you. You may continue boarding.',
          reason: `Not selected by systematic interval sampling (every ${interval} passengers, random start #${offset}; sequence #${passengerSequenceIndex}).`,
          methodUsed: 'interval',
          mode: 'SAMPLE_ONLY',
          selectionProbability: 1 / interval,
          probabilityKnown: true,
        };
  }

  if (rule.method === 'stratified') {
    const quotaRemaining = stratumProgress
      ? stratumProgress.currentCount < stratumProgress.targetCount
      : true;
    const prob = Math.max(0.05, Math.min(1, rule.probability || 0.35));
    const effectiveProb = quotaRemaining ? prob : Math.min(0.1, prob * 0.25);
    const isHit = rand < effectiveProb;
    return isHit
      ? {
          selected: true,
          promptMessage: 'Please step onto the platform with your carry-on baggage.',
          reason: quotaRemaining
            ? `Selected under stratified flight/route sampling (target stratum open, p=${(effectiveProb * 100).toFixed(0)}%).`
            : `Selected under stratified sampling maintenance rate (p=${(effectiveProb * 100).toFixed(0)}%).`,
          methodUsed: 'stratified',
          mode: 'SAMPLE_ONLY',
          selectionProbability: effectiveProb,
          probabilityKnown: true,
        }
      : {
          selected: false,
          promptMessage: 'Thank you. You may continue boarding.',
          reason: `Not selected under stratified flight/route sampling.`,
          methodUsed: 'stratified',
          mode: 'SAMPLE_ONLY',
          selectionProbability: effectiveProb,
          probabilityKnown: true,
        };
  }

  // Default: random sampling
  const prob = Math.max(0, Math.min(1, rule.probability));
  const isHit = rand < prob;
  return isHit
    ? {
        selected: true,
        promptMessage: 'Please step onto the platform with your carry-on baggage.',
        reason: `Selected by random gate sampling (p=${(prob * 100).toFixed(0)}%).`,
        methodUsed: 'random',
        mode: 'SAMPLE_ONLY',
        selectionProbability: prob > 0 ? prob : null,
        probabilityKnown: prob > 0,
      }
    : {
        selected: false,
        promptMessage: 'Thank you. You may continue boarding.',
        reason: `Not selected by random gate sampling (p=${(prob * 100).toFixed(0)}%). No weight record created.`,
        methodUsed: 'random',
        mode: 'SAMPLE_ONLY',
        selectionProbability: prob > 0 ? prob : null,
        probabilityKnown: prob > 0,
      };
}

/**
 * Checks if a session ID has already produced an active measurement or pending queued record.
 */
export function hasDuplicateSessionId(
  sessionId: string,
  measurements: PassengerMeasurement[],
  queue: StationQueuedRecord[]
): boolean {
  if (!sessionId.trim()) return false;
  if (measurements.some((m) => m.sessionId === sessionId)) return true;
  if (queue.some((q) => q.sessionId === sessionId && q.status !== 'Rejected')) return true;
  return false;
}

/**
 * Updates or creates a StationSamplingEvent counter row cleanly without ever substituting
 * another passenger when a selected passenger declines or is unavailable.
 */
export function applySamplingOutcomeToEvents(
  existingEvents: StationSamplingEvent[],
  params: {
    surveyId: string;
    flightId: string;
    stationId: string;
    selectionMethod: StationSamplingRule['method'];
    outcome: 'measured' | 'declined' | 'unavailable' | 'excluded' | 'not_selected';
    timestamp?: string;
  }
): StationSamplingEvent[] {
  const ts = params.timestamp || new Date().toISOString();
  const idx = existingEvents.findIndex(
    (e) =>
      e.surveyId === params.surveyId &&
      e.flightId === params.flightId &&
      e.stationId === params.stationId
  );

  const delta = {
    eligibleCount: 1,
    selectedCount:
      params.outcome === 'measured' ||
      params.outcome === 'declined' ||
      params.outcome === 'unavailable' ||
      params.outcome === 'excluded'
        ? 1
        : 0,
    measuredCount: params.outcome === 'measured' ? 1 : 0,
    declinedCount: params.outcome === 'declined' ? 1 : 0,
    unavailableCount: params.outcome === 'unavailable' ? 1 : 0,
    excludedCount: params.outcome === 'excluded' ? 1 : 0,
    notSelectedCount: params.outcome === 'not_selected' ? 1 : 0,
  };

  if (idx === -1) {
    const created: StationSamplingEvent = {
      id: `SSE-${params.stationId}-${params.flightId}-${Date.now()}`,
      surveyId: params.surveyId,
      flightId: params.flightId,
      stationId: params.stationId,
      timestamp: ts,
      selectionMethod: params.selectionMethod,
      ...delta,
    };
    return [created, ...existingEvents];
  }

  return existingEvents.map((e, i) =>
    i !== idx
      ? e
      : {
          ...e,
          timestamp: ts,
          selectionMethod: params.selectionMethod,
          eligibleCount: e.eligibleCount + delta.eligibleCount,
          selectedCount: e.selectedCount + delta.selectedCount,
          measuredCount: e.measuredCount + delta.measuredCount,
          declinedCount: e.declinedCount + delta.declinedCount,
          unavailableCount: e.unavailableCount + delta.unavailableCount,
          excludedCount: e.excludedCount + delta.excludedCount,
          notSelectedCount: e.notSelectedCount + delta.notSelectedCount,
        }
  );
}
