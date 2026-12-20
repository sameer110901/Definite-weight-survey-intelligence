export type UserRole =
  | 'Administrator'
  | 'Survey Manager'
  | 'Data Collector'
  | 'Data Analyst'
  | 'Reviewer';

export type SurveyType =
  | 'Passenger Weight Survey'
  | 'Checked Baggage Survey'
  | 'Combined Passenger and Baggage Survey';

export type SurveyStatus =
  | 'Not Started'
  | 'Planning'
  | 'In Progress'
  | 'Target Reached'
  | 'Review Required'
  | 'Archived';

export type PassengerCategory =
  | 'Adult (All)'
  | 'Male'
  | 'Female'
  | 'Child'
  | 'Infant'
  | 'Other';

export type AnalysisPopulation =
  | 'all_adults'
  | 'male'
  | 'female'
  | 'children'
  | 'infants'
  | 'all_recorded';

export type InclusionStatus = 'Yes' | 'No' | 'Unknown';
export type InclusionSource = 'explicit' | 'csv' | 'manual' | 'legacy-unverified';

export type CalculationMode =
  | 'easa_regulatory'
  | 'descriptive_general'
  | 'sensitivity_internal';

export type WeighingUnitType =
  | 'individual'
  | 'adult_with_infant_pair'
  | 'legacy_unverified_infant';

export type SamplingSelectionMethod =
  | 'simple_random'
  | 'systematic_interval'
  | 'stratified'
  | 'convenience'
  | 'all_passengers'
  | 'unknown';

export interface PassengerAgeClassificationConfig {
  childMaxAgeYears: number;
  infantMaxAgeYears: number;
  regulatorySource: string;
  note?: string;
}

export interface APrioriEstimateProvenance {
  sourceType:
    | 'previous_survey'
    | 'pilot_survey'
    | 'published_reference'
    | 'expert_judgement'
    | 'unverified_default';
  sourceSurveyRef?: string;
  sourceDate?: string;
  sourceSampleSize?: number;
  populationSimilarity: 'High' | 'Moderate' | 'Low' | 'Unverified';
  approvedForPlanning: boolean;
  assumptionsNote: string;
}

export interface ClusterAssessment {
  distinctFlightCount: number;
  observationCount: number;
  missingFlightIdentifierCount?: number;
  missingFlightDateCount?: number;
  meanObservationsPerFlight: number;
  maxFlightSharePct: number;
  maxFlightNumber: string | null;
  maxFlightInstanceId?: string | null;
  flightInstanceKeyFormat?: string;
  concentrationLevel: 'Low' | 'Moderate' | 'High' | 'Single Flight' | 'None';
  inferenceMethod: 'Unadjusted (assumes independent observations)';
  clusterAdjustedComputed: false;
  limitations: string[];
}

export interface WeighingUnitSummary {
  totalWeighingUnits: number;
  totalPeopleRepresented: number;
  adultIndividualUnits: number;
  pairedAdultInfantUnits: number;
  totalPairedInfants: number;
  childrenOwnSeatUnits: number;
  legacyStandaloneInfantUnits: number;
  requiresInfantMethodReviewCount: number;
}

export interface SamplingProbabilityDisclosure {
  knownProbabilityCount: number;
  unavailableProbabilityCount: number;
  byMethod: Record<SamplingSelectionMethod, number>;
  classifiedAsSimpleRandom: boolean;
  disclosureNote: string;
}

export type AllAdultRatioMode =
  | 'normal_80_20'
  | 'holiday_50_50'
  | 'alternative_custom';

export type RatioEvidenceSourceKind =
  | 'complete_flight_manifest'
  | 'verified_full_flight_count'
  | 'sampled_survey_observations'
  | 'manual_estimate'
  | 'other_documented_source';

export interface FlightRatioEvidenceRow {
  flightInstanceId: string;
  flightNumber: string;
  flightDate: string;
  routeCode: string;
  direction: 'Outbound' | 'Inbound' | 'Unknown';
  operator?: string;
  adultMaleCount: number;
  adultFemaleCount: number;
  totalAdultCount?: number;
  sourceRef?: string;
  checksumSha256?: string;
  importedAt?: string;
  completenessStatus?: 'Complete' | 'Partial' | 'Incomplete';
  reviewerValidated?: boolean;
  reviewerName?: string;
  validatedAt?: string;
  coverageNotes?: string;
}

export interface FlightRatioDistribution {
  distinctFlightCount: number;
  minMalePct: number;
  medianMalePct: number;
  p84MalePct: number;
  maxMalePct: number;
}

export type AircraftCategory = 'aeroplane' | 'helicopter' | 'other' | 'unknown';

export interface AircraftApplicabilityResult {
  aircraftCategory: AircraftCategory;
  seatingCapacity: number;
  applicableRuleSet: 'easa_aeroplane' | 'requires_source_validation';
  applicable: boolean;
  verificationStatus: 'VERIFIED' | 'UNVERIFIED / REQUIRES SOURCE VALIDATION';
  separateMaleFemaleRevisedAllowed: boolean;
  allAdultRevisedAllowed: boolean;
  smallAeroplaneIncrementKg: number;
  smallAeroplaneBandLabel: string;
  passengerSampleFloor: number | null;
  passengerSampleFloorRule: string;
  notes: string[];
}

export interface AllAdultRatioConfig {
  mode: AllAdultRatioMode;
  evidenceType?: RatioEvidenceSourceKind;
  customMaleSharePct?: number;
  customFemaleSharePct?: number;
  representativeFlightCount?: number;
  observed84thPercentileMalePct?: number;
  evidenceSourceRef?: string;
  justificationNote?: string;
  importedFlightRecords?: FlightRatioEvidenceRow[];
  importedSourceName?: string;
  importedAt?: string;
  importedChecksumSha256?: string;
  reviewerValidated?: boolean;
  reviewerName?: string;
  validatedAt?: string;
  coverageNotes?: string;
}

