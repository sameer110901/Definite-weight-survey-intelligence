import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  Copy,
  Download,
  FileJson,
  FileSpreadsheet,
  FileText,
  Info,
  Printer,
  X,
} from 'lucide-react';
import { useAppStore } from '../store/useAppStore';
import { evaluateSamplingPlan } from '../engine/sampling';
import { buildSurveyReportBundle } from '../engine/reporting';
import {
  exportCalibrationAuditCsv,
  exportExclusionRegisterCsv,
} from '../engine/evidencePackage';
import { exportMeasurementsToCsv } from '../engine/csv';
import { generateSurveyPdfBlob } from '../engine/pdfReport';
import {
  evaluateStabilityWindow,
  generateSimulatedLoadStream,
} from '../station/loadCell';
import { SYNC_CHANNEL_NAME } from '../station/syncService';
import {
  EvidenceDocumentPreview,
  type ReportsTabId,
} from '../components/reports/EvidenceDocumentPreview';
import { DynamicChecklistPanel } from '../components/reports/DynamicChecklistPanel';
import {
  GateTelemetryPanel,
  type TelemetrySimScenario,
} from '../components/reports/GateTelemetryPanel';
import { CalibrationAuditPanel } from '../components/reports/CalibrationAuditPanel';
import { ExclusionRegisterPanel } from '../components/reports/ExclusionRegisterPanel';
import { AuditTrailArchivePanel } from '../components/reports/AuditTrailArchivePanel';
import type {
  AnalysisPopulation,
  ChecklistStatus,
  DynamicChecklistEvidenceItem,
  NavSection,
  PassengerMeasurement,
} from '../types/domain';

interface ReportsPageProps {
  onNavigate?: (nav: NavSection) => void;
  onOpenStationIntegration?: () => void;
}

interface NoticeState {
  tone: 'success' | 'info' | 'warning';
  message: string;
}

interface ReportExportJob {
  jobId: string;
  status: 'idle' | 'running' | 'completed' | 'failed';
  progressPct: number;
  stageLabel: string;
  failureReason: string | null;
  downloadReady: boolean;
  calculationRunRef: string | null;
}

