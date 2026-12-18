import type { StationStabilityConfig } from '../types/domain';

export type SimulatedLoadScenario =
  | 'normal'
  | 'unstable'
  | 'zero_load'
  | 'overload'
  | 'bag_overhang'
  | 'sensor_disconnect';

export interface LoadCellSample {
  timestampMs: number;
  totalKg: number;
  cellsKg: [number, number, number, number];
  zeroOffsetKg: number;
  sensorConnected: boolean;
  bagOverhangDetected: boolean;
}

export interface StabilityEvaluationResult {
  stable: boolean;
  status: 'Stable' | 'Unstable' | 'TimedOut' | 'Fault';
  reason: string;
  measuredMassKg: number | null;
  spreadKg: number;
  slopeKgPerSec: number;
  elapsedMs: number;
  sampleCount: number;
  cornerLoadsKg: [number, number, number, number];
  bagOverhang: boolean;
  overload: boolean;
  zeroDriftError: boolean;
  sensorDisconnected: boolean;
}

export const DEFAULT_STABILITY_CONFIG: StationStabilityConfig = {
  windowMs: 2200,
  maxSpreadKg: 0.3,
  minLoadKg: 10.0,
  overloadKg: 250.0,
  zeroToleranceKg: 0.3,
  samplingRateHz: 10,
};

/**
 * Generates deterministic 10 Hz load-cell sample stream for realistic simulator testing.
 */
export function generateSimulatedLoadStream(params: {
  targetMassKg: number;
  scenario: SimulatedLoadScenario;
  zeroOffsetKg?: number;
  durationMs?: number;
  samplingRateHz?: number;
  seed?: number;
}): LoadCellSample[] {
  const hz = params.samplingRateHz ?? 10;
  const intervalMs = Math.round(1000 / hz);
  const durationMs = params.durationMs ?? 2800;
  const count = Math.max(2, Math.floor(durationMs / intervalMs) + 1);
  const zeroOffset = params.zeroOffsetKg ?? 0.0;
  const samples: LoadCellSample[] = [];
  const seed = params.seed ?? 17;

  const baseDist: [number, number, number, number] = [0.26, 0.24, 0.27, 0.23];

  for (let i = 0; i < count; i++) {
    const t = i * intervalMs;
    const pseudo = Math.sin((i + seed) * 1.97) * 0.5 + Math.cos((i + seed) * 0.83) * 0.5;

    if (params.scenario === 'sensor_disconnect') {
      samples.push({
        timestampMs: t,
        totalKg: 0,
        cellsKg: [0, 0, 0, 0],
        zeroOffsetKg: zeroOffset,
        sensorConnected: false,
        bagOverhangDetected: false,
      });
      continue;
    }

    if (params.scenario === 'zero_load') {
      const noise = Math.round((zeroOffset + pseudo * 0.1) * 10) / 10;
      samples.push({
        timestampMs: t,
        totalKg: Math.max(0, noise),
        cellsKg: [noise / 4, noise / 4, noise / 4, noise / 4],
        zeroOffsetKg: zeroOffset,
        sensorConnected: true,
        bagOverhangDetected: false,
      });
      continue;
    }

    if (params.scenario === 'overload') {
      const mass = Math.max(255.4, params.targetMassKg);
      const total = Math.round((mass + pseudo * 0.08) * 10) / 10;
      samples.push({
        timestampMs: t,
        totalKg: total,
        cellsKg: baseDist.map((w) => Math.round(total * w * 10) / 10) as [number, number, number, number],
        zeroOffsetKg: zeroOffset,
        sensorConnected: true,
        bagOverhangDetected: false,
      });
      continue;
    }

    if (params.scenario === 'bag_overhang') {
      // Simulate heavy corner shift and off-deck missing load fluctuation
      const total = Math.round((params.targetMassKg - 4.2 + pseudo * 0.65) * 10) / 10;
      samples.push({
        timestampMs: t,
        totalKg: total,
        cellsKg: [
          Math.round(total * 0.62 * 10) / 10,
          Math.round(total * 0.24 * 10) / 10,
          Math.round(total * 0.1 * 10) / 10,
          Math.round(total * 0.04 * 10) / 10,
        ],
        zeroOffsetKg: zeroOffset,
        sensorConnected: true,
        bagOverhangDetected: true,
      });
      continue;
    }

    if (params.scenario === 'unstable') {
      // Continuous movement / swaying beyond ±0.3 kg maxSpreadKg
      const sway = Math.sin(i * 0.9) * 1.4 + pseudo * 0.5;
      const total = Math.round((params.targetMassKg + sway) * 10) / 10;
      samples.push({
        timestampMs: t,
        totalKg: total,
        cellsKg: baseDist.map((w) => Math.round(total * w * 10) / 10) as [number, number, number, number],
        zeroOffsetKg: zeroOffset,
        sensorConnected: true,
        bagOverhangDetected: false,
      });
      continue;
    }

    // Normal scenario: quick 400ms settle into steady plateau within ±0.05 kg
    const settleNoise = t < 400 ? Math.sin(i * 1.7) * 0.65 : pseudo * 0.05;
    const total = Math.round((params.targetMassKg + settleNoise + zeroOffset * 0.1) * 10) / 10;
    samples.push({
      timestampMs: t,
      totalKg: total,
      cellsKg: baseDist.map((w) => Math.round(total * w * 10) / 10) as [number, number, number, number],
      zeroOffsetKg: zeroOffset,
      sensorConnected: true,
      bagOverhangDetected: false,
    });
  }

  return samples;
}

