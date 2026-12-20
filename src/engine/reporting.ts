import type {
  AnalysisPopulation,
  AuditEvent,
  BaggageMeasurement,
  CalculationMode,
  CalibrationRecord,
  CategoryBreakdownRow,
  ComplianceChecklistItem,
  DataQualitySummary,
  Direction,
  EvidencePackageManifest,
  Flight,
  GeneratedReport,
  MeasurementDevice,
  MeasurementEligibilityResult,
  MethodologyConfig,
  Organisation,
  PassengerMeasurement,
  QualityThresholds,
  RepresentativenessReviewState,
  RouteComparisonRow,
  SamplingPlan,
  SamplingProbabilityDisclosure,
  SmartStation,
  StationIngestionLog,
  StationIntegrationSettings,
  StationQueuedRecord,
  StationSamplingEvent,
  StatisticalAnalysis,
  Survey,
  WeighingUnitSummary,
} from '../types/domain';
import { getPopulationLabel, summarizeWeighingUnits } from './eligibility';
import { buildEvidencePackageManifest } from './evidencePackage';
import {
  EASA_REGULATORY_CONSTANTS,
  evaluateSamplingPlan,
  getCalculationModeLabel,
  type SamplingCalculationResult,
} from './sampling';
import { buildDatasetSnapshotRef } from './selectors';
import {
  analyzeBaggageMeasurements,
  analyzePassengerMeasurements,
  assessSamplingProbabilityDisclosure,
  compareByDirection,
  compareSurveyCohorts,
  computeCategoryBreakdown,
  evaluateSampleSufficiency,
  type SampleSufficiencyReport,
} from './statistics';

export interface ReportPopulationCounts {
  totalRecorded: number;
  descriptiveEligible: number;
  surveyEligible: number;
  allAdultEligible: number;
  maleObserved: number;
  femaleObserved: number;
  adultUnspecifiedObserved: number;
  childrenObserved: number;
  infantsObserved: number;
  excluded: number;
  flagged: number;
}

export interface ReportDataBundle {
  survey: Survey;
  reportMeta: GeneratedReport;
  selectedPopulation: AnalysisPopulation;
  selectedPopulationLabel: string;
  eligibilityBasis: 'survey' | 'descriptive';
  confidenceLevel: 90 | 95 | 98 | 99;
  methodologySnapshot: MethodologyConfig;
  datasetSnapshotRef: string;
  stats: StatisticalAnalysis;
  bagStats: StatisticalAnalysis;
  baggageCount: number;
  categoryBreakdown: CategoryBreakdownRow[];
  populationCounts: ReportPopulationCounts;
  samplingCalc: SamplingCalculationResult | null;
  sufficiency: SampleSufficiencyReport;
  routeComparison: RouteComparisonRow[];
  routeComparisonWarnings: string[];
  dirComparison: Record<Direction, StatisticalAnalysis & { maleSharePct: number; femaleSharePct: number }>;
  quality: DataQualitySummary;
  linkedDevices: MeasurementDevice[];
  limitations: string[];
  checklist: ComplianceChecklistItem[];
  includeDemoBanner: boolean;
  evidencePackage: EvidencePackageManifest;
  calculationMode: CalculationMode;
  calculationModeLabel: string;
  weighingUnitSummary: WeighingUnitSummary;
  samplingProbabilityDisclosure: SamplingProbabilityDisclosure;
  regulatoryProvenance: {
    framework: string;
    regulatoryRefs: string;
    regulatoryEdition: string;
    methodologyVersion: string;
    calculationModeLabel: string;
    authorityNotice: string;
  };
}

export interface BuildReportBundleParams {
  survey: Survey;
  allSurveys: Survey[];
  allMeasurements: PassengerMeasurement[];
  allBaggage: BaggageMeasurement[];
  samplingPlans: Record<string, SamplingPlan>;
  eligibilityMap: Map<string, MeasurementEligibilityResult>;
  eligibilityBySurvey: Record<string, Map<string, MeasurementEligibilityResult>>;
  quality: DataQualitySummary;
  methodology: MethodologyConfig;
  devices: MeasurementDevice[];
  checklist: ComplianceChecklistItem[];
  representativenessReviews?: Record<string, RepresentativenessReviewState>;
  selectedPopulation?: AnalysisPopulation;
  eligibilityBasis?: 'survey' | 'descriptive';
  confidenceLevel?: 90 | 95 | 98 | 99;
  calculationMode?: CalculationMode;
  versionNumber?: string;
  generatedBy?: string;
  generatedAt?: string;
  includeDemoBanner?: boolean;
  // Optional workspace context for automated EASA CAT.POL.MAB.100(e) evidence package
  organisation?: Organisation;
  flights?: Flight[];
  calibrationRecords?: CalibrationRecord[];
  qualityThresholds?: QualityThresholds;
  smartStations?: SmartStation[];
  stationSamplingEvents?: StationSamplingEvent[];
  stationQueue?: StationQueuedRecord[];
  stationIngestionLogs?: StationIngestionLog[];
  stationIntegrationSettings?: StationIntegrationSettings;
  auditEvents?: AuditEvent[];
  existingReports?: GeneratedReport[];
  packageType?: 'Standard Survey Report' | 'CAT.POL.MAB.100(e) Evidence Package';
}

