import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  buildGateTelemetrySnapshot,
  canonicalJsonStringify,
  exportCalibrationAuditCsv,
  exportExclusionRegisterCsv,
  sha256Hex,
  validateSurveyCalibrationLogs,
} from './evidencePackage';
import { buildSurveyReportBundle } from './reporting';
import { generateSurveyPdfBlob } from './pdfReport';
import { evaluateSurveyDataQuality } from './dataQuality';
import { evaluateSurveyMeasurementEligibilities } from './selectors';
import { createDemoAppState } from '../data/seedData';
import type {
  CalibrationRecord,
  GeneratedReport,
  MeasurementDevice,
  PassengerMeasurement,
  SmartStation,
  StationIngestionLog,
} from '../types/domain';

function buildFullBundleForSurvey(
  surveyId: string,
  overrides: {
    extraReports?: GeneratedReport[];
    extraLogs?: StationIngestionLog[];
    extraStations?: SmartStation[];
    confidenceLevel?: 90 | 95 | 98 | 99;
    generatedAt?: string;
  } = {}
) {
  const demo = createDemoAppState();
  const survey = demo.surveys.find((s) => s.id === surveyId);
  assert.ok(survey, `Survey ${surveyId} must exist in seed data`);

  const pax = demo.passengerMeasurements.filter((m) => m.surveyId === surveyId);
  const bags = demo.baggageMeasurements.filter((b) => b.surveyId === surveyId);
  const quality = evaluateSurveyDataQuality(
    survey,
    pax,
    bags,
    demo.devices,
    demo.calibrationRecords,
    demo.settings.qualityThresholds,
    demo.issueOverrides
  );
  const eligMap = evaluateSurveyMeasurementEligibilities(pax, {
    survey,
    devices: demo.devices,
    thresholds: demo.settings.qualityThresholds,
    issues: quality.issues,
  });

  return {
    demo,
    bundle: buildSurveyReportBundle({
      survey,
      allSurveys: demo.surveys,
      allMeasurements: demo.passengerMeasurements,
      allBaggage: demo.baggageMeasurements,
      samplingPlans: demo.samplingPlans,
      eligibilityMap: eligMap,
      eligibilityBySurvey: { [surveyId]: eligMap },
      quality,
      methodology: survey.methodologySnapshot || demo.settings.methodology,
      devices: demo.devices,
      checklist: demo.checklistBySurvey[surveyId] || [],
      representativenessReviews: demo.representativenessReviews[surveyId],
      selectedPopulation: 'all_adults',
      eligibilityBasis: 'survey',
      confidenceLevel: overrides.confidenceLevel ?? 95,
      versionNumber: '1.1',
      generatedBy: 'Compliance Architect QA',
      generatedAt: overrides.generatedAt ?? '2026-12-17T10:00:00.000Z',
      organisation: demo.organisation,
      flights: demo.flights,
      calibrationRecords: demo.calibrationRecords,
      qualityThresholds: demo.settings.qualityThresholds,
      smartStations: [...demo.smartStations, ...(overrides.extraStations || [])],
      stationSamplingEvents: demo.stationSamplingEvents,
      stationQueue: demo.stationQueue,
      stationIngestionLogs: [...(overrides.extraLogs || []), ...demo.stationIngestionLogs],
      stationIntegrationSettings: demo.stationIntegrationSettings,
      auditEvents: demo.auditEvents,
      existingReports: [...demo.reports, ...(overrides.extraReports || [])],
      packageType: 'CAT.POL.MAB.100(e) Evidence Package',
    }),
  };
}