/**
 * Evaluates a stream of raw load-cell readings over a configurable statistical stability window.
 * Rejects unstable motion, empty deck, overload (>250 kg provisional), bag overhang, zero drift, and sensor disconnection.
 */
export function evaluateStabilityWindow(
  samples: LoadCellSample[],
  config: StationStabilityConfig = DEFAULT_STABILITY_CONFIG
): StabilityEvaluationResult {
  if (samples.length === 0) {
    return {
      stable: false,
      status: 'Fault',
      reason: 'No load-cell samples received.',
      measuredMassKg: null,
      spreadKg: 0,
      slopeKgPerSec: 0,
      elapsedMs: 0,
      sampleCount: 0,
      cornerLoadsKg: [0, 0, 0, 0],
      bagOverhang: false,
      overload: false,
      zeroDriftError: false,
      sensorDisconnected: true,
    };
  }

  if (samples.some((s) => !s.sensorConnected)) {
    return {
      stable: false,
      status: 'Fault',
      reason: 'Load-cell bridge sensor disconnected or communications lost.',
      measuredMassKg: null,
      spreadKg: 0,
      slopeKgPerSec: 0,
      elapsedMs: 0,
      sampleCount: samples.length,
      cornerLoadsKg: [0, 0, 0, 0],
      bagOverhang: false,
      overload: false,
      zeroDriftError: false,
      sensorDisconnected: true,
    };
  }

  const latest = samples[samples.length - 1];
  const zeroDriftError = Math.abs(latest.zeroOffsetKg) > config.zeroToleranceKg;
  if (zeroDriftError) {
    return {
      stable: false,
      status: 'Fault',
      reason: `Unloaded zero offset (${latest.zeroOffsetKg.toFixed(2)} kg) exceeds ±${config.zeroToleranceKg.toFixed(2)} kg tare tolerance. Re-zero required.`,
      measuredMassKg: null,
      spreadKg: 0,
      slopeKgPerSec: 0,
      elapsedMs: 0,
      sampleCount: samples.length,
      cornerLoadsKg: latest.cellsKg,
      bagOverhang: false,
      overload: false,
      zeroDriftError: true,
      sensorDisconnected: false,
    };
  }

  // Evaluate over the trailing stability window
  const windowStart = Math.max(samples[0].timestampMs, latest.timestampMs - config.windowMs);
  const windowSamples = samples.filter((s) => s.timestampMs >= windowStart);
  const elapsedMs =
    windowSamples.length >= 2
      ? windowSamples[windowSamples.length - 1].timestampMs - windowSamples[0].timestampMs
      : 0;

  const totals = windowSamples.map((s) => s.totalKg);
  const minVal = Math.min(...totals);
  const maxVal = Math.max(...totals);
  const spreadKg = Math.round((maxVal - minVal) * 100) / 100;
  const meanKg = Math.round((totals.reduce((a, b) => a + b, 0) / totals.length) * 10) / 10;

  // Linear drift slope (kg/s)
  let slopeKgPerSec = 0;
  if (windowSamples.length >= 2) {
    const t0 = windowSamples[0].timestampMs;
    const xs = windowSamples.map((s) => (s.timestampMs - t0) / 1000);
    const xMean = xs.reduce((a, b) => a + b, 0) / xs.length;
    const yMean = totals.reduce((a, b) => a + b, 0) / totals.length;
    let num = 0;
    let den = 0;
    for (let i = 0; i < xs.length; i++) {
      num += (xs[i] - xMean) * (totals[i] - yMean);
      den += (xs[i] - xMean) ** 2;
    }
    slopeKgPerSec = den > 1e-6 ? Math.round((num / den) * 1000) / 1000 : 0;
  }

  const overload = maxVal > config.overloadKg;
  if (overload) {
    return {
      stable: false,
      status: 'Fault',
      reason: `Overload detected (${maxVal.toFixed(1)} kg exceeds ${config.overloadKg} kg provisional platform limit).`,
      measuredMassKg: null,
      spreadKg,
      slopeKgPerSec,
      elapsedMs,
      sampleCount: windowSamples.length,
      cornerLoadsKg: latest.cellsKg,
      bagOverhang: false,
      overload: true,
      zeroDriftError: false,
      sensorDisconnected: false,
    };
  }

  // Check corner distribution imbalance (overhang check: >58% on one corner or explicit sensor flag)
  const cellSum = latest.cellsKg.reduce((a, b) => a + b, 0) || 1;
  const maxCornerShare = Math.max(...latest.cellsKg) / cellSum;
  const bagOverhang =
    windowSamples.some((s) => s.bagOverhangDetected) || (meanKg >= config.minLoadKg && maxCornerShare > 0.58);
  if (bagOverhang) {
    return {
      stable: false,
      status: 'Fault',
      reason: 'Carry-on baggage overhang or severe corner load asymmetry detected on platform perimeter. Reposition items fully inside deck.',
      measuredMassKg: null,
      spreadKg,
      slopeKgPerSec,
      elapsedMs,
      sampleCount: windowSamples.length,
      cornerLoadsKg: latest.cellsKg,
      bagOverhang: true,
      overload: false,
      zeroDriftError: false,
      sensorDisconnected: false,
    };
  }

  if (meanKg < config.minLoadKg) {
    return {
      stable: false,
      status: 'Unstable',
      reason: `No valid occupied load detected (${meanKg.toFixed(1)} kg below ${config.minLoadKg} kg step-on threshold).`,
      measuredMassKg: null,
      spreadKg,
      slopeKgPerSec,
      elapsedMs,
      sampleCount: windowSamples.length,
      cornerLoadsKg: latest.cellsKg,
      bagOverhang: false,
      overload: false,
      zeroDriftError: false,
      sensorDisconnected: false,
    };
  }

  const minRequiredSamples = Math.max(
    5,
    Math.floor((config.windowMs / 1000) * config.samplingRateHz * 0.7)
  );
  if (elapsedMs < config.windowMs * 0.85 || windowSamples.length < minRequiredSamples) {
    return {
      stable: false,
      status: 'TimedOut',
      reason: `Insufficient stability window duration (${elapsedMs} ms / ${config.windowMs} ms required, ${windowSamples.length} samples).`,
      measuredMassKg: null,
      spreadKg,
      slopeKgPerSec,
      elapsedMs,
      sampleCount: windowSamples.length,
      cornerLoadsKg: latest.cellsKg,
      bagOverhang: false,
      overload: false,
      zeroDriftError: false,
      sensorDisconnected: false,
    };
  }

  if (spreadKg > config.maxSpreadKg || Math.abs(slopeKgPerSec) > 0.15) {
    return {
      stable: false,
      status: 'Unstable',
      reason: `Weight unstable during ${config.windowMs} ms window (spread ${spreadKg.toFixed(2)} kg > ${config.maxSpreadKg.toFixed(2)} kg or drift ${slopeKgPerSec.toFixed(2)} kg/s).`,
      measuredMassKg: null,
      spreadKg,
      slopeKgPerSec,
      elapsedMs,
      sampleCount: windowSamples.length,
      cornerLoadsKg: latest.cellsKg,
      bagOverhang: false,
      overload: false,
      zeroDriftError: false,
      sensorDisconnected: false,
    };
  }

  return {
    stable: true,
    status: 'Stable',
    reason: `Stable combined load captured over ${elapsedMs} ms (${windowSamples.length} samples, spread ${spreadKg.toFixed(2)} kg).`,
    measuredMassKg: meanKg,
    spreadKg,
    slopeKgPerSec,
    elapsedMs,
    sampleCount: windowSamples.length,
    cornerLoadsKg: latest.cellsKg,
    bagOverhang: false,
    overload: false,
    zeroDriftError: false,
    sensorDisconnected: false,
  };
}
