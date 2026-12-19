import React, { useMemo, useState } from 'react';
import {
  Activity,
  AlertCircle,
  CheckCircle2,
  QrCode,
  RefreshCw,
  Scale,
  Send,
  ShieldCheck,
  UserCheck,
  UserX,
  WifiOff,
} from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';
import type {
  PassengerCategory,
  PassengerMeasurement,
  SanitisedBoardingPassData,
  SmartStation,
} from '../../types/domain';
import { parseAndSanitiseBoardingPass } from '../../station/bcbpParser';
import { matchBoardingPassToFlight } from '../../station/flightMatching';
import {
  evaluateStationSamplingSelection,
  generateStationMeasurementId,
  generateStationSessionId,
} from '../../station/samplingBridge';
import {
  evaluateStabilityWindow,
  generateSimulatedLoadStream,
  type SimulatedLoadScenario,
} from '../../station/loadCell';
import { validateStationMeasurementCapture } from '../../station/validation';
import { PhysicalStationTwin } from './PhysicalStationTwin';
import { TelemetryConnectionStrip, TelemetryPulseDot } from './TelemetryPulseDot';

type WorkflowStep =
  | 'STANDBY'
  | 'SCANNED_NOT_SELECTED'
  | 'SCANNED_SELECTED'
  | 'WEIGHED'
  | 'SYNCED_OR_REJECTED';

const BCBP_PRESETS: { label: string; raw: string; note: string }[] = [
  {
    label: 'IATA M1 · BW772 MUC→BKK (Valid)',
    raw: 'M1DOE/JOHN            EABC123 MUCBKKBW 0772 322Y024A0012 100',
    note: 'Contains name "DOE/JOHN" & PNR "ABC123" — stripped immediately at scanner edge',
  },
  {
    label: 'JSON · BW774 MUC→BKK (Wrong Gate Flight Check)',
    raw: JSON.stringify({
      airlineCode: 'BW',
      flightNumber: 'BW774',
      flightDate: '2026-11-19',
      origin: 'MUC',
      destination: 'BKK',
      seat: '19C',
      passengerName: 'TEST/PASSENGER',
      pnr: 'XYZ999',
    }),
    note: 'Tests gate flight isolation when station is bound to BW772',
  },
  {
    label: 'JSON · BW726 MUC→PVG (Cross-Survey Test)',
    raw: JSON.stringify({
      airlineCode: 'BW',
      flightNumber: 'BW726',
      flightDate: '2026-11-18',
      origin: 'MUC',
      destination: 'PVG',
      passengerName: 'CHEN/WEI',
      pnr: 'PVG881',
    }),
    note: 'Belongs to MUC–PVG survey; rejected by H24 MUC–BKK station isolation',
  },
  {
    label: 'IATA M1 · Unmatched Flight LH999 FRA→JFK',
    raw: 'M1SMITH/ALICE         EZZZ111 FRAJFKLH 0999 322C004K0088 100',
    note: 'Not in survey schedule; cleanly rejected before weighing',
  },
];