test('Evidence 1: sha256Hex matches Node crypto SHA-256 and canonicalJsonStringify is key-order invariant', () => {
  const vectors = [
    '',
    'abc',
    'Definite Weight — EASA CAT.POL.MAB.100(e)',
    'TÜV Süd — MUC–BKK Prüfprotokoll 2026 ✓',
    'A'.repeat(250) + '—' + '9'.repeat(130),
  ];

  for (const input of vectors) {
    const expected = createHash('sha256').update(input, 'utf8').digest('hex');
    assert.equal(sha256Hex(input), expected, `Mismatch for input length ${input.length}`);
  }

  const objA = { b: 2, a: [3, { y: true, x: 'hello' }], c: undefined };
  const objB = { a: [3, { x: 'hello', y: true }], b: 2 };
  assert.equal(canonicalJsonStringify(objA), canonicalJsonStringify(objB));
  assert.equal(sha256Hex(canonicalJsonStringify(objA)), sha256Hex(canonicalJsonStringify(objB)));
});

test('Evidence 2: Integrity digest is deterministic across wall-clock timestamps and changes when cohort changes', () => {
  const r1 = buildFullBundleForSurvey('srv-muc-bkk', {
    confidenceLevel: 95,
    generatedAt: '2026-12-17T08:00:00.000Z',
  }).bundle.evidencePackage;
  const r2 = buildFullBundleForSurvey('srv-muc-bkk', {
    confidenceLevel: 95,
    generatedAt: '2026-12-18T19:45:12.000Z',
  }).bundle.evidencePackage;
  const r3 = buildFullBundleForSurvey('srv-muc-bkk', {
    confidenceLevel: 99,
    generatedAt: '2026-12-17T08:00:00.000Z',
  }).bundle.evidencePackage;

  assert.equal(r1.integrityDigest.length, 64);
  assert.equal(r1.integrityDigest, r2.integrityDigest);
  assert.notEqual(r1.integrityDigest, r3.integrityDigest);
});

test('Evidence 3: Calibration audit validates MUC-BKK cleanly and flags MUC-PEK + synthetic edge cases', () => {
  const bkkAudit = buildFullBundleForSurvey('srv-muc-bkk').bundle.evidencePackage.calibrationAudit;
  assert.equal(bkkAudit.overallStatus, 'All Verified');
  assert.equal(bkkAudit.defectCount, 0);
  assert.ok(bkkAudit.validCount >= 2);

  const pekAudit = buildFullBundleForSurvey('srv-muc-pek').bundle.evidencePackage.calibrationAudit;
  assert.equal(pekAudit.overallStatus, 'Defects Detected');
  const sc04 = pekAudit.rows.find((r) => r.deviceId === 'DW-SC-04');
  const sc05 = pekAudit.rows.find((r) => r.deviceId === 'DW-SC-05');
  assert.equal(sc04?.status, 'Expired');
  assert.equal(sc04?.affectedPassengerCount, 8);
  assert.equal(sc05?.status, 'Missing Certificate');
  assert.equal(sc05?.affectedPassengerCount, 1);

  // Synthetic edge cases: dynamic mat, out of tolerance, expiring soon, unregistered
  const demo = createDemoAppState();
  const baseSurvey = {
    ...demo.surveys[0],
    startDate: '2026-11-01',
    endDate: '2026-12-20',
    deviceIds: ['DW-DYN-01', 'DW-OOT-01', 'DW-EXP-SOON'],
  };
  const baseDev: MeasurementDevice = { ...demo.devices[0] };
  const devices: MeasurementDevice[] = [
    {
      ...baseDev,
      id: 'd-dyn',
      deviceId: 'DW-DYN-01',
      methodType: 'Validated dynamic weighing system',
      calibrationCertRef: 'CERT-DYN-1',
      calibrationDate: '2026-10-01',
      calibrationExpiryDate: '2027-10-01',
      accuracySpecKg: 0.2,
    },
    {
      ...baseDev,
      id: 'd-oot',
      deviceId: 'DW-OOT-01',
      calibrationCertRef: 'CERT-OOT-1',
      calibrationDate: '2026-10-01',
      calibrationExpiryDate: '2027-10-01',
      accuracySpecKg: 0.2,
    },
    {
      ...baseDev,
      id: 'd-soon',
      deviceId: 'DW-EXP-SOON',
      calibrationCertRef: 'CERT-SOON-1',
      calibrationDate: '2026-01-01',
      calibrationExpiryDate: '2026-12-30',
      accuracySpecKg: 0.2,
    },
  ];
  const calRecs: CalibrationRecord[] = [
    {
      id: 'CAL-DYN',
      deviceId: 'DW-DYN-01',
      certificateRef: 'CERT-DYN-1',
      calibrationDate: '2026-10-01',
      expiryDate: '2027-10-01',
      calibratedBy: 'TÜV Süd',
      maxDeviationKg: 0.1,
      verified: true,
    },
    {
      id: 'CAL-OOT',
      deviceId: 'DW-OOT-01',
      certificateRef: 'CERT-OOT-1',
      calibrationDate: '2026-10-01',
      expiryDate: '2027-10-01',
      calibratedBy: 'TÜV Süd',
      maxDeviationKg: 0.45,
      verified: true,
    },
    {
      id: 'CAL-SOON',
      deviceId: 'DW-EXP-SOON',
      certificateRef: 'CERT-SOON-1',
      calibrationDate: '2026-01-01',
      expiryDate: '2026-12-30',
      calibratedBy: 'TÜV Süd',
      maxDeviationKg: 0.08,
      verified: true,
    },
  ];
  const unregPax: PassengerMeasurement = {
    ...demo.passengerMeasurements[0],
    id: 'PM-UNREG',
    surveyId: baseSurvey.id,
    deviceId: 'DW-GHOST-99',
  };

  const syn = validateSurveyCalibrationLogs({
    survey: baseSurvey,
    surveyMeasurements: [unregPax],
    surveyBaggage: [],
    devices,
    calibrationRecords: calRecs,
    smartStations: [],
    referenceDate: '2026-12-17',
  });

  assert.equal(syn.dynamicMatNoticeRequired, true);
  assert.equal(syn.rows.find((r) => r.deviceId === 'DW-DYN-01')?.isDynamicMat, true);
  assert.equal(syn.rows.find((r) => r.deviceId === 'DW-OOT-01')?.status, 'Out of Tolerance');
  assert.equal(syn.rows.find((r) => r.deviceId === 'DW-EXP-SOON')?.status, 'Expiring Soon');
  assert.equal(syn.rows.find((r) => r.deviceId === 'DW-GHOST-99')?.status, 'Unregistered');
});