export interface AllAdultRatioAssessment {
  mode: AllAdultRatioMode;
  modeLabel: string;
  regulatoryRef: string;
  appliedMaleSharePct: number;
  appliedFemaleSharePct: number;
  ratioLabel: string;
  rule84Applied: boolean;
  rule84Required: boolean;
  representativeFlightCount: number;
  minRequiredFlightsForAlternative: number;
  flightCountRequirementMet: boolean | null;
  observed84thPercentileMalePct: number | null;
  conservative84RequirementMet: boolean | null;
  eligibleForAllAdultUse: boolean;
  statusLabel: string;
  assumptions: string[];
  warnings: string[];
  // Stage F3: Ratio-weighted all-adult mass derived from separate Male/Female sample means
  pooledAdultMeanKg?: number | null;
  maleMeanKg?: number | null;
  femaleMeanKg?: number | null;
  ratioWeightedAllAdultMeanUnroundedKg?: number | null;
  ratioWeightedAllAdultMeanRoundedKg?: number | null;
  pooledVsRatioDeltaKg?: number | null;
  ratioWeightedStatus?: 'Valid' | 'Provisional' | 'Unavailable';
  ratioWeightedNote?: string;
  // Stage F4 / F.1.4: Evidence-based alternative ratio provenance
  distinctFlightInstanceCount?: number;
  evidenceCategory?: 'standard_reference' | RatioEvidenceSourceKind;
  evidenceSourceType?:
    | 'standard_reference'
    | 'individual_flight_observations'
    | 'imported_flight_summary'
    | 'manual_entry_unverified'
    | RatioEvidenceSourceKind;
  evidenceVerified?: boolean;
  reviewerValidated?: boolean;
  reviewerApprovalStatus?: 'Approved' | 'Pending Reviewer Validation' | 'Not Required';
  operatorAuthorityApprovalStatus?: string;
  percentileMethodology?: string;
  integrityErrors?: string[];
  duplicateFlightInstanceIds?: string[];
  incompleteFlightCount?: number;
  missingIdentifierFlightCount?: number;
  populationMismatchCount?: number;
  flightRatioDistribution?: FlightRatioDistribution | null;
}

export interface EasaRelativeAccuracyResult {
  formula: 'er = (1.96 × s × 100) / (√n × mean)';
  zCritical: 1.96;
  n: number;
  mean: number | null;
  stdDev: number | null;
  achievedRelativeAccuracyPct: number | null;
  targetRelativeAccuracyPct: number;
  thresholdMet: boolean;
  basisLabel: string;
  clusterLimitationNote: string;
}

export type BaggageSufficiencyStatus =
  | 'NOT REQUIRED'
  | 'NOT PROVIDED'
  | 'INCOMPLETE'
  | 'NOT MET'
  | 'MET'
  | 'REVIEW REQUIRED';

export interface BaggageSufficiencyResult {
  requiredForSurveyType: boolean;
  status: BaggageSufficiencyStatus;
  actualPieces: number;
  excludedOrInvalidPieces: number;
  minimumRequiredPieces: number;
  statisticalSamplePieces: number | null;
  finalRequiredPieces: number;
  unroundedMeanKg: number | null;
  roundedStandardMassKg: number | null;
  roundingMethodology: string;
  calculationSource: string;
  regulatoryRef: string;
  achievedRelativeAccuracyPct: number | null;
  targetRelativeAccuracyPct: number;
  minimumMet: boolean;
  accuracyTargetMet: boolean;
  overallMet: boolean;
  blocksRegulatorySufficiency: boolean;
  rationale: string;
  outstandingNote: string;
}

export type RevisedMassEligibilityStatus =
  | 'Eligible (Pending Authority Approval)'
  | 'Provisional'
  | 'Unavailable';

export interface StatisticalSufficiencyOutcome {
  scope: 'passenger' | 'checked_baggage' | 'combined';
  status: 'Met' | 'Partially Met' | 'Not Met' | 'Incomplete';
  passengerRequired: boolean;
  baggageRequired: boolean;
  allAdultStatMet: boolean | null;
  maleStatMet: boolean | null;
  femaleStatMet: boolean | null;
  baggageStatMet: boolean | null;
  summary: string;
  outstandingStatisticalRequirements: string[];
}

export interface StandardMassCategoryEligibility {
  key:
    | 'allAdultMean'
    | 'maleMean'
    | 'femaleMean'
    | 'checkedBaggageMean'
    | 'ratioWeightedAllAdultMean';
  label: string;
  eligibilityStatus: RevisedMassEligibilityStatus;
  isEligibleForProposal: boolean;
  authorityApprovalStatus: 'Competent Authority Review Pending (Never Automated)';
  unroundedMeanKg: number | null;
  provisionalEstimateKg: number | null;
  proposedStandardMassKg: number | null;
  roundingMethodology: string;
  calculationSource: string;
  regulatoryRef: string;
  missingConditions: string[];
  note: string;
}

export interface RevisedStandardMassEligibilityReport {
  anyRevisedMassEligible: boolean;
  authorityApprovalAutomated: false;
  authorityNotice: string;
  allAdultMean: StandardMassCategoryEligibility;
  maleMean: StandardMassCategoryEligibility;
  femaleMean: StandardMassCategoryEligibility;
  checkedBaggageMean: StandardMassCategoryEligibility;
  ratioWeightedAllAdultMean: StandardMassCategoryEligibility;
}

export interface EquipmentCriterionCheck {
  criterion: 'Capacity' | 'Resolution' | 'Accuracy Specification' | 'Calibration Deviation' | 'Calibration Validity';
  required: string;
  actual: string;
  passed: boolean;
  severity: 'equipment_compliance' | 'measurement_quality_warning' | 'info';
  detail: string;
}

