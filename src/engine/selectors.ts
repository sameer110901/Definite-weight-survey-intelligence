import type {
  AnalysisPopulation,
  BaggageMeasurement,
  CalibrationRecord,
  DataQualityIssue,
  Direction,
  IssueOverrideRecord,
  MeasurementDevice,
  MeasurementEligibilityResult,
  PassengerMeasurement,
  QualityThresholds,
  Season,
  Survey,
} from '../types/domain';
import {
  buildEligibilityMap,
  isAdultPassengerCategory,
  matchesAnalysisPopulation,
} from './eligibility';

export interface WorkspaceIndexes {
  surveysById: Map<string, Survey>;
  devicesByDeviceId: Map<string, MeasurementDevice>;
  passengersBySurveyId: Map<string, PassengerMeasurement[]>;
  passengersByRoute: Map<string, PassengerMeasurement[]>;
  baggageBySurveyId: Map<string, BaggageMeasurement[]>;
}

export function createWorkspaceIndexes(
  surveys: Survey[],
  devices: MeasurementDevice[],
  passengerMeasurements: PassengerMeasurement[],
  baggageMeasurements: BaggageMeasurement[]
): WorkspaceIndexes {
  const surveysById = new Map(surveys.map((s) => [s.id, s]));
  const devicesByDeviceId = new Map(devices.map((d) => [d.deviceId, d]));

  const passengersBySurveyId = new Map<string, PassengerMeasurement[]>();
  const passengersByRoute = new Map<string, PassengerMeasurement[]>();

  for (const m of passengerMeasurements) {
    const sArr = passengersBySurveyId.get(m.surveyId) || [];
    sArr.push(m);
    passengersBySurveyId.set(m.surveyId, sArr);

    const rKey = m.routeCode || 'Unassigned';
    const rArr = passengersByRoute.get(rKey) || [];
    rArr.push(m);
    passengersByRoute.set(rKey, rArr);
  }

  const baggageBySurveyId = new Map<string, BaggageMeasurement[]>();
  for (const b of baggageMeasurements) {
    const arr = baggageBySurveyId.get(b.surveyId) || [];
    arr.push(b);
    baggageBySurveyId.set(b.surveyId, arr);
  }

  return {
    surveysById,
    devicesByDeviceId,
    passengersBySurveyId,
    passengersByRoute,
    baggageBySurveyId,
  };
}

/**
 * Groups items by `surveyId` while reusing the previous array reference for any survey
 * whose member element references and order are unchanged. Enables O(1) cache hits when
 * recomputing per-survey data-quality and eligibility maps.
 */
export function groupBySurveyWithStableRefs<T extends { surveyId: string }>(
  items: T[],
  previous?: Map<string, T[]>
): Map<string, T[]> {
  const next = new Map<string, T[]>();
  for (const item of items) {
    let arr = next.get(item.surveyId);
    if (!arr) {
      arr = [];
      next.set(item.surveyId, arr);
    }
    arr.push(item);
  }
  if (previous) {
    for (const [surveyId, arr] of next.entries()) {
      const prevArr = previous.get(surveyId);
      if (prevArr && prevArr.length === arr.length) {
        let same = true;
        for (let i = 0; i < arr.length; i++) {
          if (prevArr[i] !== arr[i]) {
            same = false;
            break;
          }
        }
        if (same) {
          next.set(surveyId, prevArr);
        }
      }
    }
  }
  return next;
}

export function selectMeasurementsBySurvey(
  measurements: PassengerMeasurement[],
  surveyId: string,
  index?: Map<string, PassengerMeasurement[]>
): PassengerMeasurement[] {
  if (index) return index.get(surveyId) || [];
  return measurements.filter((m) => m.surveyId === surveyId);
}

export function selectMeasurementsByRoute(
  measurements: PassengerMeasurement[],
  routeCode: string,
  index?: Map<string, PassengerMeasurement[]>
): PassengerMeasurement[] {
  if (index) return index.get(routeCode) || [];
  return measurements.filter((m) => m.routeCode === routeCode);
}

export function selectMeasurementsByFlight(
  measurements: PassengerMeasurement[],
  flightNumber: string
): PassengerMeasurement[] {
  return measurements.filter((m) => m.flightNumber === flightNumber);
}

export function selectMeasurementsBySeason(
  measurements: PassengerMeasurement[],
  season: Season
): PassengerMeasurement[] {
  return measurements.filter((m) => m.season === season);
}

export function selectMeasurementsByDirection(
  measurements: PassengerMeasurement[],
  direction: Direction
): PassengerMeasurement[] {
  return measurements.filter((m) => m.direction === direction);
}

export function selectAdultMeasurements(
  measurements: PassengerMeasurement[]
): PassengerMeasurement[] {
  return measurements.filter((m) => isAdultPassengerCategory(m.passengerCategory));
}