export function buildSurveyReportBundle(params: BuildReportBundleParams): ReportDataBundle {
  const {
    survey,
    allSurveys,
    allMeasurements,
    allBaggage,
    samplingPlans,
    eligibilityMap,
    eligibilityBySurvey,
    quality,
    methodology,
    devices,
    checklist,
    representativenessReviews,
    selectedPopulation = 'all_adults',
    eligibilityBasis = 'survey',
    confidenceLevel,
    versionNumber = '1.0',
    generatedBy = survey.owner,
    generatedAt = new Date().toISOString(),
    includeDemoBanner = true,
    organisation,
    flights = [],
    calibrationRecords = [],
    qualityThresholds,
    smartStations = [],
    stationSamplingEvents = [],
    stationQueue = [],
    stationIngestionLogs = [],
    stationIntegrationSettings,
    auditEvents = [],
    existingReports = [],
    packageType = 'CAT.POL.MAB.100(e) Evidence Package',
  } = params;

  const plan = samplingPlans[survey.id];
  const methodologySnapshot = survey.methodologySnapshot || methodology;
  const requestedConfidence =
    confidenceLevel || plan?.confidenceLevel || methodologySnapshot.defaultConfidenceLevel;
  const calculationMode: CalculationMode =
    params.calculationMode ||
    (requestedConfidence !== 95
      ? 'sensitivity_internal'
      : plan?.calculationMode || methodologySnapshot.calculationMode || 'easa_regulatory');
  const calculationModeLabel = getCalculationModeLabel(calculationMode);
  const effectiveConfidence = calculationMode === 'easa_regulatory' ? 95 : requestedConfidence;
  const selectedPopulationLabel = getPopulationLabel(selectedPopulation);

  const surveyPax = allMeasurements.filter((m) => m.surveyId === survey.id);
  const surveyBags = allBaggage.filter((b) => b.surveyId === survey.id);
  const weighingUnitSummary = summarizeWeighingUnits(surveyPax);
  const samplingProbabilityDisclosure = assessSamplingProbabilityDisclosure(surveyPax);

  // Core statistics using exact same selectors/engine as Statistical Analysis page
  const stats = analyzePassengerMeasurements(surveyPax, effectiveConfidence, 5, {
    eligibilityMap,
    population: selectedPopulation,
    basis: eligibilityBasis,
  });

  const bagStats = analyzeBaggageMeasurements(surveyBags, effectiveConfidence, 3);
  const categoryBreakdown = computeCategoryBreakdown(
    surveyPax,
    eligibilityMap,
    effectiveConfidence,
    eligibilityBasis
  );

  const dirComparison = compareByDirection(surveyPax, effectiveConfidence, {
    eligibilityMap,
    population: selectedPopulation,
    basis: eligibilityBasis,
  });

  const samplingCalc = plan ? evaluateSamplingPlan(plan, methodologySnapshot) : null;
  const sufficiency = evaluateSampleSufficiency(
    survey,
    surveyPax,
    plan,
    methodologySnapshot,
    eligibilityMap,
    quality,
    representativenessReviews,
    surveyBags
  );

  // Cohort-isolated route comparison (only cohorts matching the active survey or selected route without pooling)
  const routeCohortResult = compareSurveyCohorts(
    allSurveys,
    allMeasurements,
    samplingPlans,
    methodologySnapshot,
    {
      eligibilityBySurvey,
      population: selectedPopulation,
      basis: eligibilityBasis,
      confidenceLevel: effectiveConfidence,
    }
  );

  // Compute complete population & eligibility breakdown counts
  let descriptiveEligible = 0;
  let surveyEligible = 0;
  let allAdultEligible = 0;
  let excluded = 0;
  let flagged = 0;
  let maleObserved = 0;
  let femaleObserved = 0;
  let adultUnspecifiedObserved = 0;
  let childrenObserved = 0;
  let infantsObserved = 0;

  for (const m of surveyPax) {
    const elig = eligibilityMap.get(m.id);
    if (elig?.descriptiveEligible) descriptiveEligible++;
    if (elig?.surveyEligible) surveyEligible++;
    if (elig?.allAdultEligible) allAdultEligible++;
    if (m.isExcluded) excluded++;
    if (m.isFlagged) flagged++;

    const eligibleForCounts =
      eligibilityBasis === 'survey' ? elig?.surveyEligible : elig?.descriptiveEligible;
    if (eligibleForCounts) {
      if (m.passengerCategory === 'Male') maleObserved++;
      else if (m.passengerCategory === 'Female') femaleObserved++;
      else if (m.passengerCategory === 'Adult (All)') adultUnspecifiedObserved++;
      else if (m.passengerCategory === 'Child') childrenObserved++;
      else if (m.passengerCategory === 'Infant') infantsObserved++;
    }
  }

  const datasetSnapshotRef = buildDatasetSnapshotRef(
    survey.id,
    surveyPax,
    surveyBags,
    stats.n
  );

  const linkedDevices = devices.filter((d) => survey.deviceIds.includes(d.deviceId));

  // Build transparent, factual limitations covering every required area
  const limitations: string[] = [];

  if (samplingCalc) {
    limitations.push(
      `Sampling assumptions: Sample size calculations assume independent observations (n = ceil((z × s / E)²)) at ${effectiveConfidence}% confidence.`
    );
  } else {
    limitations.push(
      'Sampling assumptions: No customised sampling plan is configured; default methodology reference parameters were applied.'
    );
  }

  limitations.push(
    `Calculation mode: ${calculationModeLabel} · Regulatory edition: ${methodologySnapshot.regulatoryEdition || EASA_REGULATORY_CONSTANTS.regulatoryEdition}.`
  );
  limitations.push(
    `General descriptive confidence interval (${effectiveConfidence}% Student's t, unadjusted SE = SD / √n): assumes independent passenger sampling; kept strictly separate from regulatory threshold decisions.`
  );
  limitations.push(
    `EASA GM2 achieved relative accuracy (${sufficiency.easaRelativeAccuracy.formula}) — All-Adult: ${sufficiency.easaRelativeAccuracy.achievedRelativeAccuracyPct !== null ? `${sufficiency.easaRelativeAccuracy.achievedRelativeAccuracyPct.toFixed(3)}%` : 'N/A'} vs ≤${sufficiency.easaRelativeAccuracy.targetRelativeAccuracyPct.toFixed(2)}% (${sufficiency.easaRelativeAccuracy.thresholdMet ? 'met' : 'not met'}) | Male: ${sufficiency.maleEasaRelativeAccuracy.achievedRelativeAccuracyPct !== null ? `${sufficiency.maleEasaRelativeAccuracy.achievedRelativeAccuracyPct.toFixed(3)}%` : 'N/A'} vs ≤${sufficiency.maleEasaRelativeAccuracy.targetRelativeAccuracyPct.toFixed(2)}% (${sufficiency.maleEasaRelativeAccuracy.thresholdMet ? 'met' : 'not met'}) | Female: ${sufficiency.femaleEasaRelativeAccuracy.achievedRelativeAccuracyPct !== null ? `${sufficiency.femaleEasaRelativeAccuracy.achievedRelativeAccuracyPct.toFixed(3)}%` : 'N/A'} vs ≤${sufficiency.femaleEasaRelativeAccuracy.targetRelativeAccuracyPct.toFixed(2)}% (${sufficiency.femaleEasaRelativeAccuracy.thresholdMet ? 'met' : 'not met'}).`
  );
  limitations.push(sufficiency.unadjustedClusterLimitation);
  const ratioWeightedDesc =
    sufficiency.allAdultRatioAssessment.ratioWeightedAllAdultMeanUnroundedKg !== null &&
    sufficiency.allAdultRatioAssessment.ratioWeightedAllAdultMeanUnroundedKg !== undefined
      ? `Ratio-weighted all-adult mean: ${sufficiency.allAdultRatioAssessment.ratioWeightedAllAdultMeanUnroundedKg.toFixed(2)} kg (rounded ${sufficiency.allAdultRatioAssessment.ratioWeightedAllAdultMeanRoundedKg} kg, status: ${sufficiency.allAdultRatioAssessment.ratioWeightedStatus ?? 'N/A'}) vs pooled adult mean ${sufficiency.allAdultRatioAssessment.pooledAdultMeanKg !== null && sufficiency.allAdultRatioAssessment.pooledAdultMeanKg !== undefined ? `${sufficiency.allAdultRatioAssessment.pooledAdultMeanKg.toFixed(2)} kg` : 'N/A'}${sufficiency.allAdultRatioAssessment.pooledVsRatioDeltaKg !== null && sufficiency.allAdultRatioAssessment.pooledVsRatioDeltaKg !== undefined ? ` (delta ${sufficiency.allAdultRatioAssessment.pooledVsRatioDeltaKg >= 0 ? '+' : ''}${sufficiency.allAdultRatioAssessment.pooledVsRatioDeltaKg.toFixed(2)} kg)` : ''}`
      : `Ratio-weighted all-adult mean: Unavailable (${sufficiency.allAdultRatioAssessment.ratioWeightedStatus ?? 'Unavailable'})`;
  limitations.push(
    `All-adult ratio assessment (${sufficiency.allAdultRatioAssessment.regulatoryRef}): ${sufficiency.allAdultRatioAssessment.modeLabel} — ${sufficiency.allAdultRatioAssessment.statusLabel}. ${ratioWeightedDesc}. Evidence source: ${sufficiency.allAdultRatioAssessment.evidenceSourceType ?? 'standard_reference'}, distinct flight instances: ${sufficiency.allAdultRatioAssessment.distinctFlightInstanceCount ?? sufficiency.allAdultRatioAssessment.representativeFlightCount ?? 0}, verified: ${sufficiency.allAdultRatioAssessment.evidenceVerified ? 'yes' : 'no'}.`
  );
  limitations.push(
    `Aircraft-seat applicability [${sufficiency.aircraftApplicability.aircraftCategory} — ${sufficiency.aircraftApplicability.verificationStatus}]: ${sufficiency.aircraftApplicability.smallAeroplaneBandLabel}; all-adult revised average (30+ rule): ${sufficiency.aircraftApplicability.allAdultRevisedAllowed ? 'permitted' : 'not permitted'}; passenger sample floor (separate 40-seat / 50× rule): ${sufficiency.aircraftApplicability.passengerSampleFloorRule}.`
  );
  if (
    sufficiency.baggageSufficiency.requiredForSurveyType ||
    sufficiency.baggageSufficiency.actualPieces > 0
  ) {
    const bs = sufficiency.baggageSufficiency;
    const bagMassDesc =
      bs.unroundedMeanKg !== null
        ? `Unrounded mean: ${bs.unroundedMeanKg.toFixed(3)} kg | Proposed standard mass (nearest 0.5 kg): ${
            sufficiency.standardMassEligibility.checkedBaggageMean.proposedStandardMassKg !== null
              ? `${sufficiency.standardMassEligibility.checkedBaggageMean.proposedStandardMassKg.toFixed(1)} kg (Eligible — Pending Authority Approval)`
              : `${bs.roundedStandardMassKg?.toFixed(1) ?? 'N/A'} kg (${sufficiency.standardMassEligibility.checkedBaggageMean.eligibilityStatus})`
          } | Rounding: ${bs.roundingMethodology} | Source: ${bs.calculationSource} | Ref: ${bs.regulatoryRef}.`
        : `No valid checked-baggage measurements (${bs.status}: ${bs.rationale}). Ref: ${bs.regulatoryRef}.`;
    limitations.push(
      `Checked-baggage sufficiency [${bs.status}]: ${bs.actualPieces.toLocaleString()} / ${bs.finalRequiredPieces.toLocaleString()} pieces; GM2 er = ${bs.achievedRelativeAccuracyPct !== null ? `${bs.achievedRelativeAccuracyPct.toFixed(3)}%` : 'N/A'} vs ≤${bs.targetRelativeAccuracyPct.toFixed(2)}%. ${bagMassDesc}`
    );
  }
  limitations.push(
    `Survey statistical sufficiency [${sufficiency.statisticalSufficiency.status}]: ${sufficiency.statisticalSufficiency.summary}`
  );
  limitations.push(
    `Revised standard-mass eligibility: All-Adult (${sufficiency.standardMassEligibility.allAdultMean.eligibilityStatus}), Male (${sufficiency.standardMassEligibility.maleMean.eligibilityStatus}), Female (${sufficiency.standardMassEligibility.femaleMean.eligibilityStatus}), Checked Baggage (${sufficiency.standardMassEligibility.checkedBaggageMean.eligibilityStatus}), Ratio-Weighted All-Adult (${sufficiency.standardMassEligibility.ratioWeightedAllAdultMean.eligibilityStatus}). ${sufficiency.standardMassEligibility.authorityNotice}`
  );
  limitations.push(
    `Sampling probabilities: ${samplingProbabilityDisclosure.disclosureNote}`
  );
  if (
    weighingUnitSummary.pairedAdultInfantUnits > 0 ||
    weighingUnitSummary.legacyStandaloneInfantUnits > 0
  ) {
    limitations.push(
      `Infant / weighing-unit handling: ${weighingUnitSummary.pairedAdultInfantUnits} paired adult-infant unit(s) (${weighingUnitSummary.totalPairedInfants} infant(s) weighed with accompanying adult) and ${weighingUnitSummary.legacyStandaloneInfantUnits} legacy standalone infant record(s) flagged for review. No infant mass is invented or subtracted.`
    );
  }

  if (stats.confidenceInterval.clusterWarning) {
    limitations.push(
      `Flight clustering limitation: ${stats.n.toLocaleString()} observations span ${stats.confidenceInterval.flightClusterCount} distinct flights; intra-flight correlation is not automatically adjusted by simple t-intervals.`
    );
  } else {
    limitations.push(
      `Flight clustering limitation: Observations cover ${stats.confidenceInterval.flightClusterCount} distinct flight(s); cluster correlation should still be assessed in operational review.`
    );
  }

  if (quality.missingDataCount > 0 || quality.protocolIssueCount > 0) {
    limitations.push(
      `Missing information & protocol status: ${quality.missingDataCount} missing-field flag(s) and ${quality.protocolIssueCount} missing/incomplete baggage-inclusion protocol flag(s) detected. Records with Unknown inclusion are never assumed to be Yes.`
    );
  }

  if (quality.calibrationIssueCount > 0) {
    limitations.push(
      `Calibration limitations: ${quality.calibrationIssueCount} calibration or device specification flag(s) exist in the dataset and block survey eligibility where verified calibration is required.`
    );
  }

  limitations.push(
    `Population definition: Active analysis reflects "${selectedPopulationLabel}" under ${eligibilityBasis === 'survey' ? 'Survey-Eligible' : 'Descriptive-Eligible'} rules. Checked baggage is analysed strictly separately.`
  );

  if (!sufficiency.coverageReviewCompleted) {
    limitations.push(
      `Representativeness limitations: Only ${sufficiency.representativenessReviewedCount} of ${sufficiency.representativenessTotalCount} representativeness dimensions have been verified by a survey manager.`
    );
  }

  const unresolvedCritHigh = quality.issues.filter(
    (i) =>
      (i.severity === 'Critical' || i.severity === 'High') &&
      (i.reviewStatus === 'Open' || i.reviewStatus === 'Under Review')
  ).length;
  if (unresolvedCritHigh > 0) {
    limitations.push(
      `Unresolved quality issues: ${unresolvedCritHigh} Critical/High data-quality issue(s) remain Open or Under Review and are excluded from survey-eligible sufficiency.`
    );
  }

  for (const req of sufficiency.outstandingRequirements) {
    if (!limitations.some((l) => l.includes(req))) {
      limitations.push(`Outstanding requirement: ${req}`);
    }
  }

  const evidencePackage = buildEvidencePackageManifest({
    survey,
    organisation,
    surveyMeasurements: surveyPax,
    surveyBaggage: surveyBags,
    flights,
    devices,
    calibrationRecords,
    qualityThresholds,
    plan,
    samplingCalc,
    sufficiency,
    stats,
    bagStats,
    routeComparison: routeCohortResult.rows,
    eligibilityMap,
    quality,
    checklist,
    smartStations,
    stationSamplingEvents,
    stationQueue,
    stationIngestionLogs,
    stationIntegrationSettings,
    auditEvents,
    existingReports,
    methodologySnapshot,
    selectedPopulation,
    eligibilityBasis,
    confidenceLevel: effectiveConfidence,
    datasetSnapshotRef,
    versionNumber,
    generatedAt,
    generatedBy,
  });

  if (evidencePackage.telemetry.totalPendingQueue > 0) {
    limitations.push(
      `Pending gate telemetry: ${evidencePackage.telemetry.totalPendingQueue} Smart Mat measurement(s) remain queued offline and are excluded until synchronised.`
    );
  }
  if (evidencePackage.telemetry.provenance === 'Simulated Gate Telemetry' || evidencePackage.telemetry.provenance === 'Mixed (Simulated & Hardware)') {
    limitations.push(
      `Telemetry provenance: ${evidencePackage.telemetry.provenance}. Simulated station readings represent demonstration/trial telemetry rather than physical airport hardware.`
    );
  }
  if (evidencePackage.calibrationAudit.dynamicMatNoticeRequired) {
    limitations.push(
      'Dynamic weighing device notice: One or more dynamic weighing systems are linked; comparative static-scale validation evidence is required before operational acceptance.'
    );
  }

  const cs = evidencePackage.checklistSummary;
  const reportMeta: GeneratedReport = {
    id:
      packageType === 'CAT.POL.MAB.100(e) Evidence Package'
        ? `${evidencePackage.packageId}-${Date.now().toString(36).slice(-4).toUpperCase()}`
        : `RPT-${survey.referenceId}-${versionNumber.replace(/\./g, '')}-${Date.now().toString(36).toUpperCase()}`,
    surveyId: survey.id,
    surveyName: survey.name,
    surveyReference: survey.referenceId,
    versionNumber,
    methodologyVersion: survey.methodologyVersion || methodologySnapshot.version,
    selectedPopulation,
    selectedPopulationLabel,
    confidenceLevel: effectiveConfidence,
    datasetSnapshotRef,
    generatedAt,
    generatedBy,
    reportingPeriod: `${survey.startDate} to ${survey.endDate}`,
    sampleSufficiencyLabel: `${sufficiency.completionPct.toFixed(1)}% (${sufficiency.actualValidSample.toLocaleString()} / ${sufficiency.requiredSample.toLocaleString()})`,
    totalObservations: stats.n,
    meanKg: stats.mean,
    dataQualityScore: quality.overallScore,
    packageType,
    packageIntegrityDigest: evidencePackage.integrityDigest,
    evidenceReadinessSummary: `${cs.satisfied}/${cs.total} satisfied · ${cs.actionRequired + cs.partial} gaps · ${cs.discrepancies} discrepancies`,
    calibrationValidationStatus: evidencePackage.calibrationAudit.overallStatus,
    mappedExclusionCount: evidencePackage.exclusionMapping.totalEntries,
    telemetryCaptureCount: evidencePackage.telemetry.totalSyncedMeasurements,
    telemetryProvenance: evidencePackage.telemetry.provenance,
    calculationMode,
    regulatoryEdition: methodologySnapshot.regulatoryEdition || EASA_REGULATORY_CONSTANTS.regulatoryEdition,
  };

  return {
    survey,
    reportMeta,
    selectedPopulation,
    selectedPopulationLabel,
    eligibilityBasis,
    confidenceLevel: effectiveConfidence,
    methodologySnapshot,
    datasetSnapshotRef,
    stats,
    bagStats,
    baggageCount: surveyBags.length,
    categoryBreakdown,
    populationCounts: {
      totalRecorded: surveyPax.length,
      descriptiveEligible,
      surveyEligible,
      allAdultEligible,
      maleObserved,
      femaleObserved,
      adultUnspecifiedObserved,
      childrenObserved,
      infantsObserved,
      excluded,
      flagged,
    },
    samplingCalc,
    sufficiency,
    routeComparison: routeCohortResult.rows,
    routeComparisonWarnings: routeCohortResult.warnings,
    dirComparison,
    quality,
    linkedDevices,
    limitations,
    checklist,
    includeDemoBanner,
    evidencePackage,
    calculationMode,
    calculationModeLabel,
    weighingUnitSummary,
    samplingProbabilityDisclosure,
    regulatoryProvenance: {
      framework: methodologySnapshot.frameworkName,
      regulatoryRefs: EASA_REGULATORY_CONSTANTS.regulatoryRefs,
      regulatoryEdition: methodologySnapshot.regulatoryEdition || EASA_REGULATORY_CONSTANTS.regulatoryEdition,
      methodologyVersion: survey.methodologyVersion || methodologySnapshot.version,
      calculationModeLabel,
      authorityNotice:
        'Software-generated survey evidence only; competent authority review remains pending and is never automated.',
    },
  };
}