test('Evidence 4: Exclusion mapping isolates non-adults, maps non-responses, unknown inclusion, and retains 1.5xIQR outliers', () => {
  const bkkExc = buildFullBundleForSurvey('srv-muc-bkk').bundle.evidencePackage.exclusionMapping;
  assert.equal(bkkExc.cohortSeparatedNonAdultCount, 9);
  assert.equal(bkkExc.samplingDeclinedCount, 1);
  const nonRespEntry = bkkExc.entries.find((e) => e.categoryCode === 'SAMPLING_NON_RESPONSE');
  assert.ok(nonRespEntry);
  assert.deepEqual(nonRespEntry.mappedChecklistOrders, [3, 12]);

  const pvgExc = buildFullBundleForSurvey('srv-muc-pvg').bundle.evidencePackage.exclusionMapping;
  const pvgUnknown = pvgExc.entries.find((e) => e.recordId === 'PM-PVG-0063');
  const pvgNo = pvgExc.entries.find((e) => e.recordId === 'PM-PVG-0064');
  assert.equal(pvgUnknown?.categoryCode, 'UNKNOWN_INCLUSION');
  assert.ok(pvgUnknown?.mappedChecklistOrders.includes(9));
  assert.equal(pvgNo?.categoryCode, 'PROTOCOL_NON_COMPLIANCE');
  assert.ok(pvgNo?.mappedChecklistOrders.includes(9));

  const pekExc = buildFullBundleForSurvey('srv-muc-pek').bundle.evidencePackage.exclusionMapping;
  assert.ok(pekExc.ineligiblePassengerCount > 0);
  // PM-PEK-0081 (139.0 kg plausible outlier) must NOT be in excluded/ineligible entries and must be retained
  assert.ok(
    !pekExc.entries.some(
      (e) => e.recordId === 'PM-PEK-0081' && e.exclusionClass === 'Excluded / Ineligible'
    )
  );
  assert.ok(pekExc.retainedOutlierCount >= 1);
});