export const StationSimulatorPanel: React.FC<{
  selectedStationId: string;
  onSelectStationId: (id: string) => void;
}> = ({ selectedStationId, onSelectStationId }) => {
  const {
    state,
    serverReadiness,
    ingestStationMeasurement,
    recordStationSamplingOutcome,
    updateSmartStation,
  } = useAppStore();

  const station: SmartStation =
    state.smartStations.find((s) => s.stationId === selectedStationId) || state.smartStations[0];

  const [rawBarcodeInput, setRawBarcodeInput] = useState(BCBP_PRESETS[0].raw);
  const [step, setStep] = useState<WorkflowStep>('STANDBY');
  const [sequenceCounter, setSequenceCounter] = useState(1);
  const [currentSessionId, setCurrentSessionId] = useState<string>('');
  const [currentMeasurementId, setCurrentMeasurementId] = useState<string>('');
  const [currentIdempotencyKey, setCurrentIdempotencyKey] = useState<string>('');
  const [scanResult, setScanResult] = useState<SanitisedBoardingPassData | null>(null);
  const [scanError, setScanError] = useState<string | null>(null);
  const [flightMatchInfo, setFlightMatchInfo] = useState<ReturnType<typeof matchBoardingPassToFlight> | null>(null);
  const [samplingDecision, setSamplingDecision] = useState<ReturnType<typeof evaluateStationSamplingSelection> | null>(null);

  // Weighing simulator parameters
  const [passengerCategory, setPassengerCategory] = useState<PassengerCategory>('Male');
  const [targetMassKg, setTargetMassKg] = useState<number>(84.6);
  const [scenario, setScenario] = useState<SimulatedLoadScenario>('normal');
  const [simulateOffline, setSimulateOffline] = useState<boolean>(false);
  const [lastIngestResult, setLastIngestResult] = useState<ReturnType<typeof ingestStationMeasurement> | null>(null);
  const [validationResult, setValidationResult] = useState<ReturnType<typeof validateStationMeasurementCapture> | null>(null);
  const [capturedRecord, setCapturedRecord] = useState<PassengerMeasurement | null>(null);

  const loadSamples = useMemo(() => {
    if (step !== 'WEIGHED' && step !== 'SYNCED_OR_REJECTED') return [];
    return generateSimulatedLoadStream({
      targetMassKg,
      scenario,
      zeroOffsetKg: station.zeroOffsetKg,
      durationMs: Math.max(2600, station.stabilityConfig.windowMs + 400),
      samplingRateHz: station.stabilityConfig.samplingRateHz,
      seed: sequenceCounter * 13,
    });
  }, [step, targetMassKg, scenario, station.zeroOffsetKg, station.stabilityConfig, sequenceCounter]);

  const stabilityEval = useMemo(() => {
    if (loadSamples.length === 0) return null;
    return evaluateStabilityWindow(loadSamples, station.stabilityConfig);
  }, [loadSamples, station.stabilityConfig]);

  const liveWeightKg = useMemo(() => {
    if (step === 'STANDBY' || step === 'SCANNED_NOT_SELECTED' || step === 'SCANNED_SELECTED') {
      return 0;
    }
    if (stabilityEval?.measuredMassKg !== null && stabilityEval?.measuredMassKg !== undefined) {
      return stabilityEval.measuredMassKg;
    }
    const last = loadSamples[loadSamples.length - 1];
    return last ? last.totalKg : 0;
  }, [step, stabilityEval, loadSamples]);

  const cornerLoadsKg: [number, number, number, number] = useMemo(() => {
    if (step === 'STANDBY' || step === 'SCANNED_NOT_SELECTED' || step === 'SCANNED_SELECTED') {
      return [0, 0, 0, 0];
    }
    return stabilityEval?.cornerLoadsKg || [0, 0, 0, 0];
  }, [step, stabilityEval]);

  const assignedFlight = state.flights.find((f) => f.id === station.currentFlightId);

  const kioskDisplay = useMemo(() => {
    if (station.maintenanceStatus !== 'Operational') {
      return {
        msg: 'Station unavailable — maintenance lock active.',
        sub: station.lastError || 'Contact Weight & Balance Operations.',
      };
    }
    if (scanError) {
      return {
        msg: 'Boarding pass not accepted for this station.',
        sub: scanError,
      };
    }
    if (step === 'STANDBY') {
      return {
        msg: 'Welcome to Definite Weight. Please scan your boarding pass.',
        sub: assignedFlight
          ? `Active flight: ${assignedFlight.flightNumber} (${assignedFlight.routeCode})`
          : 'Ready for boarding pass scan.',
      };
    }
    if (step === 'SCANNED_NOT_SELECTED') {
      return {
        msg: 'Thank you. You may continue boarding.',
        sub: 'Not selected by survey sampling rule. No weight measurement recorded.',
      };
    }
    if (step === 'SCANNED_SELECTED') {
      return {
        msg: 'Please step onto the platform with your carry-on baggage.',
        sub: 'Stand still inside platform deck until stability bar completes.',
      };
    }
    if (step === 'WEIGHED') {
      if (stabilityEval?.stable) {
        return {
          msg: 'Stable combined mass captured. Ready to validate & synchronise.',
          sub: `${stabilityEval.measuredMassKg?.toFixed(1)} kg (spread ${stabilityEval.spreadKg.toFixed(2)} kg)`,
        };
      }
      return {
        msg: 'Hold position or clear platform — stability check incomplete.',
        sub: stabilityEval?.reason || 'Unstable load.',
      };
    }
    if (lastIngestResult?.outcome === 'Accepted') {
      return {
        msg: 'Measurement completed successfully.',
        sub: 'Thank you. You may proceed to board.',
      };
    }
    if (lastIngestResult?.outcome === 'Offline-Queued') {
      return {
        msg: 'Measurement completed successfully (Queued Offline).',
        sub: 'Stored locally with idempotency key for automatic sync.',
      };
    }
    if (lastIngestResult?.outcome === 'Duplicate') {
      return {
        msg: 'Duplicate session already synchronised (HTTP 409).',
        sub: lastIngestResult.message,
      };
    }
    return {
      msg: 'Measurement rejected by quality validation.',
      sub: lastIngestResult?.rejectionReasons[0] || 'See 8-gate validation detail.',
    };
  }, [station, scanError, step, assignedFlight, stabilityEval, lastIngestResult]);

  const handleScanBoardingPass = () => {
    setScanError(null);
    setLastIngestResult(null);
    setValidationResult(null);
    setCapturedRecord(null);

    if (station.maintenanceStatus !== 'Operational') {
      setScanError(`Station ${station.stationId} is in ${station.maintenanceStatus} mode.`);
      return;
    }

    const parsed = parseAndSanitiseBoardingPass(rawBarcodeInput, 2026);
    if (!parsed.ok || !parsed.data) {
      setScanError(parsed.error || 'Unable to parse boarding pass.');
      setScanResult(null);
      setFlightMatchInfo(null);
      setSamplingDecision(null);
      return;
    }

    setScanResult(parsed.data);

    const match = matchBoardingPassToFlight(parsed.data, station, state.flights, state.surveys);
    setFlightMatchInfo(match);
    if (!match.matched || !match.flight || !match.survey) {
      setScanError(match.reason);
      setSamplingDecision(null);
      return;
    }

    const decision = evaluateStationSamplingSelection({
      rule: station.samplingRule,
      passengerSequenceIndex: sequenceCounter,
    });
    setSamplingDecision(decision);
    setSequenceCounter((c) => c + 1);

    if (!decision.selected) {
      recordStationSamplingOutcome({
        surveyId: match.survey.id,
        flightId: match.flight.id,
        stationId: station.stationId,
        selectionMethod: station.samplingRule.method,
        outcome: 'not_selected',
      });
      setStep('SCANNED_NOT_SELECTED');
      return;
    }

    const sid = generateStationSessionId();
    const mid = generateStationMeasurementId(station.stationId);
    setCurrentSessionId(sid);
    setCurrentMeasurementId(mid);
    setCurrentIdempotencyKey(`IDEMP-${station.stationId}-${sid}`);
    setStep('SCANNED_SELECTED');
    updateSmartStation(station.stationId, { operationalStatus: 'MEASURING' }, `Passenger selected on ${station.stationId}; awaiting deck step-on.`);
  };

  const handlePassengerDeclinedOrUnavailable = (outcome: 'declined' | 'unavailable') => {
    if (!flightMatchInfo?.flight || !flightMatchInfo.survey) return;
    recordStationSamplingOutcome({
      surveyId: flightMatchInfo.survey.id,
      flightId: flightMatchInfo.flight.id,
      stationId: station.stationId,
      selectionMethod: station.samplingRule.method,
      outcome,
    });
    handleResetSession();
  };

  const handleRunStepOnWeighing = () => {
    if (!flightMatchInfo?.flight || !flightMatchInfo.survey) return;
    const now = new Date();
    const iso = now.toISOString();
    const dateStr = flightMatchInfo.flight.flightDate || iso.slice(0, 10);
    const timeStr = iso.slice(11, 16);
    const stream = generateSimulatedLoadStream({
      targetMassKg,
      scenario,
      zeroOffsetKg: station.zeroOffsetKg,
      durationMs: Math.max(2600, station.stabilityConfig.windowMs + 400),
      samplingRateHz: station.stabilityConfig.samplingRateHz,
      seed: sequenceCounter * 13,
    });
    const evalRes = evaluateStabilityWindow(stream, station.stabilityConfig);
    const device = state.devices.find((d) => d.deviceId === station.deviceId);

    const massKg = evalRes.measuredMassKg ?? (stream[stream.length - 1]?.totalKg || 0);
    const record: PassengerMeasurement = {
      id: currentMeasurementId || generateStationMeasurementId(station.stationId),
      surveyId: flightMatchInfo.survey.id,
      date: dateStr,
      time: timeStr,
      flightNumber: flightMatchInfo.flight.flightNumber,
      originAirport: flightMatchInfo.flight.originAirport,
      destinationAirport: flightMatchInfo.flight.destinationAirport,
      routeCode: flightMatchInfo.flight.routeCode,
      direction: flightMatchInfo.flight.direction,
      season: flightMatchInfo.flight.season,
      aircraftType: flightMatchInfo.resolvedAircraftType || flightMatchInfo.flight.aircraftType,
      passengerCategory,
      measuredMassKg: massKg,
      originalMassKg: massKg,
      unit: 'kg',
      rawImportUnit: 'kg',
      personalBelongingsIncluded: 'Yes',
      handBaggageIncluded: 'Yes',
      inclusionSource: 'explicit',
      deviceId: station.deviceId,
      operatorId: station.stationId,
      measurementLocation: `${station.airport} Gate ${station.boardingGate}`,
      calibrationStatus: 'Verified',
      notes: `Smart Station ${station.stationId} (${station.operatingMode === 'SIMULATOR' ? 'Simulated' : 'Hardware'}) — Combined passenger + carry-on mass.`,
      qualityStatus: 'Valid',
      isFlagged: false,
      isExcluded: false,
      correctionHistory: [],
      createdAt: iso,
      flightId: flightMatchInfo.flight.id,
      stationId: station.stationId,
      sessionId: currentSessionId,
      combinedMassKg: massKg,
      measurementTimestamp: iso,
      captureSource:
        station.operatingMode === 'SIMULATOR'
          ? 'smart-station-simulated'
          : 'smart-station-hardware',
      sensorStatus: evalRes.sensorDisconnected
        ? 'Disconnected'
        : evalRes.overload
        ? 'Overload'
        : 'Connected',
      stabilityStatus: evalRes.stable
        ? 'Stable'
        : evalRes.status === 'TimedOut'
        ? 'TimedOut'
        : 'Unstable',
      validationStatus: 'Accepted',
      samplingStatus: 'Selected',
      synchronisationStatus: simulateOffline || station.connectivityStatus === 'Offline' ? 'Queued-Offline' : 'Synced',
      hardwareVersion: station.hardwareVersion,
      firmwareVersion: station.firmwareVersion,
      softwareVersion: station.softwareVersion,
    };

    const val = validateStationMeasurementCapture({
      measurement: record,
      station,
      device,
      calibrationRecords: state.calibrationRecords,
      stability: evalRes,
      flight: flightMatchInfo.flight,
      survey: flightMatchInfo.survey,
      thresholds: state.settings.qualityThresholds,
      existingMeasurements: state.passengerMeasurements,
      existingQueue: state.stationQueue,
    });

    setCapturedRecord(record);
    setValidationResult(val);
    setStep('WEIGHED');
  };

  const handleSyncCapturedMeasurement = () => {
    if (!capturedRecord || !stabilityEval) return;
    const res = ingestStationMeasurement({
      measurement: capturedRecord,
      idempotencyKey: currentIdempotencyKey,
      stationId: station.stationId,
      stability: stabilityEval,
      forceOffline: simulateOffline,
    });
    setLastIngestResult(res);
    setStep('SYNCED_OR_REJECTED');
  };

  const handleResetSession = () => {
    setStep('STANDBY');
    setScanError(null);
    setScanResult(null);
    setFlightMatchInfo(null);
    setSamplingDecision(null);
    setCurrentSessionId('');
    setCurrentMeasurementId('');
    setCurrentIdempotencyKey('');
    setValidationResult(null);
    setLastIngestResult(null);
    setCapturedRecord(null);
    if (station.maintenanceStatus === 'Operational' && station.connectivityStatus === 'Online') {
      updateSmartStation(station.stationId, { operationalStatus: 'WAITING FOR PASSENGER' });
    }
  };

  const flightsById = useMemo(() => {
    const map = new Map<string, { flightNumber: string; routeCode: string }>();
    for (const f of state.flights) {
      map.set(f.id, { flightNumber: f.flightNumber, routeCode: f.routeCode });
    }
    return map;
  }, [state.flights]);

  const pendingQueueCount = useMemo(
    () =>
      state.stationQueue.filter(
        (q) =>
          q.stationId === station.stationId &&
          (q.status === 'Pending' || q.status === 'Retrying')
      ).length,
    [state.stationQueue, station.stationId]
  );

  // Stability waveform SVG points + last sample marker coordinates
  const chartData = useMemo(() => {
    if (loadSamples.length < 2) return { points: '', lastX: 0, lastY: 0 };
    const minM = Math.min(...loadSamples.map((s) => s.totalKg)) - 1;
    const maxM = Math.max(...loadSamples.map((s) => s.totalKg)) + 1;
    const span = Math.max(2, maxM - minM);
    const maxT = loadSamples[loadSamples.length - 1].timestampMs || 1;
    let lastX = 0;
    let lastY = 0;
    const points = loadSamples
      .map((s) => {
        const x = (s.timestampMs / maxT) * 320;
        const y = 80 - ((s.totalKg - minM) / span) * 68;
        lastX = x;
        lastY = y;
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');
    return { points, lastX, lastY };
  }, [loadSamples]);

  return (
    <div className="space-y-5">
      {/* Operating Mode Notice + Station Picker */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#E2E8F0] bg-white px-5 py-3.5">
        <div className="flex flex-wrap items-center gap-3">
          <label htmlFor="sim-station-select" className="text-xs font-semibold text-[#172B3A]">
            Active Station:
          </label>
          <select
            id="sim-station-select"
            value={station.stationId}
            onChange={(e) => {
              onSelectStationId(e.target.value);
              handleResetSession();
            }}
            className="rounded-md border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs font-medium text-[#172B3A]"
          >
            {state.smartStations.map((s) => (
              <option key={s.stationId} value={s.stationId}>
                {s.stationId} · {s.airport} Gate {s.boardingGate} ({s.operationalStatus})
              </option>
            ))}
          </select>
          <span className="rounded border border-sky-200 bg-sky-50 px-2 py-0.5 text-[11px] font-semibold text-sky-800">
            Mode A · Built-in Simulator
          </span>
        </div>

        <button
          type="button"
          onClick={handleResetSession}
          className="inline-flex items-center gap-1.5 rounded-md border border-[#E2E8F0] bg-white px-3 py-1.5 text-xs font-medium text-[#172B3A] hover:bg-[#F5F7FA]"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          <span>Controlled Reset</span>
        </button>
      </div>

      {/* Real-Time Telemetry Channel Status Strip & Gate Switcher */}
      <TelemetryConnectionStrip
        station={station}
        allStations={state.smartStations}
        onSelectStation={(id) => {
          onSelectStationId(id);
          handleResetSession();
        }}
        serverReadiness={serverReadiness}
        simulateOffline={simulateOffline}
        isMeasuring={step === 'SCANNED_SELECTED' || step === 'WEIGHED'}
        hasLoadFault={Boolean(
          stabilityEval?.bagOverhang ||
            stabilityEval?.overload ||
            stabilityEval?.sensorDisconnected
        )}
        pendingQueueCount={pendingQueueCount}
        flightsById={flightsById}
      />

      {/* Physical Station Digital Twin */}
      <PhysicalStationTwin
        station={station}
        liveWeightKg={liveWeightKg}
        cornerLoadsKg={cornerLoadsKg}
        kioskMessage={kioskDisplay.msg}
        kioskSubMessage={kioskDisplay.sub}
        bagOverhang={stabilityEval?.bagOverhang}
        overload={stabilityEval?.overload}
        flightLabel={assignedFlight ? `${assignedFlight.flightNumber} · ${assignedFlight.routeCode}` : undefined}
        samplingPrompt={
          samplingDecision
            ? `${samplingDecision.methodUsed.toUpperCase()} · ${samplingDecision.reason}`
            : undefined
        }
      />

      {/* Interactive 9-Step Workflow Controls */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Step 1-4: Boarding Pass Scan & Sampling Gate */}
        <div className="rounded-lg border border-[#E2E8F0] bg-white p-5 lg:col-span-6">
          <div className="flex items-center justify-between border-b border-[#E2E8F0] pb-3">
            <div className="flex items-center gap-2">
              <QrCode className="h-4 w-4 text-[#2463A6]" />
              <h4 className="font-display text-sm font-bold text-[#172B3A]">
                1. Boarding-Pass Scan & Sampling Gate
              </h4>
            </div>
            <span className="font-mono text-[11px] text-[#64748B]">
              Pax Seq #{sequenceCounter} · {station.samplingRule.mode}
            </span>
          </div>

          <div className="mt-3 space-y-3">
            <div>
              <label htmlFor="bcbp-preset" className="mb-1 block text-xs font-medium text-[#475569]">
                Test Boarding-Pass Preset (IATA BCBP M1 or JSON)
              </label>
              <select
                id="bcbp-preset"
                value={rawBarcodeInput}
                onChange={(e) => setRawBarcodeInput(e.target.value)}
                className="w-full rounded-md border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs text-[#172B3A]"
              >
                {BCBP_PRESETS.map((p) => (
                  <option key={p.label} value={p.raw}>
                    {p.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="bcbp-raw-input" className="mb-1 block text-xs font-medium text-[#475569]">
                Raw Scanner Input (PII discarded at edge, never stored)
              </label>
              <textarea
                id="bcbp-raw-input"
                rows={2}
                value={rawBarcodeInput}
                onChange={(e) => setRawBarcodeInput(e.target.value)}
                className="w-full rounded-md border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 py-1.5 font-mono text-xs text-[#172B3A]"
              />
            </div>

            <button
              type="button"
              onClick={handleScanBoardingPass}
              className="inline-flex w-full items-center justify-center gap-2 rounded-md bg-[#10243A] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0B1726]"
            >
              <QrCode className="h-3.5 w-3.5" />
              <span>Scan Boarding Pass & Evaluate Sampling</span>
            </button>

            {scanError && (
              <div className="rounded-md border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800">
                <div className="font-semibold">Scan / Flight Match Rejected</div>
                <div className="mt-0.5">{scanError}</div>
              </div>
            )}

            {scanResult && (
              <div className="rounded-md border border-[#E2E8F0] bg-[#F8FAFC] p-3 text-xs">
                <div className="flex items-center justify-between font-semibold text-[#172B3A]">
                  <span>Sanitised BCBP Output ({scanResult.format})</span>
                  <span className="text-emerald-700">PII Stripped</span>
                </div>
                <div className="mt-1.5 grid grid-cols-2 gap-x-3 gap-y-1 font-mono text-[11px]">
                  <div>Flight: {scanResult.flightNumber}</div>
                  <div>Route: {scanResult.origin}-{scanResult.destination}</div>
                  <div>Date: {scanResult.flightDate}</div>
                  <div>Seat/Cabin: {scanResult.seat || '--'} / {scanResult.cabinClass || '--'}</div>
                </div>
                <div className="mt-1.5 text-[11px] text-[#64748B]">
                  Discarded at edge: {scanResult.discardedFields.join(', ')}
                </div>
              </div>
            )}

            {flightMatchInfo?.matched && samplingDecision && (
              <div
                className={`rounded-md border p-3 text-xs ${
                  samplingDecision.selected
                    ? 'border-sky-200 bg-sky-50 text-sky-900'
                    : 'border-slate-200 bg-slate-50 text-slate-800'
                }`}
              >
                <div className="font-semibold">
                  {samplingDecision.selected ? 'SELECTED FOR WEIGHING' : 'NOT SELECTED (PROCEED TO BOARD)'}
                </div>
                <div className="mt-0.5">{samplingDecision.reason}</div>
                <div className="mt-1 text-[11px] text-[#475569]">
                  Verified Aircraft: {flightMatchInfo.resolvedAircraftType} ({flightMatchInfo.aircraftDataSource})
                </div>

                {step === 'SCANNED_SELECTED' && (
                  <div className="mt-2.5 flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => handlePassengerDeclinedOrUnavailable('declined')}
                      className="inline-flex items-center gap-1 rounded border border-[#E2E8F0] bg-white px-2.5 py-1 text-[11px] font-medium text-[#172B3A] hover:bg-slate-100"
                    >
                      <UserX className="h-3 w-3 text-amber-600" />
                      <span>Passenger Declined (No Replacement)</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handlePassengerDeclinedOrUnavailable('unavailable')}
                      className="inline-flex items-center gap-1 rounded border border-[#E2E8F0] bg-white px-2.5 py-1 text-[11px] font-medium text-[#172B3A] hover:bg-slate-100"
                    >
                      <UserCheck className="h-3 w-3 text-slate-600" />
                      <span>Unavailable / Bypass</span>
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Step 5-9: Automatic Weighing, 8-Gate Validation & Synchronisation */}
        <div className="rounded-lg border border-[#E2E8F0] bg-white p-5 lg:col-span-6">
          <div className="flex items-center justify-between border-b border-[#E2E8F0] pb-3">
            <div className="flex items-center gap-2">
              <Scale className="h-4 w-4 text-[#2463A6]" />
              <h4 className="font-display text-sm font-bold text-[#172B3A]">
                2. Platform Load, Stability & 8-Gate Validation
              </h4>
            </div>
            <label className="inline-flex items-center gap-1.5 text-xs text-[#475569]">
              <input
                type="checkbox"
                checked={simulateOffline}
                onChange={(e) => setSimulateOffline(e.target.checked)}
                className="rounded border-[#CBD5E1]"
              />
              <WifiOff className="h-3.5 w-3.5" />
              <span>Simulate Offline</span>
            </label>
          </div>

          <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label htmlFor="sim-pax-cat" className="mb-1 block text-xs font-medium text-[#475569]">
                Passenger Category
              </label>
              <select
                id="sim-pax-cat"
                value={passengerCategory}
                onChange={(e) => setPassengerCategory(e.target.value as PassengerCategory)}
                className="w-full rounded-md border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs text-[#172B3A]"
              >
                <option value="Male">Male</option>
                <option value="Female">Female</option>
                <option value="Adult (All)">Adult (All)</option>
                <option value="Child">Child</option>
                <option value="Infant">Infant</option>
              </select>
            </div>
            <div>
              <label htmlFor="sim-mass-kg" className="mb-1 block text-xs font-medium text-[#475569]">
                Combined Mass (kg)
              </label>
              <input
                id="sim-mass-kg"
                type="number"
                step="0.1"
                min="0"
                max="320"
                value={targetMassKg}
                onChange={(e) => setTargetMassKg(parseFloat(e.target.value) || 0)}
                className="w-full rounded-md border border-[#E2E8F0] bg-white px-2.5 py-1.5 font-mono text-xs text-[#172B3A]"
              />
            </div>
            <div>
              <label htmlFor="sim-load-scenario" className="mb-1 block text-xs font-medium text-[#475569]">
                Load-Cell Scenario
              </label>
              <select
                id="sim-load-scenario"
                value={scenario}
                onChange={(e) => setScenario(e.target.value as SimulatedLoadScenario)}
                className="w-full rounded-md border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs text-[#172B3A]"
              >
                <option value="normal">Normal Stable Step-On</option>
                <option value="unstable">Unstable / Moving Passenger</option>
                <option value="zero_load">Zero Load (&lt;10 kg Empty)</option>
                <option value="overload">Overload (&gt;250 kg)</option>
                <option value="bag_overhang">Carry-on Bag Overhang</option>
                <option value="sensor_disconnect">Sensor Disconnect Fault</option>
              </select>
            </div>
          </div>

          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              disabled={step !== 'SCANNED_SELECTED' && step !== 'WEIGHED'}
              onClick={handleRunStepOnWeighing}
              className="inline-flex flex-1 items-center justify-center gap-2 rounded-md bg-[#2463A6] px-3 py-2 text-xs font-semibold text-white hover:bg-[#1D518A] disabled:cursor-not-allowed disabled:opacity-45"
            >
              <Activity className="h-3.5 w-3.5" />
              <span>Simulate Step-On & Evaluate Stability</span>
            </button>

            <button
              type="button"
              disabled={step !== 'WEIGHED' && step !== 'SYNCED_OR_REJECTED'}
              onClick={handleSyncCapturedMeasurement}
              className="inline-flex flex-1 items-center justify-center gap-2 rounded-md bg-emerald-700 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-45"
            >
              <Send className="h-3.5 w-3.5" />
              <span>
                {step === 'SYNCED_OR_REJECTED'
                  ? 'Test Idempotent Replay'
                  : 'Validate & Transmit to Engine'}
              </span>
            </button>
          </div>

          {/* 10 Hz Stability Trace */}
          {stabilityEval && (
            <div className="mt-3 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] p-3">
              <div className="flex items-center justify-between text-xs">
                <span className="inline-flex items-center gap-2 font-semibold text-[#172B3A]">
                  <TelemetryPulseDot
                    tone={stabilityEval.stable ? 'live' : 'fault'}
                  />
                  <span>
                    10 Hz Load-Cell Stability Window ({stabilityEval.elapsedMs} ms · {stabilityEval.sampleCount} samples)
                  </span>
                </span>
                <span
                  className={`font-mono font-semibold ${
                    stabilityEval.stable ? 'text-emerald-700' : 'text-rose-700'
                  }`}
                >
                  {stabilityEval.status.toUpperCase()} · spread {stabilityEval.spreadKg.toFixed(2)} kg
                </span>
              </div>
              {chartData.points && (
                <svg viewBox="0 0 320 88" className="mt-2 h-20 w-full rounded border border-[#E2E8F0] bg-white">
                  <polyline
                    fill="none"
                    stroke={stabilityEval.stable ? '#2463A6' : '#DC2626'}
                    strokeWidth="2"
                    points={chartData.points}
                  />
                  <circle
                    cx={chartData.lastX}
                    cy={chartData.lastY}
                    r="6"
                    fill={stabilityEval.stable ? '#2463A6' : '#DC2626'}
                    opacity="0.25"
                    className="motion-safe:animate-pulse"
                  />
                  <circle
                    cx={chartData.lastX}
                    cy={chartData.lastY}
                    r="3"
                    fill={stabilityEval.stable ? '#10B981' : '#DC2626'}
                  />
                </svg>
              )}
              <div className="mt-1.5 text-[11px] text-[#475569]">{stabilityEval.reason}</div>
            </div>
          )}

          {/* 8-Gate Validation Matrix */}
          {validationResult && (
            <div className="mt-3 rounded-md border border-[#E2E8F0] p-3">
              <div className="mb-2 flex items-center justify-between text-xs">
                <span className="flex items-center gap-1.5 font-semibold text-[#172B3A]">
                  <ShieldCheck className="h-4 w-4 text-[#2463A6]" />
                  <span>8-Gate Measurement Validation</span>
                </span>
                <span
                  className={`font-semibold ${
                    validationResult.valid ? 'text-emerald-700' : 'text-rose-700'
                  }`}
                >
                  {validationResult.valid ? 'ALL GATES PASSED' : 'VALIDATION REJECTED'}
                </span>
              </div>
              <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                {validationResult.gates.map((g) => (
                  <div
                    key={g.gateNumber}
                    className={`flex items-start gap-1.5 rounded border px-2 py-1 text-[11px] ${
                      g.passed
                        ? 'border-emerald-200 bg-emerald-50/50 text-emerald-900'
                        : 'border-rose-200 bg-rose-50 text-rose-900'
                    }`}
                  >
                    {g.passed ? (
                      <CheckCircle2 className="mt-0.5 h-3 w-3 shrink-0 text-emerald-600" />
                    ) : (
                      <AlertCircle className="mt-0.5 h-3 w-3 shrink-0 text-rose-600" />
                    )}
                    <div>
                      <div className="font-semibold">
                        G{g.gateNumber}. {g.gateName}
                      </div>
                      <div className="text-[10px] opacity-90">{g.detail}</div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {lastIngestResult && (
            <div
              className={`mt-3 rounded-md border p-3 text-xs ${
                lastIngestResult.outcome === 'Accepted'
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                  : lastIngestResult.outcome === 'Offline-Queued'
                  ? 'border-amber-200 bg-amber-50 text-amber-900'
                  : 'border-rose-200 bg-rose-50 text-rose-900'
              }`}
            >
              <div className="flex items-center justify-between font-semibold">
                <span>API Response: HTTP {lastIngestResult.httpStatus} · {lastIngestResult.outcome}</span>
                <span className="font-mono text-[11px]">{lastIngestResult.idempotencyKey}</span>
              </div>
              <div className="mt-1">{lastIngestResult.message}</div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