export interface EquipmentComplianceResult {
  deviceId: string;
  appliesPassengerCriteria: boolean;
  compliant: boolean;
  failureLevel: 'none' | 'measurement_quality_warning' | 'equipment_compliance';
  regulatorySource: string;
  regulatoryEdition: string;
  toleranceFormula: string;
  referenceLoadKg: number;
  allowedToleranceAtRefLoadKg: number;
  allowedToleranceAtMinLoadKg: number;
  calibrationValidOnDate: boolean;
  referenceDateUsed: string;
  checks: EquipmentCriterionCheck[];
  findings: string[];
  warnings: string[];
}

export type Direction = 'Outbound' | 'Inbound';
export type Season = 'Winter' | 'Spring' | 'Summer' | 'Autumn';
export type MeasurementMethodType =
  | 'Calibrated static weighing scale'
  | 'Validated dynamic weighing system'
  | 'Approved external measurement dataset'
  | 'Manual data entry';

export type QualityStatus = 'Valid' | 'Warning' | 'Flagged' | 'Excluded';
export type IssueSeverity = 'Critical' | 'High' | 'Medium' | 'Low';
export type IssueReviewStatus =
  | 'Open'
  | 'Under Review'
  | 'Resolved'
  | 'Accepted Exception'
  | 'Excluded';
export type ChecklistStatus = 'Not Started' | 'In Progress' | 'Completed' | 'Not Applicable';

export type NavSection =
  | 'overview'
  | 'projects'
  | 'sampling'
  | 'collection'
  | 'quality'
  | 'analysis'
  | 'compliance'
  | 'reports'
  | 'smart-station'
  | 'settings';

export interface Organisation {
  id: string;
  name: string;
  iataCode: string;
  icaoCode: string;
  regulatoryFramework: string;
  aocReference: string;
  primaryBase: string;
  contactDepartment: string;
}

export interface User {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  department: string;
  active: boolean;
}

export interface Aircraft {
  id: string;
  typeCode: string;
  modelName: string;
  category: 'Widebody' | 'Narrowbody' | 'Regional';
  seatingCapacity: number;
  cabinConfiguration: string;
}

export interface CalibrationRecord {
  id: string;
  deviceId: string;
  certificateRef: string;
  calibrationDate: string;
  expiryDate: string;
  calibratedBy: string;
  maxDeviationKg: number;
  verified: boolean;
}

export interface MeasurementDevice {
  id: string;
  deviceId: string;
  methodType: MeasurementMethodType;
  manufacturer: string;
  model: string;
  unit: 'kg' | 'lb';
  maxCapacityKg: number;
  resolutionKg: number;
  accuracySpecKg: number;
  calibrationDate: string;
  calibrationCertRef: string;
  calibrationExpiryDate: string;
  location: string;
  statusNote?: string;
}

export interface SurveyRoute {
  id: string;
  surveyId: string;
  originAirport: string;
  destinationAirport: string;
  routeCode: string;
  directionScope: 'Both' | Direction;
  flightCategory: 'Long-Haul' | 'Medium-Haul' | 'Short-Haul' | 'Regional';
  season: Season;
  plannedFlights: number;
  targetPassengers: number;
}

export interface Flight {
  id: string;
  surveyId: string;
  airline: string;
  flightNumber: string;
  routeCode: string;
  originAirport: string;
  destinationAirport: string;
  direction: Direction;
  date: string;
  flightDate: string;
  season: Season;
  aircraftType: string;
  actualAircraftType?: string;
  aircraftRegistration?: string;
  seatingCapacity?: number;
  aircraftDataSource?: string;
  aircraftDataVerifiedAt?: string;
  plannedPax: number;
}

export interface PassengerCategoryConfig {
  includeAllAdult: boolean;
  includeMale: boolean;
  includeFemale: boolean;
  includeChildren: boolean;
  includeOther: boolean;
  requireGenderCollection: boolean;
  allAdultRelativeAccuracy: number; // e.g. 0.01 for 1%
  genderRelativeAccuracy: number; // e.g. 0.02 for 2%
}

export interface MethodologyConfig {
  id: string;
  profileName: string;
  version: string; // e.g. 'Definite Weight EASA Methodology Profile v1.0'
  regulatorySource: string; // e.g. 'EASA Air Operations — CAT.POL.MAB.100(e) and applicable AMC/GM'
  regulatoryRevision: string; // e.g. 'User-verified against current applicable rules'
  frameworkName: string; // short label e.g. 'EASA CAT.POL.MAB.100(e)'
  dateChecked: string;
  applicableScope: string;
  largeAircraftSeatThreshold: number; // 40
  largeAircraftMinSample: number; // 2000
  smallAircraftSeatMultiplier: number; // 50
  defaultConfidenceLevel: 90 | 95 | 98 | 99;
  defaultAllAdultRelAccuracy: number; // 0.01
  defaultGenderRelAccuracy: number; // 0.02
  baggageMinSample: number; // 2000
  baggageRelAccuracy: number; // 0.01
  regulatoryEdition?: string;
  calculationMode?: CalculationMode;
  ageClassification?: PassengerAgeClassificationConfig;
}