test('Evidence 5: Gate telemetry provenance modes, non-response rate, and HTTP 422 gate rejections', () => {
  const demo = createDemoAppState();
  const bkk = demo.surveys.find((s) => s.id === 'srv-muc-bkk')!;
  const baseStation = demo.smartStations.find((s) => s.currentSurveyId === 'srv-muc-bkk')!;

  const none = buildGateTelemetrySnapshot({
    survey: bkk,
    surveyMeasurements: [],
    flights: demo.flights,
    smartStations: [],
    stationSamplingEvents: [],
    stationQueue: [],
    stationIngestionLogs: [],
    ingestedAt: '2026-12-17T10:00:00.000Z',
  });
  assert.equal(none.provenance, 'No Gate Telemetry');

  const sim = buildFullBundleForSurvey('srv-muc-bkk').bundle.evidencePackage.telemetry;
  assert.equal(sim.provenance, 'Simulated Gate Telemetry');
  assert.equal(sim.linkedStationsCount, 1);
  assert.equal(sim.onlineStationsCount, 1);
  assert.equal(sim.totalDeclinedNoReplacement, 1);
  assert.equal(sim.totalSelectedForSampling, 6);
  assert.equal(sim.nonResponseRatePct, 16.7);

  const hwStation: SmartStation = {
    ...baseStation,
    stationId: 'STN-HW-01',
    operatingMode: 'REAL_HARDWARE',
    simulated: false,
  };
  const hwOnly = buildGateTelemetrySnapshot({
    survey: bkk,
    surveyMeasurements: [],
    flights: demo.flights,
    smartStations: [hwStation],
    stationSamplingEvents: [],
    stationQueue: [],
    stationIngestionLogs: [],
    ingestedAt: '2026-12-17T10:00:00.000Z',
  });
  assert.equal(hwOnly.provenance, 'Hardware Telemetry');

  const rejLog: StationIngestionLog = {
    id: 'LOG-REJ-TEST-1',
    timestamp: '2026-12-17T10:05:00.000Z',
    stationId: baseStation.stationId,
    endpoint: '/api/v1/stations/measurements',
    method: 'POST',
    idempotencyKey: 'IDEMP-REJ-1',
    measurementId: 'SM-REJ-001',
    httpStatus: 422,
    outcome: 'Rejected',
    message: 'Gate 3 overload fault: measured mass 268.4 kg exceeds 250.0 kg limit.',
    simulated: true,
  };
  const mixedBundle = buildFullBundleForSurvey('srv-muc-bkk', {
    extraStations: [hwStation],
    extraLogs: [rejLog],
  }).bundle.evidencePackage;
  assert.equal(mixedBundle.telemetry.provenance, 'Mixed (Simulated & Hardware)');
  assert.ok(mixedBundle.telemetry.totalRejectedAtGate >= 1);
  assert.ok(
    mixedBundle.exclusionMapping.entries.some(
      (e) => e.exclusionClass === 'Gate Rejected' && e.recordId === 'SM-REJ-001'
    )
  );
});