export function evaluateSurveyMeasurementEligibilities(
  measurements: PassengerMeasurement[],
  params: {
    survey?: Survey;
    devices: MeasurementDevice[];
    calibrationRecords?: CalibrationRecord[];
    thresholds: QualityThresholds;
    issueOverrides?: Record<string, IssueOverrideRecord>;
    issues?: DataQualityIssue[];
  }
): Map<string, MeasurementEligibilityResult> {
  const devicesByDeviceId = new Map(params.devices.map((d) => [d.deviceId, d]));
  const issuesByMeasurementId = new Map<string, DataQualityIssue[]>();
  if (params.issues) {
    for (const iss of params.issues) {
      const arr = issuesByMeasurementId.get(iss.measurementId) || [];
      arr.push(iss);
      issuesByMeasurementId.set(iss.measurementId, arr);
    }
  }
  return buildEligibilityMap(measurements, {
    survey: params.survey,
    devicesByDeviceId,
    calibrationRecords: params.calibrationRecords,
    thresholds: params.thresholds,
    issueOverrides: params.issueOverrides,
    issuesByMeasurementId,
  });
}

export function selectEligibleMeasurements(
  measurements: PassengerMeasurement[],
  eligibilityMap: Map<string, MeasurementEligibilityResult>,
  basis: 'descriptive' | 'survey' = 'descriptive',
  population?: AnalysisPopulation
): PassengerMeasurement[] {
  return measurements.filter((m) => {
    const res = eligibilityMap.get(m.id);
    if (!res) return false;
    const baseOk = basis === 'survey' ? res.surveyEligible : res.descriptiveEligible;
    if (!baseOk) return false;
    if (population) {
      return matchesAnalysisPopulation(m.passengerCategory, population);
    }
    return true;
  });
}

export function selectSurveyEligibleMeasurements(
  measurements: PassengerMeasurement[],
  eligibilityMap: Map<string, MeasurementEligibilityResult>,
  population: AnalysisPopulation = 'all_adults'
): PassengerMeasurement[] {
  return selectEligibleMeasurements(measurements, eligibilityMap, 'survey', population);
}

export function selectBaggageMeasurements(
  baggageMeasurements: BaggageMeasurement[],
  surveyId?: string,
  includeExcluded = false
): BaggageMeasurement[] {
  return baggageMeasurements.filter((b) => {
    if (surveyId && b.surveyId !== surveyId) return false;
    if (!includeExcluded && (b.isExcluded || !Number.isFinite(b.weightKg) || b.weightKg <= 0)) {
      return false;
    }
    return true;
  });
}

export function buildDatasetSnapshotRef(
  surveyId: string,
  passengerMeasurements: PassengerMeasurement[],
  baggageMeasurements: BaggageMeasurement[],
  eligibleCount: number
): string {
  const paxCount = passengerMeasurements.length;
  const bagCount = baggageMeasurements.length;
  const sum = passengerMeasurements.reduce(
    (acc, m) => acc + (Number.isFinite(m.measuredMassKg) ? Math.round(m.measuredMassKg * 10) : 0),
    0
  );
  const checksum = ((sum * 31 + paxCount * 17 + eligibleCount * 13 + bagCount * 7) >>> 0)
    .toString(16)
    .toUpperCase()
    .padStart(6, '0');
  return `${surveyId.toUpperCase()}-N${paxCount}-E${eligibleCount}-B${bagCount}-${checksum}`;
}

export const ELIGIBILITY_ENGINE_VERSION = 'f1.6';

export interface SurveyCalculationCacheKeyInput {
  surveyId: string;
  datasetRevision: string;
  methodologyVersion: string;
  samplingPlanVersion: string;
  eligibilityEngineVersion?: string;
}

export interface SurveyCalculationCacheEntry<T> {
  cacheKey: string;
  result: T;
  computedAt: string;
}

export function buildSurveyCalculationCacheKey(input: SurveyCalculationCacheKeyInput): string {
  return [
    input.surveyId,
    input.datasetRevision,
    input.methodologyVersion,
    input.samplingPlanVersion,
    input.eligibilityEngineVersion || ELIGIBILITY_ENGINE_VERSION,
  ].join('::');
}

/**
 * Per-survey calculation cache ensuring edits or measurement additions in one
 * survey invalidate only that survey's computed output without recomputing others.
 */
export class PerSurveyCalculationCache<T> {
  private entries = new Map<string, SurveyCalculationCacheEntry<T>>();

  getOrCompute(
    keyInput: SurveyCalculationCacheKeyInput,
    computeFn: () => T
  ): { value: T; cacheHit: boolean; cacheKey: string } {
    const cacheKey = buildSurveyCalculationCacheKey(keyInput);
    const existing = this.entries.get(keyInput.surveyId);
    if (existing && existing.cacheKey === cacheKey) {
      return { value: existing.result, cacheHit: true, cacheKey };
    }
    const result = computeFn();
    this.entries.set(keyInput.surveyId, {
      cacheKey,
      result,
      computedAt: new Date().toISOString(),
    });
    return { value: result, cacheHit: false, cacheKey };
  }

  invalidateSurvey(surveyId: string): void {
    this.entries.delete(surveyId);
  }

  clear(): void {
    this.entries.clear();
  }

  size(): number {
    return this.entries.size;
  }
}