function triggerDownload(filename: string, content: string, mime = 'text/csv;charset=utf-8;') {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export const ReportsPage: React.FC<ReportsPageProps> = ({
  onNavigate,
  onOpenStationIntegration,
}) => {
  const {
    state,
    activeSurvey,
    currentUser,
    permissions,
    qualityBySurvey,
    eligibilityBySurvey,
    addGeneratedReport,
    updateChecklistItem,
    addChecklistDocument,
    syncChecklistFromEvidence,
    sendStationHeartbeat,
    ingestStationMeasurement,
    syncStationQueue,
    serverReadiness,
    serverReadinessLoading,
    serverReadinessError,
    verifyingEndpoints,
    pullingUpstream,
    verifyStationBackend,
    pullUpstreamHardwareTelemetry,
    storageMode,
    selectedOrganisationId,
    cloudRevision,
    authOrganisations,
  } = useAppStore();

  const [activeTab, setActiveTab] = useState<ReportsTabId>('overview');
  const [reportVersion, setReportVersion] = useState('1.1');
  const [selectedPopulation, setSelectedPopulation] = useState<AnalysisPopulation>('all_adults');
  const [eligibilityBasis, setEligibilityBasis] = useState<'survey' | 'descriptive'>('survey');
  const [checklistOrderFilter, setChecklistOrderFilter] = useState<number | null>(null);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [copiedDigest, setCopiedDigest] = useState(false);
  const [assembledAt, setAssembledAt] = useState(() => new Date().toISOString());
  const [lastLiveEventLabel, setLastLiveEventLabel] = useState<string | null>(null);
  const [notice, setNotice] = useState<NoticeState | null>(null);
  const [reportJob, setReportJob] = useState<ReportExportJob>({
    jobId: '',
    status: 'idle',
    progressPct: 0,
    stageLabel: '',
    failureReason: null,
    downloadReady: false,
    calculationRunRef: null,
  });

  const exportMenuRef = useRef<HTMLDivElement | null>(null);
  const noticeTimerRef = useRef<number | null>(null);
  const copyTimerRef = useRef<number | null>(null);
  const simCounterRef = useRef(0);

  const activePlan = activeSurvey ? state.samplingPlans[activeSurvey.id] : undefined;
  const activeMethodology = activeSurvey?.methodologySnapshot || state.settings.methodology;
  const [confidenceLevel, setConfidenceLevel] = useState<90 | 95 | 98 | 99>(
    activePlan?.confidenceLevel || activeMethodology.defaultConfidenceLevel || 95
  );

  const showNotice = (message: string, tone: NoticeState['tone'] = 'success') => {
    setNotice({ tone, message });
    if (noticeTimerRef.current !== null) {
      window.clearTimeout(noticeTimerRef.current);
    }
    noticeTimerRef.current = window.setTimeout(() => {
      setNotice(null);
      noticeTimerRef.current = null;
    }, 6000);
  };

  useEffect(() => {
    return () => {
      if (noticeTimerRef.current !== null) window.clearTimeout(noticeTimerRef.current);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  useEffect(() => {
    const targetConf =
      activePlan?.confidenceLevel || activeMethodology.defaultConfidenceLevel || 95;
    setConfidenceLevel(targetConf);
  }, [activeSurvey?.id, activePlan?.confidenceLevel, activeMethodology.defaultConfidenceLevel]);

  useEffect(() => {
    setChecklistOrderFilter(null);
    setAssembledAt(new Date().toISOString());
  }, [activeSurvey?.id]);

  // Subscribe to real-time Smart Station BroadcastChannel events across tabs/modules
  useEffect(() => {
    if (typeof BroadcastChannel !== 'function') return;
    let channel: BroadcastChannel | null = null;
    try {
      channel = new BroadcastChannel(SYNC_CHANNEL_NAME);
      channel.onmessage = (event: MessageEvent) => {
        const data = event.data as
          | { type?: string; stationId?: string; timestamp?: string }
          | undefined;
        if (!data?.type) return;
        const ts = data.timestamp || new Date().toISOString();
        setAssembledAt(ts);
        const label =
          data.type === 'MEASUREMENT_SYNCED'
            ? `Synced capture from ${data.stationId || 'station'}`
            : data.type === 'QUEUE_FLUSHED'
            ? `Queue flushed (${data.stationId || 'all'})`
            : `Heartbeat from ${data.stationId || 'station'}`;
        setLastLiveEventLabel(label);
      };
    } catch {
      // Ignore restricted browser contexts where BroadcastChannel is unavailable
    }
    return () => {
      channel?.close();
    };
  }, []);

  // Close export menu on outside click or Escape
  useEffect(() => {
    if (!exportMenuOpen) return;
    const handleMouseDown = (e: MouseEvent) => {
      if (exportMenuRef.current && !exportMenuRef.current.contains(e.target as Node)) {
        setExportMenuOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setExportMenuOpen(false);
    };
    document.addEventListener('mousedown', handleMouseDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleMouseDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [exportMenuOpen]);

  const surveyPax = useMemo(
    () =>
      activeSurvey
        ? state.passengerMeasurements.filter((m) => m.surveyId === activeSurvey.id)
        : [],
    [state.passengerMeasurements, activeSurvey?.id]
  );

  const quality = activeSurvey ? qualityBySurvey[activeSurvey.id] : undefined;
  const eligibilityMap = activeSurvey ? eligibilityBySurvey[activeSurvey.id] : undefined;
  const checklist = activeSurvey ? state.checklistBySurvey[activeSurvey.id] || [] : [];

  const bundle = useMemo(() => {
    if (!activeSurvey || !quality || !eligibilityMap) return null;
    return buildSurveyReportBundle({
      survey: activeSurvey,
      allSurveys: state.surveys,
      allMeasurements: state.passengerMeasurements,
      allBaggage: state.baggageMeasurements,
      samplingPlans: state.samplingPlans,
      eligibilityMap,
      eligibilityBySurvey,
      quality,
      methodology: activeMethodology,
      devices: state.devices,
      checklist,
      representativenessReviews: state.representativenessReviews[activeSurvey.id],
      selectedPopulation,
      eligibilityBasis,
      confidenceLevel,
      versionNumber: reportVersion.trim() || '1.0',
      generatedBy: currentUser.name,
      generatedAt: assembledAt,
      includeDemoBanner: state.settings.includeDemoBannerInExports,
      organisation: state.organisation,
      flights: state.flights,
      calibrationRecords: state.calibrationRecords,
      qualityThresholds: state.settings.qualityThresholds,
      smartStations: state.smartStations,
      stationSamplingEvents: state.stationSamplingEvents,
      stationQueue: state.stationQueue,
      stationIngestionLogs: state.stationIngestionLogs,
      stationIntegrationSettings: state.stationIntegrationSettings,
      auditEvents: state.auditEvents,
      existingReports: state.reports,
      packageType: 'CAT.POL.MAB.100(e) Evidence Package',
    });
  }, [
    activeSurvey,
    quality,
    eligibilityMap,
    state.surveys,
    state.passengerMeasurements,
    state.baggageMeasurements,
    state.samplingPlans,
    eligibilityBySurvey,
    activeMethodology,
    state.devices,
    checklist,
    state.representativenessReviews,
    selectedPopulation,
    eligibilityBasis,
    confidenceLevel,
    reportVersion,
    currentUser.name,
    assembledAt,
    state.settings.includeDemoBannerInExports,
    state.organisation,
    state.flights,
    state.calibrationRecords,
    state.settings.qualityThresholds,
    state.smartStations,
    state.stationSamplingEvents,
    state.stationQueue,
    state.stationIngestionLogs,
    state.stationIntegrationSettings,
    state.auditEvents,
    state.reports,
  ]);

  if (!activeSurvey || !quality || !bundle) {
    return (
      <div className="rounded-lg border border-dashed border-[#E2E8F0] bg-white p-10 text-center text-sm text-[#64748B]">
        Select a survey project to assemble EASA CAT.POL.MAB.100(e) evidence packages and export artifacts.
      </div>
    );
  }

  const {
    stats,
    bagStats,
    baggageCount,
    categoryBreakdown,
    populationCounts,
    samplingCalc,
    sufficiency,
    routeComparison,
    limitations,
    methodologySnapshot,
    datasetSnapshotRef,
    selectedPopulationLabel,
    reportMeta,
    evidencePackage: pkg,
  } = bundle;

  const { checklistSummary: cs, calibrationAudit: cal, telemetry: tel, exclusionMapping: exc } = pkg;

  const readinessTone = pkg.readinessTier.startsWith('Blocked')
    ? 'text-[#C74646]'
    : pkg.readinessTier.startsWith('Action Required')
    ? 'text-[#D98B20]'
    : pkg.readinessTier.startsWith('Manual Sign-Off')
    ? 'text-[#2463A6]'
    : 'text-[#16845B]';

  const handleArchiveSnapshot = () => {
    const nowIso = new Date().toISOString();
    const archivedMeta = { ...reportMeta, generatedAt: nowIso };
    addGeneratedReport(archivedMeta);
    setAssembledAt(nowIso);
    showNotice(
      `Archived evidence package ${archivedMeta.id} (v${archivedMeta.versionNumber}, n=${stats.n}, ${confidenceLevel}% CI, archived digest ${pkg.integrityDigest.slice(0, 12)}).`,
      'success'
    );
  };

  const handleDownloadPdf = async () => {
    const jobId = `JOB-${Date.now().toString(36).toUpperCase()}`;
    const calculationRunRef = `RUN-${activeSurvey.referenceId}-${Date.now().toString(36).toUpperCase()}`;
    try {
      setReportJob({
        jobId,
        status: 'running',
        progressPct: 20,
        stageLabel: 'Verifying SHA-256 dataset snapshot & eligibility run...',
        failureReason: null,
        downloadReady: false,
        calculationRunRef,
      });
      await new Promise<void>((resolve) => setTimeout(resolve, 0));

      const nowIso = new Date().toISOString();
      const freshBundle = {
        ...bundle,
        reportMeta: { ...reportMeta, generatedAt: nowIso, calculationRunRef },
        evidencePackage: { ...pkg, assembledAt: nowIso },
      };

      setReportJob({
        jobId,
        status: 'running',
        progressPct: 65,
        stageLabel: 'Rendering CAT.POL.MAB.100(e) PDF evidence package...',
        failureReason: null,
        downloadReady: false,
        calculationRunRef,
      });
      await new Promise<void>((resolve) => setTimeout(resolve, 0));

      const filename = `${activeSurvey.referenceId}-CAT-POL-MAB-100e-Evidence-Package-v${reportMeta.versionNumber}.pdf`;
      const doc = generateSurveyPdfBlob(freshBundle);
      doc.save(filename);
      addGeneratedReport(freshBundle.reportMeta);
      setAssembledAt(nowIso);

      setReportJob({
        jobId,
        status: 'completed',
        progressPct: 100,
        stageLabel: `Completed (${filename})`,
        failureReason: null,
        downloadReady: true,
        calculationRunRef,
      });
      showNotice(
        `Downloaded ${filename} (${selectedPopulationLabel}, n=${stats.n}, ${confidenceLevel}% CI, run ${calculationRunRef}).`,
        'success'
      );
    } catch (err) {
      const reason = err instanceof Error ? err.message : 'PDF generation failed unexpectedly.';
      setReportJob({
        jobId,
        status: 'failed',
        progressPct: 0,
        stageLabel: 'Failed',
        failureReason: reason,
        downloadReady: false,
        calculationRunRef,
      });
      showNotice(`Report generation job ${jobId} failed: ${reason}`, 'warning');
    }
  };

  const handleCopyDigest = async () => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(pkg.integrityDigest);
      }
      setCopiedDigest(true);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => {
        setCopiedDigest(false);
        copyTimerRef.current = null;
      }, 2000);
    } catch {
      showNotice(`SHA-256 digest: ${pkg.integrityDigest}`, 'info');
    }
  };

  const handleExportEvidencePackageJson = () => {
    const payload = {
      demoNotice: bundle.includeDemoBanner
        ? 'DEMO DATA — NOT ACTUAL AIRLINE MEASUREMENTS'
        : undefined,
      packageId: pkg.packageId,
      standard: pkg.standard,
      assembledAt: pkg.assembledAt,
      assembledBy: pkg.assembledBy,
      integrityAlgorithm: pkg.integrityAlgorithm,
      integrityDigest: pkg.integrityDigest,
      canonicalPayloadBytes: pkg.canonicalPayloadBytes,
      reportMeta,
      methodologyProfile: methodologySnapshot,
      populationCounts,
      passengerStatistics: stats,
      categoryBreakdown,
      checkedBaggageStatistics: baggageCount > 0 ? bagStats : null,
      samplingCalculation: samplingCalc,
      sampleSufficiency: sufficiency,
      routeComparison,
      limitations,
      evidencePackage: pkg,
    };
    triggerDownload(
      `${activeSurvey.referenceId}-evidence-package-v${reportMeta.versionNumber}.json`,
      JSON.stringify(payload, null, 2),
      'application/json'
    );
    setExportMenuOpen(false);
    showNotice('Exported machine-readable CAT.POL.MAB.100(e) evidence package JSON.', 'info');
  };

  const handleExportExclusionCsv = () => {
    triggerDownload(
      `${activeSurvey.referenceId}-exclusion-register.csv`,
      exportExclusionRegisterCsv(exc)
    );
    setExportMenuOpen(false);
    showNotice(`Exported exclusion register CSV (${exc.totalEntries} mapped entries).`, 'info');
  };

  const handleExportCalibrationCsv = () => {
    triggerDownload(
      `${activeSurvey.referenceId}-calibration-audit.csv`,
      exportCalibrationAuditCsv(cal)
    );
    setExportMenuOpen(false);
    showNotice(`Exported calibration audit CSV (${cal.totalAuditedDevices} devices).`, 'info');
  };

  const handleExportStatSummary = () => {
    const payload = {
      demoNotice: 'DEMO DATA — NOT ACTUAL AIRLINE MEASUREMENTS',
      generatedAt: reportMeta.generatedAt,
      surveyId: activeSurvey.id,
      surveyReference: activeSurvey.referenceId,
      datasetSnapshotRef,
      selectedPopulation,
      selectedPopulationLabel,
      eligibilityBasis,
      confidenceLevel,
      methodologyProfile: methodologySnapshot,
      populationCounts,
      passengerStatistics: stats,
      categoryBreakdown,
      checkedBaggageStatistics: baggageCount > 0 ? bagStats : null,
      sampleSufficiency: sufficiency,
      limitations,
    };
    triggerDownload(
      `${activeSurvey.referenceId}-statistical-summary.json`,
      JSON.stringify(payload, null, 2),
      'application/json'
    );
    setExportMenuOpen(false);
  };

  const handleExportSamplingPlan = () => {
    const payload = {
      demoNotice: 'DEMO DATA — NOT ACTUAL AIRLINE MEASUREMENTS',
      surveyReference: activeSurvey.referenceId,
      samplingPlan: activePlan,
      calculatedResults: activePlan ? evaluateSamplingPlan(activePlan, methodologySnapshot) : null,
    };
    triggerDownload(
      `${activeSurvey.referenceId}-sampling-plan.json`,
      JSON.stringify(payload, null, 2),
      'application/json'
    );
    setExportMenuOpen(false);
  };

  const handleExportQualityReport = () => {
    const header =
      'Issue ID,Measurement ID,Record Type,Category,Severity,Review Status,Description,Recommended Action\n';
    const lines = quality.issues
      .map((i) =>
        [
          i.id,
          i.measurementId,
          i.recordType,
          i.category,
          i.severity,
          i.reviewStatus,
          `"${i.description.replace(/"/g, '""')}"`,
          `"${i.recommendedAction.replace(/"/g, '""')}"`,
        ].join(',')
      )
      .join('\n');
    triggerDownload(`${activeSurvey.referenceId}-data-quality-report.csv`, header + lines);
    setExportMenuOpen(false);
  };

  const handleUpdateManualStatus = (itemId: string, status: ChecklistStatus) => {
    updateChecklistItem(activeSurvey.id, itemId, status);
    setAssembledAt(new Date().toISOString());
    showNotice(`Updated checklist item status to "${status}".`, 'info');
  };

  const handleSyncRecommendedAll = () => {
    const updates = pkg.dynamicChecklist
      .filter(
        (i) =>
          i.automatedStatus !== 'Manual Attestation Required' &&
          i.manualStatus !== i.recommendedManualStatus
      )
      .map((i) => ({ itemId: i.itemId, status: i.recommendedManualStatus }));

    if (updates.length === 0) {
      showNotice('All automated checklist statuses already match recommended statuses.', 'info');
      return;
    }

    const changed = syncChecklistFromEvidence(
      activeSurvey.id,
      updates,
      `Reconciled ${updates.length} checklist item(s) against automated CAT.POL.MAB.100(e) evidence evaluation (${pkg.packageId}).`
    );
    setAssembledAt(new Date().toISOString());
    showNotice(
      `Reconciled ${changed} checklist item${changed === 1 ? '' : 's'} to match automated evidence checks (manual sign-off items preserved).`,
      'success'
    );
  };

  const handleAttachAutoEvidence = (item: DynamicChecklistEvidenceItem) => {
    const refCode = item.autoEvidenceRefs[0] || pkg.packageId;
    addChecklistDocument(activeSurvey.id, item.itemId, {
      id: `DOC-${Date.now()}-${item.order}`,
      title: `Evidence snapshot: #${String(item.order).padStart(2, '0')} ${item.title}`,
      referenceCode: refCode,
      documentType: item.order === 8 ? 'Calibration Certificate' : 'Data Export',
      addedAt: new Date().toISOString(),
      addedBy: currentUser.name,
      notes: `Automated finding: ${item.automatedFinding} (SHA-256 ${pkg.integrityDigest.slice(0, 12)}).`,
    });
    setAssembledAt(new Date().toISOString());
    showNotice(
      `Attached evidence reference ${refCode} to checklist item #${String(item.order).padStart(2, '0')}.`,
      'success'
    );
  };

  const handlePollHeartbeats = () => {
    const linked = tel.stations;
    if (linked.length === 0) return;
    linked.forEach((st) => sendStationHeartbeat(st.stationId));
    const nowIso = new Date().toISOString();
    setAssembledAt(nowIso);
    setLastLiveEventLabel(`Polled ${linked.length} station heartbeat${linked.length === 1 ? '' : 's'}`);
    showNotice(
      `Polled heartbeats for ${linked.length} linked Smart Station${linked.length === 1 ? '' : 's'}.`,
      'info'
    );
  };

  const handleVerifyEndpoints = async () => {
    const report = await verifyStationBackend();
    if (!report) {
      showNotice(serverReadinessError || 'Could not reach backend verification endpoint.', 'warning');
      return;
    }
    setAssembledAt(report.checkedAt);
    if (report.readyForHardwareIngestion) {
      setLastLiveEventLabel(`Gateway verified (${report.activeTopology})`);
      showNotice(
        `Backend verified: hardware ingestion ready (${report.activeTopology}).`,
        'success'
      );
    } else {
      setLastLiveEventLabel('Backend check: credentials not configured');
      showNotice(
        'Backend check complete: no hardware credentials or reachable upstream endpoint configured yet. Open Integration settings for required server Secrets.',
        'warning'
      );
    }
  };

  const handlePullUpstreamTelemetry = async () => {
    const res = await pullUpstreamHardwareTelemetry();
    if (!res) {
      showNotice(serverReadinessError || 'Upstream telemetry pull failed.', 'warning');
      return;
    }
    setAssembledAt(res.checkedAt);
    setLastLiveEventLabel(`Upstream pull: ${res.acceptedCount} accepted`);
    showNotice(res.message, res.rejectedCount > 0 ? 'warning' : 'success');
  };

  const handleFlushOfflineQueue = () => {
    const surveyStationIds = new Set(tel.stations.map((s) => s.stationId));
    let totalAccepted = 0;
    let totalDup = 0;
    let totalRej = 0;
    let totalOffline = 0;

    surveyStationIds.forEach((stationId) => {
      const hasPending = tel.queuedRecords.some(
        (q) => q.stationId === stationId && (q.status === 'Pending' || q.status === 'Retrying')
      );
      if (!hasPending) return;
      const res = syncStationQueue(stationId);
      totalAccepted += res.accepted;
      totalDup += res.duplicateIgnored;
      totalRej += res.rejected;
      totalOffline += res.remainingOffline;
    });

    setAssembledAt(new Date().toISOString());
    setLastLiveEventLabel(`Queue flush: ${totalAccepted} synced, ${totalRej} rejected`);
    showNotice(
      `Offline queue flush complete: ${totalAccepted} accepted, ${totalDup} duplicate ignored, ${totalRej} rejected, ${totalOffline} still offline.`,
      totalRej > 0 || totalOffline > 0 ? 'warning' : 'success'
    );
  };

  const handleRunSimulatedCapture = (scenario: TelemetrySimScenario) => {
    const station = state.smartStations.find(
      (s) =>
        s.currentSurveyId === activeSurvey.id &&
        s.simulated &&
        s.maintenanceStatus === 'Operational' &&
        s.connectivityStatus === 'Online'
    );
    if (!station) {
      showNotice(
        'No online operational simulated Smart Station is assigned to this survey.',
        'warning'
      );
      return;
    }

    const flight =
      state.flights.find((f) => f.id === station.currentFlightId) ||
      state.flights.find((f) => f.surveyId === activeSurvey.id);
    const route = activeSurvey.routes[0];

    simCounterRef.current += 1;
    const seq = simCounterRef.current;
    const isMale = seq % 2 === 1;
    const targetMassKg =
      scenario === 'overload'
        ? 268.4
        : Number((isMale ? 81.4 + (seq % 5) * 0.7 : 67.8 + (seq % 5) * 0.6).toFixed(1));

    const samples = generateSimulatedLoadStream({
      targetMassKg,
      scenario,
      zeroOffsetKg: station.zeroOffsetKg,
      durationMs: Math.max(2800, station.stabilityConfig.windowMs + 600),
      samplingRateHz: station.stabilityConfig.samplingRateHz,
      seed: 100 + seq * 13,
    });
    const stability = evaluateStabilityWindow(samples, station.stabilityConfig);

    const nowIso = new Date().toISOString();
    const token = `${Date.now().toString(36).toUpperCase()}${seq}`;
    const measuredMassKg =
      scenario === 'overload' ? targetMassKg : stability.measuredMassKg ?? targetMassKg;

    const measurement: PassengerMeasurement = {
      id: `SM-${station.boardingGate}-${token}`,
      surveyId: activeSurvey.id,
      flightId: flight?.id,
      stationId: station.stationId,
      sessionId: `SES-${token}`,
      date: flight?.flightDate || flight?.date || activeSurvey.startDate || nowIso.slice(0, 10),
      time: nowIso.slice(11, 16),
      flightNumber: flight?.flightNumber || 'BW000',
      originAirport: flight?.originAirport || route?.originAirport || station.airport,
      destinationAirport: flight?.destinationAirport || route?.destinationAirport || 'UNK',
      routeCode: flight?.routeCode || route?.routeCode || `${station.airport}-UNK`,
      direction: flight?.direction || 'Outbound',
      season: flight?.season || activeSurvey.operatingSeason,
      aircraftType: flight?.actualAircraftType || flight?.aircraftType || activeSurvey.aircraftType,
      passengerCategory: isMale ? 'Male' : 'Female',
      measuredMassKg,
      originalMassKg: measuredMassKg,
      combinedMassKg: measuredMassKg,
      unit: 'kg',
      personalBelongingsIncluded: 'Yes',
      handBaggageIncluded: 'Yes',
      inclusionSource: 'explicit',
      deviceId: station.deviceId,
      operatorId: currentUser.id,
      measurementLocation: `${station.airport} Gate ${station.boardingGate}`,
      calibrationStatus: 'Verified',
      notes: `Simulated Smart Mat capture (${scenario}) triggered from Reporting Centre.`,
      qualityStatus: 'Valid',
      isFlagged: false,
      isExcluded: false,
      correctionHistory: [],
      createdAt: nowIso,
      measurementTimestamp: nowIso,
      captureSource: 'smart-station-simulated',
      sensorStatus: stability.overload ? 'Overload' : 'Connected',
      stabilityStatus:
        stability.status === 'Fault' ? 'Unstable' : stability.status,
      samplingStatus: 'Selected',
      hardwareVersion: station.hardwareVersion,
      firmwareVersion: station.firmwareVersion,
      softwareVersion: station.softwareVersion,
    };

    const res = ingestStationMeasurement({
      measurement,
      idempotencyKey: `IDEMP-${station.stationId}-${token}`,
      stationId: station.stationId,
      stability,
    });

    setAssembledAt(nowIso);
    if (res.outcome === 'Accepted') {
      setLastLiveEventLabel(`Simulated capture accepted (${measuredMassKg.toFixed(1)} kg)`);
      showNotice(
        `HTTP ${res.httpStatus} Accepted (simulated): ${measurement.id} (${measuredMassKg.toFixed(1)} kg, ${measurement.passengerCategory}) synced into ${activeSurvey.referenceId}.`,
        'success'
      );
    } else if (res.outcome === 'Rejected') {
      setLastLiveEventLabel(`Simulated capture rejected (HTTP ${res.httpStatus})`);
      showNotice(
        `HTTP ${res.httpStatus} Rejected at gate (simulated): ${res.rejectionReasons[0] || res.message} Logged to Exclusion Register.`,
        'warning'
      );
    } else {
      showNotice(`HTTP ${res.httpStatus} ${res.outcome}: ${res.message}`, 'info');
    }
  };

  const tabs: { id: ReportsTabId; label: string; count?: string; alert?: boolean }[] = [
    { id: 'overview', label: 'Package overview' },
    {
      id: 'checklist',
      label: '15-point checklist',
      count: cs.discrepancies > 0 ? `${cs.discrepancies}` : `${cs.satisfied}/${cs.total}`,
      alert: cs.discrepancies > 0,
    },
    {
      id: 'telemetry',
      label: 'Gate telemetry',
      count: `${tel.onlineStationsCount}/${tel.linkedStationsCount}`,
    },
    {
      id: 'calibration',
      label: 'Calibration audit',
      count: cal.defectCount > 0 ? `${cal.defectCount}` : `${cal.validCount}`,
      alert: cal.defectCount > 0,
    },
    {
      id: 'exclusions',
      label: 'Exclusion register',
      count: `${exc.totalEntries}`,
    },
    {
      id: 'audit',
      label: 'Audit trail & archive',
      count: `${state.reports.length}`,
    },
  ];

  return (
    <div className="min-w-0 space-y-6">
      {/* Header & Action Toolbar */}
      <div className="no-print flex flex-wrap items-start justify-between gap-4 xl:flex-nowrap xl:items-center">
        <div className="min-w-0 basis-full xl:basis-auto xl:flex-1">
          <h1 className="font-display text-2xl font-bold tracking-tight text-[#172B3A] sm:text-[26px]">
            Evidence Package &amp; Reporting Centre
          </h1>
          <p className="mt-1 text-sm text-[#64748B]">
            EASA CAT.POL.MAB.100(e) automated evidence package for{' '}
            <strong className="text-[#172B3A]">{activeSurvey.name}</strong>.
          </p>
        </div>

        <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2 xl:flex-nowrap xl:shrink-0">
          <label className="inline-flex items-center gap-1.5 rounded-md border border-[#E2E8F0] bg-white px-2.5 py-2 text-xs whitespace-nowrap shrink-0">
            <span className="text-[#64748B]">Version</span>
            <input
              type="text"
              aria-label="Report version number"
              value={reportVersion}
              onChange={(e) => setReportVersion(e.target.value)}
              className="w-11 font-mono font-semibold text-[#172B3A] focus:outline-none"
            />
          </label>

          {/* Export Artifacts Dropdown */}
          <div className="relative shrink-0" ref={exportMenuRef}>
            <button
              type="button"
              aria-haspopup="menu"
              aria-expanded={exportMenuOpen}
              onClick={() => setExportMenuOpen((prev) => !prev)}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#E2E8F0] bg-white px-3 py-2 text-xs font-medium text-[#172B3A] hover:bg-[#F5F7FA] whitespace-nowrap shrink-0"
            >
              <Download className="h-3.5 w-3.5 text-[#2463A6]" aria-hidden="true" />
              <span>Export artifacts</span>
              <ChevronDown className="h-3.5 w-3.5 text-[#64748B]" aria-hidden="true" />
            </button>

            {exportMenuOpen && (
              <div
                role="menu"
                className="absolute right-0 z-30 mt-1.5 w-60 max-w-[calc(100vw-2rem)] rounded-md border border-[#E2E8F0] bg-white py-1 shadow-lg"
              >
                <button
                  type="button"
                  role="menuitem"
                  onClick={handleExportEvidencePackageJson}
                  className="flex w-full items-center gap-2 px-3.5 py-2 text-left text-xs font-medium text-[#172B3A] hover:bg-[#F5F7FA]"
                >
                  <FileJson className="h-3.5 w-3.5 text-[#2463A6] shrink-0" aria-hidden="true" />
                  <span>Evidence Package JSON</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={handleExportExclusionCsv}
                  className="flex w-full items-center gap-2 px-3.5 py-2 text-left text-xs text-[#172B3A] hover:bg-[#F5F7FA]"
                >
                  <FileSpreadsheet className="h-3.5 w-3.5 text-[#D98B20] shrink-0" aria-hidden="true" />
                  <span>Exclusion Register CSV</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={handleExportCalibrationCsv}
                  className="flex w-full items-center gap-2 px-3.5 py-2 text-left text-xs text-[#172B3A] hover:bg-[#F5F7FA]"
                >
                  <FileSpreadsheet className="h-3.5 w-3.5 text-[#16845B] shrink-0" aria-hidden="true" />
                  <span>Calibration Audit CSV</span>
                </button>
                <div className="my-1 border-t border-[#E2E8F0]" />
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    triggerDownload(
                      `${activeSurvey.referenceId}-dataset.csv`,
                      exportMeasurementsToCsv(surveyPax, false)
                    );
                    setExportMenuOpen(false);
                  }}
                  className="flex w-full items-center gap-2 px-3.5 py-2 text-left text-xs text-[#475569] hover:bg-[#F5F7FA]"
                >
                  <Download className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>CSV Dataset</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    triggerDownload(
                      `${activeSurvey.referenceId}-excel.csv`,
                      exportMeasurementsToCsv(surveyPax, true)
                    );
                    setExportMenuOpen(false);
                  }}
                  className="flex w-full items-center gap-2 px-3.5 py-2 text-left text-xs text-[#475569] hover:bg-[#F5F7FA]"
                >
                  <FileSpreadsheet className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>Excel-Compatible CSV</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={handleExportStatSummary}
                  className="flex w-full items-center gap-2 px-3.5 py-2 text-left text-xs text-[#475569] hover:bg-[#F5F7FA]"
                >
                  <FileJson className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>Statistical Summary JSON</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={handleExportSamplingPlan}
                  className="flex w-full items-center gap-2 px-3.5 py-2 text-left text-xs text-[#475569] hover:bg-[#F5F7FA]"
                >
                  <FileJson className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>Sampling Plan JSON</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={handleExportQualityReport}
                  className="flex w-full items-center gap-2 px-3.5 py-2 text-left text-xs text-[#475569] hover:bg-[#F5F7FA]"
                >
                  <FileSpreadsheet className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>Data-Quality CSV</span>
                </button>
                <div className="my-1 border-t border-[#E2E8F0]" />
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setExportMenuOpen(false);
                    window.print();
                  }}
                  className="flex w-full items-center gap-2 px-3.5 py-2 text-left text-xs text-[#475569] hover:bg-[#F5F7FA]"
                >
                  <Printer className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>Print preview</span>
                </button>
              </div>
            )}
          </div>

          {permissions.canGenerateReports && (
            <>
              <button
                type="button"
                onClick={handleArchiveSnapshot}
                className="inline-flex items-center gap-1.5 rounded-md border border-[#E2E8F0] bg-white px-3.5 py-2 text-xs font-semibold text-[#172B3A] hover:bg-[#F5F7FA] whitespace-nowrap shrink-0"
              >
                <FileText className="h-3.5 w-3.5 text-[#2463A6]" aria-hidden="true" />
                <span>Archive Snapshot</span>
              </button>
              <button
                type="button"
                onClick={handleDownloadPdf}
                className="inline-flex items-center gap-1.5 rounded-md bg-[#2463A6] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#10243A] whitespace-nowrap shrink-0"
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Download PDF Package</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* Flat 4-Column Readiness & Integrity Strip */}
      <section
        aria-label="Evidence package readiness and integrity summary"
        className="no-print grid grid-cols-1 divide-y divide-[#E2E8F0] rounded-lg border border-[#E2E8F0] bg-white sm:grid-cols-2 sm:divide-y-0 lg:grid-cols-4 tabular-nums"
      >
        <div className="px-4 py-3.5 sm:border-b sm:border-r lg:border-b-0 border-[#E2E8F0]">
          <div className="text-[11px] font-medium text-[#64748B]">Readiness status</div>
          <div className={`mt-1 text-xs font-semibold leading-snug ${readinessTone}`}>
            {pkg.readinessTier}
          </div>
          <div className="mt-1 text-[11px] text-[#64748B]">{pkg.authorityStatusNotice}</div>
        </div>

        <div className="px-4 py-3.5 sm:border-b lg:border-b-0 lg:border-r border-[#E2E8F0]">
          <div className="text-[11px] font-medium text-[#64748B]">15-point checklist</div>
          <div className="mt-1 font-mono text-base font-bold text-[#10243A]">
            {cs.satisfied} / {cs.total}{' '}
            <span className="font-sans text-xs font-medium text-[#64748B]">satisfied</span>
          </div>
          <div className="mt-1 text-[11px] text-[#64748B]">
            <span className={cs.discrepancies > 0 ? 'font-semibold text-[#C74646]' : ''}>
              {cs.discrepancies} discrepanc{cs.discrepancies === 1 ? 'y' : 'ies'}
            </span>{' '}
            · {cs.manualCompleted} manual completed
          </div>
        </div>

        <div className="px-4 py-3.5 sm:border-r border-[#E2E8F0]">
          <div className="text-[11px] font-medium text-[#64748B]">Calibration &amp; telemetry</div>
          <div className="mt-1 font-mono text-base font-bold text-[#10243A]">
            {cal.validCount} / {cal.totalAuditedDevices}{' '}
            <span className="font-sans text-xs font-medium text-[#64748B]">devices valid</span>
          </div>
          <div className="mt-1 text-[11px] text-[#64748B]">
            {tel.totalSyncedMeasurements} synced · {tel.totalPendingQueue} queued ·{' '}
            {tel.totalRejectedAtGate} rejected
          </div>
        </div>

        <div className="px-4 py-3.5">
          <div className="text-[11px] font-medium text-[#64748B]">Exclusions &amp; integrity</div>
          <div className="mt-1 font-mono text-base font-bold text-[#10243A]">
            {exc.totalEntries}{' '}
            <span className="font-sans text-xs font-medium text-[#64748B]">
              mapped · n={stats.n}
            </span>
          </div>
          <div className="mt-1 flex items-center gap-1.5 text-[11px] text-[#64748B]">
            <span className="font-mono text-[#172B3A]" title={pkg.integrityDigest}>
              SHA-256 {pkg.integrityDigest.slice(0, 12)}…
            </span>
            <button
              type="button"
              onClick={handleCopyDigest}
              aria-label="Copy full SHA-256 integrity digest"
              className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium text-[#2463A6] hover:bg-[#EAF2FA] whitespace-nowrap"
            >
              {copiedDigest ? (
                <>
                  <Check className="h-3 w-3 text-[#16845B]" aria-hidden="true" />
                  <span className="text-[#16845B]">Copied</span>
                </>
              ) : (
                <>
                  <Copy className="h-3 w-3" aria-hidden="true" />
                  <span>Copy</span>
                </>
              )}
            </button>
          </div>
        </div>
      </section>

      {/* Compact Cohort & Confidence Controls */}
      <div className="no-print grid grid-cols-1 gap-3 rounded-lg border border-[#E2E8F0] bg-white p-4 sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <label htmlFor="rpt-pop-select" className="mb-1 block text-[11px] font-medium text-[#64748B]">
            Target population
          </label>
          <select
            id="rpt-pop-select"
            value={selectedPopulation}
            onChange={(e) => setSelectedPopulation(e.target.value as AnalysisPopulation)}
            className="w-full rounded border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs font-medium text-[#172B3A]"
          >
            <option value="all_adults">All adults (Male + Female + Adult All)</option>
            <option value="male">Male adults only</option>
            <option value="female">Female adults only</option>
            <option value="children">Children only</option>
            <option value="infants">Infants only</option>
            <option value="all_recorded">All recorded (exploratory mixed)</option>
          </select>
        </div>

        <div>
          <label htmlFor="rpt-basis-select" className="mb-1 block text-[11px] font-medium text-[#64748B]">
            Eligibility basis
          </label>
          <select
            id="rpt-basis-select"
            value={eligibilityBasis}
            onChange={(e) => setEligibilityBasis(e.target.value as 'survey' | 'descriptive')}
            className="w-full rounded border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs font-medium text-[#172B3A]"
          >
            <option value="survey">Survey-Eligible Records</option>
            <option value="descriptive">Descriptive-Eligible Records</option>
          </select>
        </div>

        <div>
          <label htmlFor="rpt-ci-select" className="mb-1 block text-[11px] font-medium text-[#64748B]">
            Confidence level
          </label>
          <select
            id="rpt-ci-select"
            value={confidenceLevel}
            onChange={(e) => setConfidenceLevel(Number(e.target.value) as 90 | 95 | 98 | 99)}
            className="w-full rounded border border-[#E2E8F0] bg-white px-2.5 py-1.5 font-mono text-xs font-medium text-[#172B3A]"
          >
            <option value={90}>90% CI</option>
            <option value={95}>95% CI</option>
            <option value={98}>98% CI</option>
            <option value={99}>99% CI</option>
          </select>
        </div>

        <div className="min-w-0">
          <div className="mb-1 text-[11px] font-medium text-[#64748B]">Snapshot reference</div>
          <div
            className="truncate rounded border border-[#E2E8F0] bg-[#F5F7FA] px-2.5 py-1.5 font-mono text-xs font-semibold text-[#10243A]"
            title={datasetSnapshotRef}
          >
            {datasetSnapshotRef}
          </div>
        </div>
      </div>

      {/* Inline Async Report Job Progress Strip */}
      {reportJob.status !== 'idle' && (
        <div
          className={`no-print rounded-md border px-4 py-2.5 text-xs ${
            reportJob.status === 'failed'
              ? 'border-red-200 bg-red-50 text-[#C74646]'
              : reportJob.status === 'completed'
              ? 'border-emerald-200 bg-emerald-50 text-[#16845B]'
              : 'border-blue-200 bg-[#EAF2FA] text-[#10243A]'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold">
              Export Job <span className="font-mono">{reportJob.jobId}</span> · {reportJob.status.toUpperCase()} —{' '}
              {reportJob.stageLabel}
            </span>
            <span className="font-mono text-[11px]">
              {reportJob.calculationRunRef} · {reportJob.progressPct}%{' '}
              {reportJob.downloadReady ? '· Download Ready' : ''}
            </span>
          </div>
          {reportJob.failureReason && (
            <div className="mt-1 text-[11px] font-medium">Failure reason: {reportJob.failureReason}</div>
          )}
        </div>
      )}

      {/* Inline Status Notice */}
      {notice && (
        <div
          role="status"
          className={`no-print flex items-start justify-between gap-3 rounded-md border px-4 py-2.5 text-xs font-medium ${
            notice.tone === 'success'
              ? 'border-emerald-200 bg-emerald-50 text-[#16845B]'
              : notice.tone === 'warning'
              ? 'border-amber-200 bg-amber-50 text-amber-900'
              : 'border-blue-200 bg-[#EAF2FA] text-[#10243A]'
          }`}
        >
          <div className="flex min-w-0 items-start gap-2">
            {notice.tone === 'success' ? (
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            ) : notice.tone === 'warning' ? (
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            ) : (
              <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            )}
            <span className="min-w-0 break-words">{notice.message}</span>
          </div>
          <button
            type="button"
            onClick={() => setNotice(null)}
            aria-label="Dismiss notification"
            className="shrink-0 opacity-70 hover:opacity-100"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* 6-Tab Navigation Strip */}
      <div
        role="tablist"
        aria-label="Evidence package sections"
        className="no-print flex items-center gap-1 overflow-x-auto border-b border-[#E2E8F0]"
      >
        {tabs.map((tab) => {
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              id={`tab-${tab.id}`}
              aria-selected={isActive}
              aria-controls={`panel-${tab.id}`}
              onClick={() => setActiveTab(tab.id)}
              className={`-mb-px inline-flex items-center gap-1.5 border-b-2 px-3.5 py-2.5 text-xs transition-colors whitespace-nowrap shrink-0 ${
                isActive
                  ? 'border-[#2463A6] font-semibold text-[#10243A]'
                  : 'border-transparent font-medium text-[#64748B] hover:border-[#CBD5E1] hover:text-[#172B3A]'
              }`}
            >
              <span>{tab.label}</span>
              {tab.count !== undefined && (
                <span
                  className={`font-mono text-[11px] tabular-nums ${
                    tab.alert
                      ? 'font-semibold text-[#C74646]'
                      : isActive
                      ? 'text-[#2463A6]'
                      : 'text-[#64748B]'
                  }`}
                >
                  {tab.count}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Active Tab Panel */}
      <div
        id={`panel-${activeTab}`}
        role="tabpanel"
        aria-labelledby={`tab-${activeTab}`}
        className="min-w-0"
      >
        {activeTab === 'overview' && (
          <EvidenceDocumentPreview bundle={bundle} onJumpToTab={setActiveTab} />
        )}

        {activeTab === 'checklist' && (
          <DynamicChecklistPanel
            manifest={pkg}
            canManageCompliance={permissions.canManageCompliance}
            onUpdateManualStatus={handleUpdateManualStatus}
            onSyncRecommendedAll={handleSyncRecommendedAll}
            onAttachAutoEvidence={handleAttachAutoEvidence}
            onInspectExclusionsForOrder={(order) => {
              setChecklistOrderFilter(order);
              setActiveTab('exclusions');
            }}
            onOpenCalibrationAudit={() => setActiveTab('calibration')}
            onOpenGateTelemetry={() => setActiveTab('telemetry')}
          />
        )}

        {activeTab === 'telemetry' && (
          <GateTelemetryPanel
            telemetry={tel}
            lastLiveEventLabel={lastLiveEventLabel}
            canCollectData={permissions.canCollectData}
            serverReadiness={serverReadiness}
            serverReadinessLoading={serverReadinessLoading}
            verifyingEndpoints={verifyingEndpoints}
            pullingUpstream={pullingUpstream}
            onVerifyEndpoints={() => void handleVerifyEndpoints()}
            onPullUpstreamTelemetry={() => void handlePullUpstreamTelemetry()}
            onPollHeartbeats={handlePollHeartbeats}
            onFlushOfflineQueue={handleFlushOfflineQueue}
            onRunSimulatedCapture={handleRunSimulatedCapture}
            onOpenSmartStation={onNavigate ? () => onNavigate('smart-station') : undefined}
            onOpenIntegrationSettings={onOpenStationIntegration}
          />
        )}

        {activeTab === 'calibration' && (
          <CalibrationAuditPanel
            audit={cal}
            onExportCsv={handleExportCalibrationCsv}
            onOpenChecklistItem={() => setActiveTab('checklist')}
          />
        )}

        {activeTab === 'exclusions' && (
          <ExclusionRegisterPanel
            mapping={exc}
            checklistOrderFilter={checklistOrderFilter}
            onClearChecklistOrderFilter={() => setChecklistOrderFilter(null)}
            onExportCsv={handleExportExclusionCsv}
            onOpenChecklist={() => setActiveTab('checklist')}
          />
        )}

        {activeTab === 'audit' && (
          <AuditTrailArchivePanel
            reports={state.reports}
            events={pkg.chainOfCustodyEvents}
            totalAuditEventCount={pkg.totalAuditEventCount}
            activeSurveyId={activeSurvey.id}
            storageMode={storageMode}
            selectedOrganisationId={selectedOrganisationId}
            cloudRevision={cloudRevision}
            canMigrateLegacyAudit={Boolean(
              selectedOrganisationId &&
                authOrganisations.some(
                  (m) =>
                    m.organisationId === selectedOrganisationId &&
                    m.status === 'active' &&
                    (m.role === 'Administrator' || m.role === 'Survey Manager')
                )
            )}
          />
        )}
      </div>

      {/* Ensure browser print always renders the structured evidence document */}
      {activeTab !== 'overview' && (
        <div className="hidden print:block">
          <EvidenceDocumentPreview bundle={bundle} />
        </div>
      )}
    </div>
  );
};