test('Evidence 6: Dynamic 15-point checklist returns 15 items, flags discrepancies, keeps Item 13 manual, and flips Item 15 on archive', () => {
  const bkkBundle = buildFullBundleForSurvey('srv-muc-bkk').bundle;
  const bkkPkg = bkkBundle.evidencePackage;
  assert.equal(bkkPkg.dynamicChecklist.length, 15);
  assert.equal(bkkPkg.checklistSummary.total, 15);

  const item5 = bkkPkg.dynamicChecklist.find((c) => c.order === 5);
  assert.ok(item5?.discrepancyWarning, 'MUC-BKK item 5 should flag discrepancy (171/2000 completed manually)');

  const item13 = bkkPkg.dynamicChecklist.find((c) => c.order === 13);
  assert.equal(item13?.automatedStatus, 'Manual Attestation Required');

  const item15Before = bkkPkg.dynamicChecklist.find((c) => c.order === 15);
  assert.notEqual(item15Before?.automatedStatus, 'Satisfied');

  const withArchive = buildFullBundleForSurvey('srv-muc-bkk', {
    extraReports: [bkkBundle.reportMeta],
  }).bundle.evidencePackage;
  const item15After = withArchive.dynamicChecklist.find((c) => c.order === 15);
  assert.equal(item15After?.automatedStatus, 'Satisfied');

  const pekPkg = buildFullBundleForSurvey('srv-muc-pek').bundle.evidencePackage;
  assert.equal(pekPkg.readinessTier, 'Blocked — Critical Calibration or QA Defects');
  assert.ok(pekPkg.checklistSummary.discrepancies >= 2);
});

test('Evidence 7: Backward-compatible bundle, PDF audit trail content, forbidden approval wording absent, and CSV exports', () => {
  const demo = createDemoAppState();
  const bkk = demo.surveys.find((s) => s.id === 'srv-muc-bkk')!;
  const pax = demo.passengerMeasurements.filter((m) => m.surveyId === bkk.id);
  const quality = evaluateSurveyDataQuality(
    bkk,
    pax,
    [],
    demo.devices,
    demo.calibrationRecords,
    demo.settings.qualityThresholds,
    {}
  );
  const eligMap = evaluateSurveyMeasurementEligibilities(pax, {
    survey: bkk,
    devices: demo.devices,
    thresholds: demo.settings.qualityThresholds,
    issues: quality.issues,
  });

  // Minimal legacy call without optional context arrays
  const minimal = buildSurveyReportBundle({
    survey: bkk,
    allSurveys: demo.surveys,
    allMeasurements: demo.passengerMeasurements,
    allBaggage: [],
    samplingPlans: demo.samplingPlans,
    eligibilityMap: eligMap,
    eligibilityBySurvey: { [bkk.id]: eligMap },
    quality,
    methodology: bkk.methodologySnapshot || demo.settings.methodology,
    devices: demo.devices,
    checklist: demo.checklistBySurvey[bkk.id] || [],
  });
  assert.equal(minimal.evidencePackage.dynamicChecklist.length, 15);
  assert.equal(minimal.evidencePackage.telemetry.provenance, 'No Gate Telemetry');

  // Full MUC-PEK PDF verification
  const pekBundle = buildFullBundleForSurvey('srv-muc-pek', { confidenceLevel: 95 }).bundle;
  const pdfDoc = generateSurveyPdfBlob(pekBundle);
  const pdfRaw = Buffer.from(pdfDoc.output('arraybuffer')).toString('latin1');
  const pdfText = pdfRaw.replace(/\\\(/g, '(').replace(/\\\)/g, ')');
  assert.ok(pdfText.includes('CAT.POL.MAB.100(e)'));
  assert.ok(pdfText.includes(pekBundle.evidencePackage.integrityDigest.slice(0, 12)));
  assert.ok(pdfText.includes('DW-SC-04'));
  assert.ok(pdfText.includes(String(pekBundle.stats.n)));
  assert.ok(pdfText.includes('Sign-Off'));
  assert.ok(!/approved by EASA|certified compliant|ready for authority submission/i.test(pdfText));

  // CSV exporters
  const excCsv = exportExclusionRegisterCsv(pekBundle.evidencePackage.exclusionMapping);
  assert.ok(excCsv.startsWith('Entry ID,Record Type,Record ID,Class,Category Code'));
  assert.ok(excCsv.split('\n').length > 2);

  const calCsv = exportCalibrationAuditCsv(pekBundle.evidencePackage.calibrationAudit);
  assert.ok(calCsv.startsWith('Device ID,Manufacturer,Model,Method Type,Linked Stations'));
  assert.ok(calCsv.includes('DW-SC-04'));
  assert.ok(calCsv.includes('DW-SC-05'));
});