export interface Survey {
  id: string;
  referenceId: string;
  name: string;
  organisation: string;
  description: string;
  owner: string;
  department: string;
  startDate: string;
  endDate: string;
  surveyType: SurveyType;
  status: SurveyStatus;
  aircraftType: string;
  aircraftCategory?: AircraftCategory;
  aircraftCategoryConfirmed?: boolean;
  seatingCapacity: number;
  cabinConfiguration: string;
  flightCategory: 'Long-Haul' | 'Medium-Haul' | 'Short-Haul' | 'Regional';
  operatingSeason: Season;
  routes: SurveyRoute[];
  categoryConfig: PassengerCategoryConfig;
  primaryMethod: MeasurementMethodType;
  deviceIds: string[];
  methodologyVersion: string;
  methodologySnapshot?: MethodologyConfig;
  requireVerifiedCalibration?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CorrectionEntry {
  id: string;
  timestamp: string;
  userId: string;
  userName: string;
  field: string;
  previousValue: string;
  newValue: string;
  reason: string;
}

export interface PassengerMeasurement {
  id: string;
  surveyId: string;
  date: string;
  time: string;
  flightNumber: string;
  originAirport: string;
  destinationAirport: string;
  routeCode: string;
  direction: Direction;
  season: Season;
  aircraftType: string;
  passengerCategory: PassengerCategory;
  measuredMassKg: number;
  originalMassKg: number;
  unit: 'kg' | 'lb' | string;
  rawImportUnit?: string;
  personalBelongingsIncluded: InclusionStatus;
  handBaggageIncluded: InclusionStatus;
  inclusionSource?: InclusionSource;
  deviceId: string;
  operatorId: string;
  measurementLocation: string;
  calibrationStatus: 'Verified' | 'Expired' | 'Missing' | 'Unverified';
  notes: string;
  qualityStatus: QualityStatus;
  isFlagged: boolean;
  isExcluded: boolean;
  correctionHistory: CorrectionEntry[];
  createdAt: string;
  // Optional Smart Measurement Station metadata (backward-compatible)
  flightId?: string;
  stationId?: string;
  sessionId?: string;
  combinedMassKg?: number;
  measurementTimestamp?: string;
  captureSource?: 'manual' | 'csv' | 'smart-station-simulated' | 'smart-station-hardware';
  sensorStatus?: 'Connected' | 'Disconnected' | 'Fault' | 'Overload';
  stabilityStatus?: 'Stable' | 'Unstable' | 'TimedOut';
  validationStatus?: 'Accepted' | 'Rejected' | 'Flagged';
  samplingStatus?: 'Selected' | 'Declined' | 'Unavailable' | 'Protocol-Exempt';
  synchronisationStatus?: 'Synced' | 'Queued-Offline' | 'Retrying' | 'Rejected' | 'Duplicate-Ignored';
  hardwareVersion?: string;
  firmwareVersion?: string;
  softwareVersion?: string;
  exclusionReason?: string;
  // Optional Stage 1 paired weighing-unit & sampling probability metadata (backward-compatible)
  weighingUnitType?: WeighingUnitType;
  pairedInfantCount?: number;
  peopleRepresentedCount?: number;
  pairedGroupId?: string;
  occupiesOwnSeat?: boolean;
  legacyInfantReviewFlag?: boolean;
  selectionMethod?: SamplingSelectionMethod;
  samplingStratum?: string;
  selectionProbability?: number | null;
  samplingEligible?: boolean;
  selectionOutcome?: 'selected' | 'declined' | 'unavailable' | 'not_selected' | 'unknown';
  samplingTimestamp?: string;
}

export interface BaggageMeasurement {
  id: string;
  surveyId: string;
  baggageId: string;
  date: string;
  flightNumber: string;
  originAirport: string;
  destinationAirport: string;
  routeCode: string;
  direction: Direction;
  season: Season;
  locationType: 'Departure' | 'Arrival';
  weightKg: number;
  originalWeightKg: number;
  bagsPerPassenger?: number;
  deviceId: string;
  calibrationStatus: 'Verified' | 'Expired' | 'Missing' | 'Unverified';
  notes: string;
  isExcluded: boolean;
  correctionHistory: CorrectionEntry[];
  createdAt: string;
}

export interface SamplingAllocationRow {
  id: string;
  flightGroup: string;
  routeCode: string;
  direction: 'Both' | Direction;
  season: Season;
  airportLocation: string;
  passengerCategory: string;
  plannedFlights: number;
  targetPassengers: number;
  dateWindow: string;
}

export interface SamplingPlan {
  id: string;
  surveyId: string;
  seatingCapacity: number;
  expectedPassengerCount: number;
  estimatedMeanKg: number;
  estimatedStdDevKg: number;
  confidenceLevel: 90 | 95 | 98 | 99;
  targetRelativeAccuracy: number; // e.g. 0.01
  genderRelativeAccuracy: number; // e.g. 0.02
  includeSeparateGenderTargets: boolean;
  maleEstimatedMeanKg: number;
  maleEstimatedStdDevKg: number;
  femaleEstimatedMeanKg: number;
  femaleEstimatedStdDevKg: number;
  surveyPopulation: string;
  primaryCategory: PassengerCategory;
  numberOfRoutes: number;
  expectedFlights: number;
  expectedPassengersPerFlight: number;
  baggageEstimatedMeanKg: number;
  baggageEstimatedStdDevKg: number;
  baggageTargetRelAccuracy: number;
  baggageMinimumSample: number;
  allocations: SamplingAllocationRow[];
  updatedAt: string;
  calculationMode?: CalculationMode;
  aPrioriProvenance?: APrioriEstimateProvenance;
  allAdultRatioConfig?: AllAdultRatioConfig;
}

export interface QualityThresholds {
  minAdultMassKg: number;
  maxAdultMassKg: number;
  minChildMassKg: number;
  maxChildMassKg: number;
  minInfantMassKg: number;
  maxInfantMassKg: number;
  minBaggageMassKg: number;
  maxBaggageMassKg: number;
  maxDecimalPlaces: number;
  duplicateWindowMinutes: number;
  requiredResolutionKg: number;
  requiredAccuracyKg: number;
  minRouteSharePct: number;
  weights: {
    completeness: number;
    validity: number;
    uniqueness: number;
    calibration: number;
    coverage: number;
  };
}

export interface IssueOverrideRecord {
  issueId: string;
  status: IssueReviewStatus;
  reviewerId: string;
  reviewerName: string;
  reason: string;
  timestamp: string;
  originalIssue: string;
  resolutionDecision: string;
}

export interface RepresentativenessReviewState {
  reviewed: boolean;
  reviewerName: string;
  reviewedAt: string;
  notes: string;
}

export interface RepresentativenessAssessmentItem {
  key: string;
  label: string;
  metricSummary: string;
  riskLevel: 'Low' | 'Moderate' | 'High';
  detail: string;
  reviewed: boolean;
  reviewerName?: string;
  reviewedAt?: string;
  notes?: string;
}

export interface DataQualityIssue {
  id: string;
  surveyId: string;
  measurementId: string;
  recordType: 'Passenger' | 'Baggage' | 'Survey';
  category:
    | 'Missing Information'
    | 'Measurement Validation'
    | 'Duplicate Detection'
    | 'Calibration Check'
    | 'Survey Representativeness';
  severity: IssueSeverity;
  description: string;
  recommendedAction: string;
  reviewStatus: IssueReviewStatus;
  overrideRecord?: IssueOverrideRecord;
}

export interface DataQualitySummary {
  overallScore: number;
  componentScores: {
    completeness: number;
    validity: number;
    uniqueness: number;
    calibration: number;
    coverage: number;
  };
  totalRecords: number;
  validRecords: number;
  warningRecords: number;
  flaggedRecords: number;
  excludedRecords: number;
  duplicateCount: number;
  missingDataCount: number;
  calibrationIssueCount: number;
  protocolIssueCount: number;
  failedRules: string[];
  warnings: string[];
  recommendedActions: string[];
  issues: DataQualityIssue[];
  representativenessItems: RepresentativenessAssessmentItem[];
}

export interface MeasurementEligibilityResult {
  measurementId: string;
  descriptiveEligible: boolean;
  surveyEligible: boolean;
  allAdultEligible: boolean;
  baggageInclusionStatus: {
    personalBelongings: InclusionStatus;
    handBaggage: InclusionStatus;
    source: InclusionSource;
    protocolVerified: boolean;
  };
  calibrationStatus: 'Verified' | 'Expired' | 'Missing' | 'Unverified';
  blockingIssues: string[];
  warningIssues: string[];
  explanation: string;
  hasReviewerOverride: boolean;
  overrideRecords: IssueOverrideRecord[];
  equipmentCompliance?: EquipmentComplianceResult;
}

export interface ConfidenceIntervalResult {
  n: number;
  mean: number | null;
  stdDev: number | null;
  standardError: number | null;
  confidenceLevel: 90 | 95 | 98 | 99;
  tCritical: number | null;
  marginOfError: number | null;
  relativeMarginOfErrorPct: number | null;
  lowerBound: number | null;
  upperBound: number | null;
  clusterWarning: boolean;
  flightClusterCount: number;
  clusterAssessment?: ClusterAssessment;
}

export interface StatisticalAnalysis {
  n: number;
  mean: number | null;
  median: number | null;
  mode: number | null;
  min: number | null;
  max: number | null;
  range: number | null;
  stdDev: number | null;
  variance: number | null;
  standardError: number | null;
  cvPct: number | null;
  q1: number | null;
  q3: number | null;
  iqr: number | null;
  lowerWhisker: number | null;
  upperWhisker: number | null;
  outliers: number[];
  confidenceInterval: ConfidenceIntervalResult;
  histogramBins: {
    label: string;
    min: number;
    max: number;
    count: number;
    density: number;
    cumulativePct: number;
  }[];
}

export interface CategoryBreakdownRow {
  population: AnalysisPopulation;
  label: string;
  n: number;
  mean: number | null;
  stdDev: number | null;
  ciLower: number | null;
  ciUpper: number | null;
}

export interface RouteComparisonRow {
  cohortKey: string;
  surveyId: string;
  surveyReference: string;
  surveyName: string;
  organisation: string;
  routeCode: string;
  aircraftType: string;
  cabinConfiguration: string;
  seatingCapacity: number;
  period: string;
  seasons: string[];
  directions: string[];
  method: MeasurementMethodType | string;
  population: AnalysisPopulation;
  populationLabel: string;
  methodologyVersion: string;
  n: number;
  mean: number | null;
  stdDev: number | null;
  ciLower: number | null;
  ciUpper: number | null;
  relMarginPct: number | null;
  targetSample: number;
  coveragePct: number;
}

export interface EvidenceDocument {
  id: string;
  title: string;
  referenceCode: string;
  documentType: 'Procedure' | 'Calibration Certificate' | 'Pilot Report' | 'Data Export' | 'Review Sign-off';
  addedAt: string;
  addedBy: string;
  notes: string;
}

export interface ComplianceChecklistItem {
  id: string;
  surveyId: string;
  order: number;
  title: string;
  description: string;
  regulatoryRef: string;
  status: ChecklistStatus;
  responsiblePerson: string;
  updatedAt: string;
  documents: EvidenceDocument[];
}

export interface GeneratedReport {
  id: string;
  surveyId: string;
  surveyName: string;
  surveyReference: string;
  versionNumber: string;
  methodologyVersion: string;
  selectedPopulation: AnalysisPopulation;
  selectedPopulationLabel: string;
  confidenceLevel: 90 | 95 | 98 | 99;
  datasetSnapshotRef: string;
  generatedAt: string;
  generatedBy: string;
  reportingPeriod: string;
  sampleSufficiencyLabel: string;
  totalObservations: number;
  meanKg: number | null;
  dataQualityScore: number;
  packageType?: 'Standard Survey Report' | 'CAT.POL.MAB.100(e) Evidence Package';
  packageIntegrityDigest?: string;
  evidenceReadinessSummary?: string;
  calibrationValidationStatus?: 'All Verified' | 'Warnings Present' | 'Defects Detected' | 'No Devices Linked';
  mappedExclusionCount?: number;
  telemetryCaptureCount?: number;
  telemetryProvenance?: TelemetryProvenance;
  calculationMode?: CalculationMode;
  regulatoryEdition?: string;
  calculationRunRef?: string;
}

export interface AuditEvent {
  id: string;
  timestamp: string;
  userId: string;
  userName: string;
  userRole: UserRole;
  surveyId?: string;
  actionType:
    | 'Survey Created'
    | 'Survey Updated'
    | 'Survey Duplicated'
    | 'Survey Archived'
    | 'Survey Deleted'
    | 'Sampling Plan Saved'
    | 'Data Imported'
    | 'Measurement Added'
    | 'Measurement Edited'
    | 'Measurement Flagged'
    | 'Quality Review Updated'
    | 'Representativeness Reviewed'
    | 'Checklist Updated'
    | 'Report Generated'
    | 'Evidence Package Generated'
    | 'Settings Updated'
    | 'Workspace Imported'
    | 'Schema Migrated'
    | 'Demo Reset'
    | 'Station Registered'
    | 'Station Updated'
    | 'Station Synced'
    | 'Station Rejected'
    | 'Station Diagnostics'
    | 'Station Data Purged';
  entityId: string;
  summary: string;
  previousValue?: string;
  newValue?: string;
}

export interface RegulatorySourceEntry {
  id: string;
  title: string;
  reference: string;
  version: string;
  publicationDate: string;
  effectiveDate: string;
  applicableCalculation: string;
  verificationDate: string;
  reviewer: string;
  openQuestions: string;
  verifiedStatus: 'Verified' | 'Needs Legal/Authority Review' | 'Informational';
}

export interface AppSettings {
  preferredMassUnit: 'kg' | 'lb';
  retentionDays: number;
  showMethodologyFormulasByDefault: boolean;
  includeDemoBannerInExports: boolean;
  defaultExportFormat: 'PDF' | 'CSV' | 'Excel-CSV';
  qualityThresholds: QualityThresholds;
  methodology: MethodologyConfig;
  methodologyProfiles: MethodologyConfig[];
  regulatorySources?: RegulatorySourceEntry[];
}

// ============================================================================
// SMART MEASUREMENT STATION TYPES
// ============================================================================

export type SmartStationStatus =
  | 'ONLINE'
  | 'OFFLINE'
  | 'MEASURING'
  | 'WAITING FOR PASSENGER'
  | 'SYNCHRONISING'
  | 'ERROR'
  | 'MAINTENANCE';

export type StationOperatingMode = 'SIMULATOR' | 'REAL_HARDWARE';

export type StationSamplingMethod = 'random' | 'interval' | 'stratified';

export interface StationSamplingRule {
  method: StationSamplingMethod;
  mode: 'SAMPLE_ONLY' | 'ALL_PASSENGERS';
  probability: number; // 0..1 for random sampling
  intervalN: number; // e.g., every N-th passenger
  randomStartOffset: number; // random starting index 1..intervalN
}

export interface StationStabilityConfig {
  windowMs: number; // provisional 2000-3000 ms
  maxSpreadKg: number; // e.g., 0.3 kg across window
  minLoadKg: number; // e.g., 10.0 kg occupied threshold
  overloadKg: number; // provisional 250.0 kg max capacity
  zeroToleranceKg: number; // e.g., 0.3 kg max zero drift
  samplingRateHz: number; // e.g., 10 Hz
}

export interface SmartStation {
  stationId: string;
  stationName: string;
  airport: string;
  boardingGate: string;
  deviceId: string; // references MeasurementDevice.deviceId
  hardwareModel: string;
  hardwareVersion: string;
  firmwareVersion: string;
  softwareVersion: string;
  connectivityStatus: 'Online' | 'Offline';
  operationalStatus: SmartStationStatus;
  maintenanceStatus: 'Operational' | 'Maintenance' | 'Disabled';
  operatingMode: StationOperatingMode;
  currentSurveyId: string;
  currentFlightId: string;
  samplingRule: StationSamplingRule;
  stabilityConfig: StationStabilityConfig;
  lastHeartbeat: string;
  lastSuccessfulSync: string;
  lastError: string | null;
  zeroOffsetKg: number;
  currentRawWeightKg: number;
  sensorConnected: boolean;
  scannerConnected: boolean;
  cpuHealthy: boolean;
  simulated: boolean;
}

export interface StationSamplingEvent {
  id: string;
  surveyId: string;
  flightId: string;
  stationId: string;
  timestamp: string;
  selectionMethod: StationSamplingMethod;
  eligibleCount: number;
  selectedCount: number;
  measuredCount: number;
  declinedCount: number;
  unavailableCount: number;
  excludedCount: number;
  notSelectedCount: number;
}

export interface StationQueuedRecord {
  idempotencyKey: string;
  measurementId: string;
  sessionId: string;
  stationId: string;
  surveyId: string;
  flightId: string;
  payload: PassengerMeasurement;
  queuedAt: string;
  attempts: number;
  nextRetryAt: string;
  lastError: string | null;
  status: 'Pending' | 'Retrying' | 'Synced' | 'Rejected' | 'Duplicate-Ignored';
}

export interface StationIngestionLog {
  id: string;
  timestamp: string;
  stationId: string;
  endpoint: string;
  method: 'GET' | 'POST';
  idempotencyKey: string;
  measurementId?: string;
  httpStatus: number;
  outcome: 'Accepted' | 'Duplicate' | 'Rejected' | 'Offline-Queued' | 'Synced' | 'Heartbeat' | 'Error';
  message: string;
  simulated: boolean;
}

export interface StationIntegrationSettings {
  defaultOperatingMode: StationOperatingMode;
  backendBaseUrl: string;
  apiKeyConfigured: boolean;
  requireTls: boolean;
  pollingIntervalMs: number;
  scannerDriverConfigured: boolean;
  loadCellDriverConfigured: boolean;
  retentionDays: number;
  privacyNoticeText: string;
  airlineProtocolName: string;
  requireSeatAuthorisation: boolean;
  allowAircraftRegistration: boolean;
  realTimeTransport:
    | 'BroadcastChannel + Polling Fallback'
    | 'Express SSE + Polling Fallback'
    | 'Polling Only';
}

export type ServerProbeStatus =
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
  status: ServerProbeStatus;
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
  kind: 'register' | 'heartbeat' | 'measurement' | 'diagnostics' | 'upstream_pull';
  receivedAt: string;
  stationId: string;
  source: 'inbound_hardware' | 'upstream_api';
  payload: Record<string, unknown>;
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

export interface SanitisedBoardingPassData {
  format: 'IATA_BCBP_M1' | 'TEST_JSON';
  airlineCode: string;
  flightNumber: string;
  flightDate: string;
  origin: string;
  destination: string;
  seat?: string;
  cabinClass?: string;
  discardedFields: string[];
  privacyNote: string;
}

// ============================================================================
// EASA CAT.POL.MAB.100(e) AUTOMATED EVIDENCE PACKAGE TYPES
// ============================================================================

export type TelemetryProvenance =
  | 'No Gate Telemetry'
  | 'Simulated Gate Telemetry'
  | 'Mixed (Simulated & Hardware)'
  | 'Hardware Telemetry';

export type CalibrationValidationStatus =
  | 'Valid'
  | 'Expiring Soon'
  | 'Expired'
  | 'Missing Certificate'
  | 'Unverified Log'
  | 'Out of Tolerance'
  | 'Unregistered';

export interface DeviceCalibrationAuditRow {
  deviceId: string;
  manufacturer: string;
  model: string;
  methodType: string;
  location: string;
  isLinkedToSurvey: boolean;
  linkedStationIds: string[];
  isDynamicMat: boolean;
  certificateRef: string;
  calibrationDate: string;
  expiryDate: string;
  calibratedBy: string;
  maxDeviationKg: number | null;
  accuracySpecKg: number | null;
  resolutionKg: number | null;
  maxCapacityKg: number | null;
  verifiedLogRecord: boolean;
  matchingCalibrationRecordId: string | null;
  surveyWindowCovered: boolean;
  daysUntilExpiry: number | null;
  affectedPassengerCount: number;
  affectedBaggageCount: number;
  outOfWindowMeasurementCount: number;
  status: CalibrationValidationStatus;
  findings: string[];
  mappedChecklistOrders: number[];
  easaEquipmentCompliance?: EquipmentComplianceResult;
}

export interface CalibrationAuditSummary {
  referenceDate: string;
  overallStatus: 'All Verified' | 'Warnings Present' | 'Defects Detected' | 'No Devices Linked';
  totalAuditedDevices: number;
  validCount: number;
  warningCount: number;
  defectCount: number;
  totalAffectedMeasurements: number;
  blockedByCalibrationCount: number;
  dynamicMatNoticeRequired: boolean;
  rows: DeviceCalibrationAuditRow[];
}

export type ExclusionCategoryCode =
  | 'MANUAL_EXCLUSION'
  | 'CALIBRATION_DEFECT'
  | 'UNKNOWN_INCLUSION'
  | 'PROTOCOL_NON_COMPLIANCE'
  | 'MISSING_METADATA'
  | 'IMPLAUSIBLE_OR_ZERO_MASS'
  | 'UNIT_UNNORMALISED'
  | 'DUPLICATE_RECORD'
  | 'OUT_OF_SCOPE_OR_CAPACITY'
  | 'GATE_TELEMETRY_REJECTION'
  | 'SAMPLING_NON_RESPONSE'
  | 'CATEGORY_SEPARATION'
  | 'BAG_EXCLUDED';

export type ExclusionEntryClass =
  | 'Excluded / Ineligible'
  | 'Gate Rejected'
  | 'Non-Response (No Replacement)'
  | 'Cohort Separation (Retained)'
  | 'Reviewer Override (Accepted)';

export interface ExclusionAuditEntry {
  id: string;
  recordType: 'Passenger' | 'Baggage' | 'Gate Rejection' | 'Sampling Non-Response';
  recordId: string;
  flightNumber: string;
  date: string;
  stationId?: string;
  deviceId?: string;
  passengerCategory?: PassengerCategory;
  originalMassKg: number | null;
  measuredMassKg: number | null;
  unit?: string;
  exclusionClass: ExclusionEntryClass;
  categoryCode: ExclusionCategoryCode;
  categoryLabel: string;
  reasonSummary: string;
  blockingIssues: string[];
  reviewStatus: string;
  reviewerName?: string;
  reviewedAt?: string;
  mappedChecklistOrders: number[];
  regulatoryRef: string;
  auditTrailCount: number;
}

export interface ExclusionCategoryRollup {
  categoryCode: ExclusionCategoryCode;
  categoryLabel: string;
  exclusionClass: ExclusionEntryClass;
  count: number;
  mappedChecklistOrders: number[];
  regulatoryRef: string;
  sampleRecordIds: string[];
}

export interface ExclusionMappingSummary {
  totalEntries: number;
  ineligiblePassengerCount: number;
  explicitlyExcludedCount: number;
  gateRejectedCount: number;
  samplingDeclinedCount: number;
  samplingUnavailableCount: number;
  retainedOutlierCount: number;
  retainedOutlierRecordIds: string[];
  reviewerOverrideCount: number;
  baggageExcludedCount: number;
  cohortSeparatedNonAdultCount: number;
  entries: ExclusionAuditEntry[];
  rollups: ExclusionCategoryRollup[];
  byChecklistOrder: Record<number, { count: number; categories: string[]; recordIds: string[] }>;
}

export interface SmartMatTelemetryStationSnapshot {
  stationId: string;
  stationName: string;
  airport: string;
  boardingGate: string;
  deviceId: string;
  hardwareModel: string;
  hardwareVersion: string;
  firmwareVersion: string;
  softwareVersion: string;
  operatingMode: StationOperatingMode;
  simulated: boolean;
  connectivityStatus: 'Online' | 'Offline';
  operationalStatus: SmartStationStatus;
  maintenanceStatus: 'Operational' | 'Maintenance' | 'Disabled';
  currentFlightNumber: string;
  samplingRuleSummary: string;
  stabilityWindowMs: number;
  maxSpreadKg: number;
  overloadKg: number;
  samplingRateHz: number;
  zeroOffsetKg: number;
  zeroToleranceKg: number;
  zeroDriftWithinTolerance: boolean;
  sensorConnected: boolean;
  scannerConnected: boolean;
  cpuHealthy: boolean;
  lastHeartbeat: string;
  lastSuccessfulSync: string;
  lastError: string | null;
  syncedMeasurementsCount: number;
  pendingQueueCount: number;
  retryingQueueCount: number;
  rejectedLogCount: number;
  duplicateLogCount: number;
  telemetryStatus: 'Nominal' | 'Attention' | 'Fault / Maintenance';
}

export interface GateTelemetrySnapshot {
  ingestedAt: string;
  transportMode: string;
  provenance: TelemetryProvenance;
  linkedStationsCount: number;
  onlineStationsCount: number;
  offlineStationsCount: number;
  faultOrMaintenanceCount: number;
  totalSyncedMeasurements: number;
  totalPendingQueue: number;
  totalRejectedAtGate: number;
  totalDuplicatesBlocked: number;
  totalDeclinedNoReplacement: number;
  totalUnavailableNoReplacement: number;
  totalSelectedForSampling: number;
  totalEligibleObserved: number;
  nonResponseRatePct: number | null;
  piiStrippingVerified: boolean;
  privacyProtocolSummary: string;
  stations: SmartMatTelemetryStationSnapshot[];
  recentLogs: StationIngestionLog[];
  queuedRecords: StationQueuedRecord[];
  samplingEvents: StationSamplingEvent[];
}

export type AutomatedCheckStatus =
  | 'Satisfied'
  | 'Partial / In Progress'
  | 'Action Required'
  | 'Manual Attestation Required'
  | 'Not Applicable';

export interface DynamicChecklistEvidenceItem {
  order: number;
  itemId: string;
  title: string;
  description: string;
  regulatoryRef: string;
  manualStatus: ChecklistStatus;
  responsiblePerson: string;
  updatedAt: string;
  attachedDocuments: EvidenceDocument[];
  automatedStatus: AutomatedCheckStatus;
  recommendedManualStatus: ChecklistStatus;
  automatedFinding: string;
  automatedMetrics: { label: string; value: string }[];
  autoEvidenceRefs: string[];
  mappedExclusionCount: number;
  mappedExclusionCategories: string[];
  mappedExclusionIds: string[];
  mappedCalibrationDefects: number;
  discrepancyWarning: string | null;
  recommendedAction: string | null;
}

export type PackageReadinessTier =
  | 'Documentation Gates Satisfied — Awaiting Authority Review'
  | 'Manual Sign-Off Pending'
  | 'Action Required — Evidence Gaps Open'
  | 'Blocked — Critical Calibration or QA Defects';

export interface EvidencePackageSignOff {
  role: string;
  nominatedPerson: string;
  department: string;
  status: 'Pending Signature' | 'Awaiting Independent Review';
}

export interface EvidencePackageManifest {
  packageId: string;
  standard: 'EASA CAT.POL.MAB.100(e)';
  assembledAt: string;
  assembledBy: string;
  organisationName: string;
  aocReference: string;
  integrityAlgorithm: 'SHA-256';
  integrityDigest: string;
  canonicalPayloadBytes: number;
  datasetSnapshotRef: string;
  readinessTier: PackageReadinessTier;
  authorityStatusNotice: string;
  mandatoryDisclaimer: string;
  sectionsIncluded: { id: string; title: string; recordCount: number }[];
  checklistSummary: {
    total: number;
    satisfied: number;
    partial: number;
    actionRequired: number;
    manualRequired: number;
    notApplicable: number;
    manualCompleted: number;
    discrepancies: number;
  };
  telemetry: GateTelemetrySnapshot;
  calibrationAudit: CalibrationAuditSummary;
  exclusionMapping: ExclusionMappingSummary;
  dynamicChecklist: DynamicChecklistEvidenceItem[];
  chainOfCustodyEvents: AuditEvent[];
  totalAuditEventCount: number;
  signOffBlocks: EvidencePackageSignOff[];
}

export interface AppState {
  schemaVersion: number;
  organisation: Organisation;
  users: User[];
  currentUserId: string;
  surveys: Survey[];
  activeSurveyId: string;
  flights: Flight[];
  aircraftFleet: Aircraft[];
  devices: MeasurementDevice[];
  calibrationRecords: CalibrationRecord[];
  samplingPlans: Record<string, SamplingPlan>;
  passengerMeasurements: PassengerMeasurement[];
  baggageMeasurements: BaggageMeasurement[];
  issueOverrides: Record<string, IssueOverrideRecord>;
  representativenessReviews: Record<string, Record<string, RepresentativenessReviewState>>;
  checklistBySurvey: Record<string, ComplianceChecklistItem[]>;
  reports: GeneratedReport[];
  auditEvents: AuditEvent[];
  settings: AppSettings;
  // Smart Measurement Station collections
  smartStations: SmartStation[];
  stationSamplingEvents: StationSamplingEvent[];
  stationQueue: StationQueuedRecord[];
  stationIngestionLogs: StationIngestionLog[];
  stationIntegrationSettings: StationIntegrationSettings;
}
