import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Download,
  Edit3,
  Flag,
  History,
  Luggage,
  Plus,
  Search,
  ShieldCheck,
  Upload,
  UserPlus,
  X,
} from 'lucide-react';
import { useAppStore } from '../store/useAppStore';
import type {
  BaggageMeasurement,
  Direction,
  InclusionStatus,
  PassengerCategory,
  PassengerMeasurement,
  SamplingSelectionMethod,
  Season,
  WeighingUnitType,
} from '../types/domain';
import {
  autoMapCsvColumns,
  CSV_FIELD_LABELS,
  CsvTargetField,
  CsvValidatedRow,
  exportMeasurementsToCsv,
  generatePassengerCsvTemplate,
  parseCsvText,
  parseMeasurementCsvChunked,
} from '../engine/csv';
import { StatusLabel } from '../components/InfoTooltip';

function downloadTextFile(filename: string, content: string, mime = 'text/csv;charset=utf-8;') {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function InclusionBadge({ status, legacy }: { status: InclusionStatus; legacy?: boolean }) {
  const cls =
    status === 'Yes'
      ? 'border-emerald-200 bg-emerald-50 text-[#16845B]'
      : status === 'No'
      ? 'border-amber-200 bg-amber-50 text-[#D98B20]'
      : 'border-red-200 bg-red-50 text-[#C74646]';
  return (
    <span className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-semibold ${cls}`}>
      {status}
      {legacy && <span className="font-normal opacity-80">(legacy)</span>}
    </span>
  );
}

const PAGE_SIZE = 50;

export const DataCollectionPage: React.FC<{ initialTab?: 'records' | 'add' | 'csv' | 'baggage' }> = ({
  initialTab = 'records',
}) => {
  const {
    state,
    activeSurvey,
    permissions,
    eligibilityBySurvey,
    addPassengerMeasurement,
    importPassengerMeasurements,
    editPassengerMeasurement,
    toggleFlagMeasurement,
    toggleExcludeMeasurement,
    addBaggageMeasurement,
  } = useAppStore();

  const [tab, setTab] = useState<'records' | 'add' | 'csv' | 'baggage'>(initialTab);
  const [feedback, setFeedback] = useState<string>('');

  // Table Filters & Pagination
  const [search, setSearch] = useState('');
  const [surveyFilter, setSurveyFilter] = useState<string>('ALL');
  const [dateFilter, setDateFilter] = useState('');
  const [routeFilter, setRouteFilter] = useState('ALL');
  const [flightFilter, setFlightFilter] = useState('ALL');
  const [catFilter, setCatFilter] = useState('ALL');
  const [deviceFilter, setDeviceFilter] = useState('ALL');
  const [qualityFilter, setQualityFilter] = useState('ALL');
  const [page, setPage] = useState(1);

  // Manual Passenger Entry Form State (explicit inclusion selection required — never pre-checked)
  const [formSurveyId, setFormSurveyId] = useState(activeSurvey?.id || state.surveys[0]?.id || '');
  const [formDate, setFormDate] = useState('2026-11-20');
  const [formTime, setFormTime] = useState('19:35');
  const [formFlight, setFormFlight] = useState('BW772');
  const [formOrigin, setFormOrigin] = useState('MUC');
  const [formDest, setFormDest] = useState('BKK');
  const [formDir, setFormDir] = useState<Direction>('Outbound');
  const [formSeason, setFormSeason] = useState<Season>('Autumn');
  const [formAircraft, setFormAircraft] = useState(activeSurvey?.aircraftType || 'A350-900');
  const [formCategory, setFormCategory] = useState<PassengerCategory>('Adult (All)');
  const [formMass, setFormMass] = useState('81.4');
  const [formPersonalBelongings, setFormPersonalBelongings] = useState<'' | InclusionStatus>('');
  const [formHandBaggage, setFormHandBaggage] = useState<'' | InclusionStatus>('');
  const [formDevice, setFormDevice] = useState(state.devices[0]?.deviceId || 'DW-SC-01');
  const [formOperator, setFormOperator] = useState('OP-101');
  const [formLocation, setFormLocation] = useState('MUC Terminal 2 Gate H24');
  const [formNotes, setFormNotes] = useState('');
  const [formWeighingUnit, setFormWeighingUnit] = useState<WeighingUnitType>('individual');
  const [formPairedInfantCount, setFormPairedInfantCount] = useState('1');
  const [formOccupiesOwnSeat, setFormOccupiesOwnSeat] = useState(true);
  const [formSelectionMethod, setFormSelectionMethod] = useState<SamplingSelectionMethod>('systematic_interval');
  const [formSelectionProbability, setFormSelectionProbability] = useState('');
  const [formSamplingStratum, setFormSamplingStratum] = useState('');
  const [formSamplingEligible, setFormSamplingEligible] = useState(true);
  const [formSelectionOutcome, setFormSelectionOutcome] = useState<'selected' | 'declined' | 'unavailable' | 'not_selected' | 'unknown'>('selected');
  const [formError, setFormError] = useState('');

  // Manual Baggage Entry State
  const [bagSurveyId, setBagSurveyId] = useState(activeSurvey?.id || state.surveys[0]?.id || '');
  const [bagId, setBagId] = useState(`TAG-${Math.floor(1000 + Math.random() * 9000)}`);
  const [bagDate, setBagDate] = useState('2026-11-20');
  const [bagFlight, setBagFlight] = useState('BW722');
  const [bagOrigin, setBagOrigin] = useState('MUC');
  const [bagDest, setBagDest] = useState('PEK');
  const [bagDir, setBagDir] = useState<Direction>('Outbound');
  const [bagLocType, setBagLocType] = useState<'Departure' | 'Arrival'>('Departure');
  const [bagWeight, setBagWeight] = useState('19.8');
  const [bagCountPerPax, setBagCountPerPax] = useState('1');
  const [bagDevice, setBagDevice] = useState('DW-BAG-01');

  // CSV Import State
  const [csvSurveyId, setCsvSurveyId] = useState(activeSurvey?.id || state.surveys[0]?.id || '');
  const [csvFileName, setCsvFileName] = useState('');
  const [csvHeaders, setCsvHeaders] = useState<string[]>([]);
  const [csvRows, setCsvRows] = useState<string[][]>([]);
  const [csvMapping, setCsvMapping] = useState<Record<number, CsvTargetField>>({});
  const [csvValidated, setCsvValidated] = useState<CsvValidatedRow[]>([]);
  const [csvProgress, setCsvProgress] = useState<{ processed: number; total: number; pct: number } | null>(null);
  const [csvDuplicateCount, setCsvDuplicateCount] = useState(0);
  const [csvError, setCsvError] = useState('');
  const csvValidationSeqRef = useRef(0);

  // Record Inspector & Editor Modal
  const [selectedRecord, setSelectedRecord] = useState<PassengerMeasurement | null>(null);
  const [editMass, setEditMass] = useState('');
  const [editFlight, setEditFlight] = useState('');
  const [editCategory, setEditCategory] = useState<PassengerCategory>('Adult (All)');
  const [editPersonalBelongings, setEditPersonalBelongings] = useState<InclusionStatus>('Unknown');
  const [editHandBaggage, setEditHandBaggage] = useState<InclusionStatus>('Unknown');
  const [editNotes, setEditNotes] = useState('');
  const [editWeighingUnit, setEditWeighingUnit] = useState<WeighingUnitType>('individual');
  const [editPairedInfantCount, setEditPairedInfantCount] = useState('0');
  const [editOccupiesOwnSeat, setEditOccupiesOwnSeat] = useState(true);
  const [editSelectionMethod, setEditSelectionMethod] = useState<SamplingSelectionMethod>('unknown');
  const [editSelectionProbability, setEditSelectionProbability] = useState('');
  const [editSamplingStratum, setEditSamplingStratum] = useState('');
  const [editSamplingEligible, setEditSamplingEligible] = useState(true);
  const [editSelectionOutcome, setEditSelectionOutcome] = useState<'selected' | 'declined' | 'unavailable' | 'not_selected' | 'unknown'>('unknown');
  const [editReason, setEditReason] = useState('');

  useEffect(() => {
    setPage(1);
  }, [search, surveyFilter, dateFilter, routeFilter, flightFilter, catFilter, deviceFilter, qualityFilter]);

  const uniqueRoutes = useMemo(
    () => Array.from(new Set(state.passengerMeasurements.map((m) => m.routeCode).filter(Boolean))),
    [state.passengerMeasurements]
  );
  const uniqueFlights = useMemo(
    () => Array.from(new Set(state.passengerMeasurements.map((m) => m.flightNumber).filter(Boolean))),
    [state.passengerMeasurements]
  );

  const filteredMeasurements = useMemo(() => {
    return state.passengerMeasurements.filter((m) => {
      if (surveyFilter !== 'ALL' && m.surveyId !== surveyFilter) return false;
      if (dateFilter && m.date !== dateFilter) return false;
      if (routeFilter !== 'ALL' && m.routeCode !== routeFilter) return false;
      if (flightFilter !== 'ALL' && m.flightNumber !== flightFilter) return false;
      if (catFilter !== 'ALL' && m.passengerCategory !== catFilter) return false;
      if (deviceFilter !== 'ALL' && m.deviceId !== deviceFilter) return false;
      if (qualityFilter !== 'ALL' && m.qualityStatus !== qualityFilter) return false;
      if (search.trim()) {
        const q = search.toLowerCase();
        const hit =
          m.id.toLowerCase().includes(q) ||
          m.flightNumber.toLowerCase().includes(q) ||
          m.routeCode.toLowerCase().includes(q) ||
          m.notes.toLowerCase().includes(q);
        if (!hit) return false;
      }
      return true;
    });
  }, [
    state.passengerMeasurements,
    surveyFilter,
    dateFilter,
    routeFilter,
    flightFilter,
    catFilter,
    deviceFilter,
    qualityFilter,
    search,
  ]);

  const totalPages = Math.max(1, Math.ceil(filteredMeasurements.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pagedMeasurements = useMemo(() => {
    const start = (safePage - 1) * PAGE_SIZE;
    return filteredMeasurements.slice(start, start + PAGE_SIZE);
  }, [filteredMeasurements, safePage]);

  const showToast = (msg: string) => {
    setFeedback(msg);
    setTimeout(() => setFeedback(''), 5000);
  };

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');
    const massNum = parseFloat(formMass);
    if (!formSurveyId || !formDate || !formFlight.trim() || formOrigin.trim().length !== 3 || formDest.trim().length !== 3) {
      setFormError('Please provide Survey, Date, Flight Number, and 3-letter Origin/Destination codes.');
      return;
    }
    if (Number.isNaN(massNum) || !Number.isFinite(massNum) || massNum <= 0) {
      setFormError('Measured passenger mass must be a positive number in kg.');
      return;
    }
    if (!formPersonalBelongings || !formHandBaggage) {
      setFormError(
        'You must explicitly select Personal Belongings Included and Hand Baggage Included (Yes, No, or Unknown). Blank defaults are not permitted.'
      );
      return;
    }
    if (!formOperator.trim() || !formLocation.trim()) {
      setFormError('Operator ID and Measurement Location are required for audit traceability.');
      return;
    }

    const pairedCount =
      formWeighingUnit === 'adult_with_infant_pair'
        ? Math.max(0, Math.round(parseFloat(formPairedInfantCount)))
        : 0;
    if (formWeighingUnit === 'adult_with_infant_pair') {
      if (!Number.isFinite(pairedCount) || pairedCount < 1) {
        setFormError('Paired adult + accompanying infant entries must specify at least 1 accompanying infant.');
        return;
      }
      if (formCategory === 'Child' || formCategory === 'Infant') {
        setFormError('Paired adult + infant measurements must use an Adult passenger category (Adult (All), Male, or Female).');
        return;
      }
    }
    const selProb =
      formSelectionProbability.trim() === '' ? null : parseFloat(formSelectionProbability);
    if (selProb !== null && (!Number.isFinite(selProb) || selProb <= 0 || selProb > 1)) {
      setFormError('Selection probability must be blank (unknown) or a number strictly between 0 and 1.');
      return;
    }

    const dev = state.devices.find((d) => d.deviceId === formDevice);
    const calStatus: PassengerMeasurement['calibrationStatus'] = !dev
      ? 'Unverified'
      : !dev.calibrationCertRef?.trim()
      ? 'Missing'
      : dev.calibrationExpiryDate && dev.calibrationExpiryDate < formDate
      ? 'Expired'
      : 'Verified';

    const protocolIncomplete = formPersonalBelongings !== 'Yes' || formHandBaggage !== 'Yes';
    const flagged =
      calStatus !== 'Verified' ||
      protocolIncomplete ||
      formWeighingUnit === 'legacy_unverified_infant';

    const newId = `PM-${formOrigin.trim().toUpperCase()}-${String(state.passengerMeasurements.length + 1).padStart(4, '0')}`;
    const record: PassengerMeasurement = {
      id: newId,
      surveyId: formSurveyId,
      date: formDate,
      time: formTime,
      flightNumber: formFlight.trim().toUpperCase(),
      originAirport: formOrigin.trim().toUpperCase(),
      destinationAirport: formDest.trim().toUpperCase(),
      routeCode: `${formOrigin.trim().toUpperCase()}-${formDest.trim().toUpperCase()}`,
      direction: formDir,
      season: formSeason,
      aircraftType: formAircraft,
      passengerCategory: formCategory,
      measuredMassKg: massNum,
      originalMassKg: massNum,
      unit: 'kg',
      rawImportUnit: 'kg',
      personalBelongingsIncluded: formPersonalBelongings,
      handBaggageIncluded: formHandBaggage,
      inclusionSource: 'manual',
      deviceId: formDevice,
      operatorId: formOperator.trim(),
      measurementLocation: formLocation.trim(),
      calibrationStatus: calStatus,
      notes: formNotes || 'Manual operational entry',
      qualityStatus: flagged ? 'Flagged' : 'Valid',
      isFlagged: flagged,
      isExcluded: false,
      correctionHistory: [],
      createdAt: new Date().toISOString(),
      weighingUnitType: formWeighingUnit,
      pairedInfantCount: pairedCount,
      peopleRepresentedCount: formWeighingUnit === 'adult_with_infant_pair' ? 1 + pairedCount : 1,
      occupiesOwnSeat: formCategory === 'Infant' && formWeighingUnit !== 'adult_with_infant_pair' ? formOccupiesOwnSeat : formOccupiesOwnSeat,
      legacyInfantReviewFlag: formWeighingUnit === 'legacy_unverified_infant',
      selectionMethod: formSelectionMethod,
      samplingStratum: formSamplingStratum.trim() || undefined,
      selectionProbability: selProb,
      samplingEligible: formSamplingEligible,
      selectionOutcome: formSelectionOutcome,
      samplingTimestamp: new Date().toISOString(),
    };

    addPassengerMeasurement(record);
    showToast(
      `Recorded ${record.id} (${record.measuredMassKg.toFixed(1)} kg · ${record.weighingUnitType === 'adult_with_infant_pair' ? `Paired +${pairedCount} infant` : record.weighingUnitType === 'legacy_unverified_infant' ? 'Legacy infant review' : 'Individual'}).`
    );
    setTab('records');
  };

  const handleBaggageSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const weight = parseFloat(bagWeight);
    if (!bagSurveyId || !bagFlight.trim() || Number.isNaN(weight) || weight <= 0) return;

    const dev = state.devices.find((d) => d.deviceId === bagDevice);
    const calStatus: BaggageMeasurement['calibrationStatus'] = !dev
      ? 'Unverified'
      : !dev.calibrationCertRef?.trim()
      ? 'Missing'
      : dev.calibrationExpiryDate && dev.calibrationExpiryDate < bagDate
      ? 'Expired'
      : 'Verified';

    const record: BaggageMeasurement = {
      id: `BAG-${Date.now()}`,
      surveyId: bagSurveyId,
      baggageId: bagId.trim() || `TAG-${Date.now().toString().slice(-4)}`,
      date: bagDate,
      flightNumber: bagFlight.trim().toUpperCase(),
      originAirport: bagOrigin.toUpperCase(),
      destinationAirport: bagDest.toUpperCase(),
      routeCode: `${bagOrigin.toUpperCase()}-${bagDest.toUpperCase()}`,
      direction: bagDir,
      season: 'Autumn',
      locationType: bagLocType,
      weightKg: weight,
      originalWeightKg: weight,
      bagsPerPassenger: parseInt(bagCountPerPax, 10) || 1,
      deviceId: bagDevice,
      calibrationStatus: calStatus,
      notes: 'Manual checked baggage measurement (kept separate from passenger mass)',
      isExcluded: false,
      correctionHistory: [],
      createdAt: new Date().toISOString(),
    };
    addBaggageMeasurement(record);
    setBagId(`TAG-${Math.floor(1000 + Math.random() * 9000)}`);
    showToast(`Recorded checked baggage piece ${record.baggageId} (${record.weightKg.toFixed(1)} kg).`);
  };

  const handleCsvFileUpload = (file: File) => {
    setCsvError('');
    setCsvFileName(file.name);
    const reader = new FileReader();
    reader.onload = () => {
      const text = String(reader.result || '');
      loadCsvRawText(text, file.name);
    };
    reader.readAsText(file);
  };

  const loadCsvRawText = (text: string, name: string) => {
    setCsvError('');
    setCsvFileName(name);
    const parsed = parseCsvText(text);
    if (parsed.headers.length === 0 || parsed.rows.length === 0) {
      setCsvError('CSV file has no header row or data rows.');
      return;
    }
    const autoMap = autoMapCsvColumns(parsed.headers);
    setCsvHeaders(parsed.headers);
    setCsvRows(parsed.rows);
    setCsvMapping(autoMap);
    runCsvValidation(parsed.rows, autoMap, csvSurveyId);
  };

  const runCsvValidation = async (
    rows: string[][],
    mapping: Record<number, CsvTargetField>,
    targetSurveyId: string
  ) => {
    const reqSeq = ++csvValidationSeqRef.current;
    const existingIds = new Set(state.passengerMeasurements.map((m) => m.id));
    const regDevices = new Set(state.devices.map((d) => d.deviceId));
    const srv = state.surveys.find((s) => s.id === targetSurveyId);
    setCsvProgress({ processed: 0, total: rows.length, pct: 0 });
    const summary = await parseMeasurementCsvChunked({
      rows,
      mapping,
      surveyId: targetSurveyId,
      existingIds,
      defaultAircraftType: srv?.aircraftType || 'A350-900',
      registeredDeviceIds: regDevices,
      devices: state.devices,
      chunkSize: 500,
      onProgress: (p) => {
        if (csvValidationSeqRef.current === reqSeq) {
          setCsvProgress(p);
        }
      },
    });
    if (csvValidationSeqRef.current !== reqSeq) return;
    setCsvValidated(summary.validatedRows);
    setCsvDuplicateCount(summary.duplicateCount);
  };

  const handleImportValidCsv = () => {
    const toImport = csvValidated.filter((r) => !r.excluded && r.errors.length === 0);
    const quarantinedCount = csvValidated.filter((r) => r.errors.length > 0).length;
    if (toImport.length === 0) {
      setCsvError('No valid non-excluded rows available to import.');
      return;
    }

    const records: PassengerMeasurement[] = toImport.map((r) => ({
      id: r.parsed.id!,
      surveyId: csvSurveyId,
      date: r.parsed.date!,
      time: r.parsed.time || '12:00',
      flightNumber: r.parsed.flightNumber!,
      originAirport: r.parsed.originAirport!,
      destinationAirport: r.parsed.destinationAirport!,
      routeCode: r.parsed.routeCode!,
      direction: r.parsed.direction || 'Outbound',
      season: r.parsed.season || 'Autumn',
      aircraftType: r.parsed.aircraftType || 'A350-900',
      passengerCategory: r.parsed.passengerCategory || 'Adult (All)',
      measuredMassKg: r.parsed.measuredMassKg!,
      originalMassKg: r.parsed.measuredMassKg!,
      unit: 'kg',
      rawImportUnit: r.parsed.rawImportUnit || 'kg',
      personalBelongingsIncluded: r.parsed.personalBelongingsIncluded ?? 'Unknown',
      handBaggageIncluded: r.parsed.handBaggageIncluded ?? 'Unknown',
      inclusionSource: 'csv',
      deviceId: r.parsed.deviceId!,
      operatorId: r.parsed.operatorId || 'OP-CSV',
      measurementLocation: r.parsed.measurementLocation || 'Gate',
      calibrationStatus: r.parsed.calibrationStatus || 'Unverified',
      notes: r.parsed.notes || `Imported from ${csvFileName}`,
      qualityStatus: r.warnings.length > 0 ? 'Warning' : 'Valid',
      isFlagged: r.warnings.length > 0,
      isExcluded: false,
      correctionHistory: [],
      createdAt: new Date().toISOString(),
    }));

    importPassengerMeasurements(records, csvFileName || 'upload.csv');
    setCsvHeaders([]);
    setCsvRows([]);
    setCsvValidated([]);
    setCsvProgress(null);
    setCsvDuplicateCount(0);
    setTab('records');
    showToast(
      `Imported ${records.length} valid record(s) from ${csvFileName}${
        quarantinedCount > 0 ? ` (${quarantinedCount} invalid/duplicate row(s) quarantined).` : '.'
      }`
    );
  };

  const openInspector = (rec: PassengerMeasurement) => {
    setSelectedRecord(rec);
    setEditMass(String(rec.measuredMassKg));
    setEditFlight(rec.flightNumber);
    setEditCategory(rec.passengerCategory);
    setEditPersonalBelongings(rec.personalBelongingsIncluded ?? 'Unknown');
    setEditHandBaggage(rec.handBaggageIncluded ?? 'Unknown');
    setEditNotes(rec.notes);
    setEditWeighingUnit(
      rec.weighingUnitType ||
        (rec.legacyInfantReviewFlag
          ? 'legacy_unverified_infant'
          : rec.pairedInfantCount && rec.pairedInfantCount > 0
          ? 'adult_with_infant_pair'
          : 'individual')
    );
    setEditPairedInfantCount(String(rec.pairedInfantCount ?? 0));
    setEditOccupiesOwnSeat(rec.occupiesOwnSeat ?? true);
    setEditSelectionMethod(rec.selectionMethod || 'unknown');
    setEditSelectionProbability(
      rec.selectionProbability !== null && rec.selectionProbability !== undefined
        ? String(rec.selectionProbability)
        : ''
    );
    setEditSamplingStratum(rec.samplingStratum || '');
    setEditSamplingEligible(rec.samplingEligible ?? true);
    setEditSelectionOutcome(rec.selectionOutcome || 'unknown');
    setEditReason('');
  };

  const saveEditRecord = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedRecord) return;
    const newMass = parseFloat(editMass);
    if (Number.isNaN(newMass) || newMass <= 0) return;

    const pairedCount =
      editWeighingUnit === 'adult_with_infant_pair'
        ? Math.max(1, Math.round(parseFloat(editPairedInfantCount) || 1))
        : 0;
    const probNum =
      editSelectionProbability.trim() === '' ? null : parseFloat(editSelectionProbability);
    const validProb =
      probNum !== null && Number.isFinite(probNum) && probNum > 0 && probNum <= 1 ? probNum : null;

    editPassengerMeasurement(
      selectedRecord.id,
      {
        measuredMassKg: newMass,
        flightNumber: editFlight.trim().toUpperCase(),
        passengerCategory: editCategory,
        personalBelongingsIncluded: editPersonalBelongings,
        handBaggageIncluded: editHandBaggage,
        inclusionSource:
          editPersonalBelongings !== selectedRecord.personalBelongingsIncluded ||
          editHandBaggage !== selectedRecord.handBaggageIncluded
            ? 'manual'
            : selectedRecord.inclusionSource,
        notes: editNotes,
        weighingUnitType: editWeighingUnit,
        pairedInfantCount: pairedCount,
        peopleRepresentedCount: editWeighingUnit === 'adult_with_infant_pair' ? 1 + pairedCount : 1,
        occupiesOwnSeat: editOccupiesOwnSeat,
        legacyInfantReviewFlag: editWeighingUnit === 'legacy_unverified_infant',
        selectionMethod: editSelectionMethod,
        selectionProbability: validProb,
        samplingStratum: editSamplingStratum.trim() || undefined,
        samplingEligible: editSamplingEligible,
        selectionOutcome: editSelectionOutcome,
      },
      editReason.trim() || 'Verified QA adjustment'
    );
    setSelectedRecord(null);
    showToast(
      `Updated ${selectedRecord.id}. Original mass (${selectedRecord.originalMassKg} kg) preserved in audit history.`
    );
  };

  const selectedEligibility = selectedRecord
    ? eligibilityBySurvey[selectedRecord.surveyId]?.get(selectedRecord.id)
    : undefined;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-[26px] font-bold tracking-tight text-[#172B3A]">
            Data Collection
          </h1>
          <p className="mt-1 text-sm text-[#64748B]">
            Record individual passenger or checked-baggage measurements, import validated CSV files, verify inclusion protocol, and manage audit-tracked records.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1 rounded-md border border-[#E2E8F0] bg-white p-1">
          <button
            type="button"
            onClick={() => setTab('records')}
            className={`rounded px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
              tab === 'records' ? 'bg-[#10243A] text-white' : 'text-[#64748B] hover:text-[#172B3A]'
            }`}
          >
            Records Table ({state.passengerMeasurements.length})
          </button>
          {permissions.canCollectData && (
            <>
              <button
                type="button"
                onClick={() => setTab('add')}
                className={`inline-flex items-center gap-1 rounded px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  tab === 'add' ? 'bg-[#10243A] text-white' : 'text-[#64748B] hover:text-[#172B3A]'
                }`}
              >
                <UserPlus className="h-3.5 w-3.5" />
                <span>Add Passenger</span>
              </button>
              <button
                type="button"
                onClick={() => setTab('csv')}
                className={`inline-flex items-center gap-1 rounded px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  tab === 'csv' ? 'bg-[#10243A] text-white' : 'text-[#64748B] hover:text-[#172B3A]'
                }`}
              >
                <Upload className="h-3.5 w-3.5" />
                <span>CSV Import</span>
              </button>
              <button
                type="button"
                onClick={() => setTab('baggage')}
                className={`inline-flex items-center gap-1 rounded px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  tab === 'baggage' ? 'bg-[#10243A] text-white' : 'text-[#64748B] hover:text-[#172B3A]'
                }`}
              >
                <Luggage className="h-3.5 w-3.5" />
                <span>Checked Baggage ({state.baggageMeasurements.length})</span>
              </button>
            </>
          )}
        </div>
      </div>

      {feedback && (
        <div className="flex items-center gap-2 rounded-md border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-medium text-[#16845B]">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{feedback}</span>
        </div>
      )}

      {/* TAB 1: SEARCHABLE, FILTERABLE DATA TABLE */}
      {tab === 'records' && (
        <div className="space-y-4">
          <div className="grid gap-3 rounded-lg border border-[#E2E8F0] bg-white p-4 sm:grid-cols-4 lg:grid-cols-8">
            <div className="relative sm:col-span-2">
              <Search className="pointer-events-none absolute top-2.5 left-2.5 h-3.5 w-3.5 text-[#64748B]" />
              <input
                type="text"
                aria-label="Search measurements"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search ID, flight, notes..."
                className="w-full rounded border border-[#E2E8F0] py-1.5 pr-2 pl-8 text-xs"
              />
            </div>

            <select
              aria-label="Filter by survey"
              value={surveyFilter}
              onChange={(e) => setSurveyFilter(e.target.value)}
              className="rounded border border-[#E2E8F0] bg-white px-2 py-1.5 text-xs"
            >
              <option value="ALL">All Surveys</option>
              {state.surveys.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.referenceId}
                </option>
              ))}
            </select>

            <input
              type="date"
              aria-label="Filter by date"
              value={dateFilter}
              onChange={(e) => setDateFilter(e.target.value)}
              className="rounded border border-[#E2E8F0] px-2 py-1.5 text-xs"
            />

            <select
              aria-label="Filter by route"
              value={routeFilter}
              onChange={(e) => setRouteFilter(e.target.value)}
              className="rounded border border-[#E2E8F0] bg-white px-2 py-1.5 text-xs"
            >
              <option value="ALL">All Routes</option>
              {uniqueRoutes.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter by flight"
              value={flightFilter}
              onChange={(e) => setFlightFilter(e.target.value)}
              className="rounded border border-[#E2E8F0] bg-white px-2 py-1.5 text-xs"
            >
              <option value="ALL">All Flights</option>
              {uniqueFlights.map((f) => (
                <option key={f} value={f}>
                  {f}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter by passenger category"
              value={catFilter}
              onChange={(e) => setCatFilter(e.target.value)}
              className="rounded border border-[#E2E8F0] bg-white px-2 py-1.5 text-xs"
            >
              <option value="ALL">All Categories</option>
              <option value="Adult (All)">Adult (All)</option>
              <option value="Male">Male</option>
              <option value="Female">Female</option>
              <option value="Child">Child</option>
              <option value="Infant">Infant</option>
            </select>

            <div className="flex gap-1.5">
              <select
                aria-label="Filter by device"
                value={deviceFilter}
                onChange={(e) => setDeviceFilter(e.target.value)}
                className="w-full rounded border border-[#E2E8F0] bg-white px-2 py-1.5 text-xs"
              >
                <option value="ALL">All Devices</option>
                {state.devices.map((d) => (
                  <option key={d.deviceId} value={d.deviceId}>
                    {d.deviceId}
                  </option>
                ))}
              </select>
              <select
                aria-label="Filter by quality status"
                value={qualityFilter}
                onChange={(e) => setQualityFilter(e.target.value)}
                className="w-full rounded border border-[#E2E8F0] bg-white px-2 py-1.5 text-xs"
              >
                <option value="ALL">All QA</option>
                <option value="Valid">Valid</option>
                <option value="Warning">Warning</option>
                <option value="Flagged">Flagged</option>
                <option value="Excluded">Excluded</option>
              </select>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#64748B]">
            <span>
              Showing{' '}
              <strong className="text-[#172B3A]">
                {filteredMeasurements.length === 0 ? 0 : (safePage - 1) * PAGE_SIZE + 1}–
                {Math.min(safePage * PAGE_SIZE, filteredMeasurements.length)}
              </strong>{' '}
              of <strong className="text-[#172B3A]">{filteredMeasurements.length}</strong> filtered (
              {state.passengerMeasurements.length} total)
            </span>
            <div className="flex items-center gap-3">
              {totalPages > 1 && (
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    disabled={safePage <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    aria-label="Previous page"
                    className="rounded border border-[#E2E8F0] bg-white px-2 py-1 text-xs disabled:opacity-40"
                  >
                    <ChevronLeft className="h-3.5 w-3.5" />
                  </button>
                  <span className="px-2 font-mono text-[11px]">
                    Page {safePage} / {totalPages}
                  </span>
                  <button
                    type="button"
                    disabled={safePage >= totalPages}
                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                    aria-label="Next page"
                    className="rounded border border-[#E2E8F0] bg-white px-2 py-1 text-xs disabled:opacity-40"
                  >
                    <ChevronRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}
              <button
                type="button"
                onClick={() =>
                  downloadTextFile(
                    'definite-weight-measurements.csv',
                    exportMeasurementsToCsv(filteredMeasurements, false)
                  )
                }
                className="inline-flex items-center gap-1 font-medium text-[#2463A6] hover:underline"
              >
                <Download className="h-3.5 w-3.5" /> Export filtered CSV
              </button>
            </div>
          </div>

          <div className="overflow-x-auto rounded-lg border border-[#E2E8F0] bg-white">
            <table className="w-full min-w-[1120px] border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-[#E2E8F0] bg-[#F5F7FA] text-[11px] font-semibold text-[#64748B]">
                  <th className="px-3 py-2.5">Measurement ID</th>
                  <th className="px-3 py-2.5">Date · Time</th>
                  <th className="px-3 py-2.5">Flight · Route</th>
                  <th className="px-3 py-2.5">Category</th>
                  <th className="px-3 py-2.5 text-right">Mass (kg)</th>
                  <th className="px-3 py-2.5 text-right">Original</th>
                  <th className="px-3 py-2.5">PB / HB Inclusion</th>
                  <th className="px-3 py-2.5">Device · Cal</th>
                  <th className="px-3 py-2.5">Eligibility</th>
                  <th className="px-3 py-2.5">QA Status</th>
                  <th className="px-3 py-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {pagedMeasurements.map((m) => {
                  const elig = eligibilityBySurvey[m.surveyId]?.get(m.id);
                  const eligLabel = elig?.surveyEligible
                    ? 'Survey-Eligible'
                    : elig?.descriptiveEligible
                    ? 'Descriptive Only'
                    : 'Ineligible';
                  const eligCls = elig?.surveyEligible
                    ? 'border-emerald-200 bg-emerald-50 text-[#16845B]'
                    : elig?.descriptiveEligible
                    ? 'border-amber-200 bg-amber-50 text-[#D98B20]'
                    : 'border-red-200 bg-red-50 text-[#C74646]';
                  const isLegacy = m.inclusionSource === 'legacy-unverified';

                  return (
                    <tr key={m.id} className="hover:bg-[#F5F7FA]/60">
                      <td className="px-3 py-2.5 font-mono font-medium text-[#10243A]">
                        {m.id}
                        {m.correctionHistory.length > 0 && (
                          <span className="ml-1.5 text-[10px] text-[#2463A6]">
                            ({m.correctionHistory.length} edit)
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 font-mono tabular-nums text-[#64748B]">
                        {m.date || '—'} · {m.time || '—'}
                      </td>
                      <td className="px-3 py-2.5 text-[#172B3A]">
                        <span className="font-mono font-semibold">{m.flightNumber || '—'}</span> ·{' '}
                        {m.routeCode || '—'} ({m.direction})
                      </td>
                      <td className="px-3 py-2.5 text-[#172B3A]">
                        <div>{m.passengerCategory}</div>
                        {m.weighingUnitType === 'adult_with_infant_pair' && (
                          <div className="text-[10px] font-medium text-[#2463A6]">
                            Pair +{m.pairedInfantCount || 1} infant
                          </div>
                        )}
                        {(m.weighingUnitType === 'legacy_unverified_infant' || m.legacyInfantReviewFlag) && (
                          <div className="text-[10px] font-medium text-[#C74646]">
                            Legacy infant review
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono font-semibold text-[#172B3A] tabular-nums">
                        {Number.isFinite(m.measuredMassKg) ? m.measuredMassKg.toFixed(1) : '—'}
                        {m.unit !== 'kg' && (
                          <span className="ml-1 text-[10px] text-[#C74646]">({m.unit})</span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono text-[#64748B] tabular-nums">
                        {Number.isFinite(m.originalMassKg) ? m.originalMassKg.toFixed(1) : '—'}
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="flex flex-wrap items-center gap-1">
                          <InclusionBadge status={m.personalBelongingsIncluded ?? 'Unknown'} legacy={isLegacy} />
                          <InclusionBadge status={m.handBaggageIncluded ?? 'Unknown'} />
                        </div>
                      </td>
                      <td className="px-3 py-2.5 text-[#64748B]">
                        <span className="font-mono">{m.deviceId || '—'}</span> · {m.calibrationStatus}
                        {elig?.equipmentCompliance && !elig.equipmentCompliance.compliant && (
                          <div className="text-[10px] font-semibold text-[#C74646]">
                            Eq. non-compliant
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-2.5">
                        <span
                          title={elig?.explanation || ''}
                          className={`inline-block rounded border px-1.5 py-0.5 text-[10px] font-semibold whitespace-nowrap ${eligCls}`}
                        >
                          {eligLabel}
                        </span>
                      </td>
                      <td className="px-3 py-2.5">
                        <StatusLabel status={m.isExcluded ? 'Excluded' : m.qualityStatus} />
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => openInspector(m)}
                            aria-label={`Inspect or edit ${m.id}`}
                            className="rounded border border-[#E2E8F0] px-2 py-1 text-[11px] font-medium text-[#172B3A] hover:bg-[#EAF2FA] whitespace-nowrap"
                          >
                            <Edit3 className="inline h-3 w-3 mr-1" />
                            Inspect / Edit
                          </button>
                          {permissions.canEditMeasurements && (
                            <button
                              type="button"
                              onClick={() => toggleFlagMeasurement(m.id)}
                              aria-label={`Toggle flag on ${m.id}`}
                              className={`rounded border px-2 py-1 text-[11px] ${
                                m.isFlagged
                                  ? 'border-amber-300 bg-amber-50 text-[#D98B20]'
                                  : 'border-[#E2E8F0] text-[#64748B] hover:text-[#172B3A]'
                              }`}
                            >
                              <Flag className="h-3 w-3" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
                {pagedMeasurements.length === 0 && (
                  <tr>
                    <td colSpan={11} className="px-4 py-8 text-center text-xs text-[#64748B]">
                      No measurement records match your current filter selection.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 2: INDIVIDUAL PASSENGER MEASUREMENT FORM */}
      {tab === 'add' && (
        <form
          onSubmit={handleManualSubmit}
          className="rounded-lg border border-[#E2E8F0] bg-white p-6"
        >
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-[#E2E8F0] pb-3">
            <div>
              <h2 className="text-base font-semibold text-[#172B3A]">
                Individual Passenger Measurement Entry
              </h2>
              <p className="text-xs text-[#64748B]">
                Passenger mass includes clothing, personal belongings, and hand baggage carried onboard. Explicit protocol confirmation is mandatory (never defaulted to Yes).
              </p>
            </div>
            <span className="font-mono text-xs text-[#64748B]">ID: Auto-generated</span>
          </div>

          {formError && (
            <div className="mb-4 rounded border border-red-200 bg-red-50 px-3 py-2 text-xs text-[#C74646]">
              {formError}
            </div>
          )}

          <div className="grid gap-4 sm:grid-cols-3 lg:grid-cols-4">
            <div>
              <label className="mb-1 block text-xs font-medium text-[#172B3A]">Survey *</label>
              <select
                aria-label="Manual entry survey"
                value={formSurveyId}
                onChange={(e) => setFormSurveyId(e.target.value)}
                className="w-full rounded border border-[#E2E8F0] bg-white px-2.5 py-2 text-xs"
              >
                {state.surveys.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.referenceId} · {s.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[#172B3A]">Date *</label>
              <input
                type="date"
                value={formDate}
                onChange={(e) => setFormDate(e.target.value)}
                className="w-full rounded border border-[#E2E8F0] px-2.5 py-2 text-xs"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[#172B3A]">Time</label>
              <input
                type="time"
                value={formTime}
                onChange={(e) => setFormTime(e.target.value)}
                className="w-full rounded border border-[#E2E8F0] px-2.5 py-2 text-xs"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[#172B3A]">Flight Number *</label>
              <input
                type="text"
                value={formFlight}
                onChange={(e) => setFormFlight(e.target.value)}
                className="w-full rounded border border-[#E2E8F0] px-2.5 py-2 font-mono text-xs uppercase"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[#172B3A]">Origin Airport *</label>
              <input
                type="text"
                maxLength={3}
                value={formOrigin}
                onChange={(e) => setFormOrigin(e.target.value.toUpperCase())}
                className="w-full rounded border border-[#E2E8F0] px-2.5 py-2 font-mono text-xs uppercase"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[#172B3A]">Destination Airport *</label>
              <input
                type="text"
                maxLength={3}
                value={formDest}
                onChange={(e) => setFormDest(e.target.value.toUpperCase())}
                className="w-full rounded border border-[#E2E8F0] px-2.5 py-2 font-mono text-xs uppercase"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[#172B3A]">Direction</label>
              <select
                value={formDir}
                onChange={(e) => setFormDir(e.target.value as Direction)}
                className="w-full rounded border border-[#E2E8F0] bg-white px-2.5 py-2 text-xs"
              >
                <option value="Outbound">Outbound</option>
                <option value="Inbound">Inbound</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[#172B3A]">Season</label>
              <select
                value={formSeason}
                onChange={(e) => setFormSeason(e.target.value as Season)}
                className="w-full rounded border border-[#E2E8F0] bg-white px-2.5 py-2 text-xs"
              >
                <option value="Winter">Winter</option>
                <option value="Spring">Spring</option>
                <option value="Summer">Summer</option>
                <option value="Autumn">Autumn</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[#172B3A]">Aircraft Type</label>
              <input
                type="text"
                value={formAircraft}
                onChange={(e) => setFormAircraft(e.target.value)}
                className="w-full rounded border border-[#E2E8F0] px-2.5 py-2 text-xs"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[#172B3A]">Passenger Category *</label>
              <select
                aria-label="Manual entry passenger category"
                value={formCategory}
                onChange={(e) => setFormCategory(e.target.value as PassengerCategory)}
                className="w-full rounded border border-[#E2E8F0] bg-white px-2.5 py-2 text-xs"
              >
                <option value="Adult (All)">Adult (All)</option>
                <option value="Male">Male</option>
                <option value="Female">Female</option>
                <option value="Child">Child</option>
                <option value="Infant">Infant</option>
                <option value="Other">Other</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[#172B3A]">Measured Mass (kg) *</label>
              <input
                type="number"
                step="0.1"
                aria-label="Manual entry measured mass"
                value={formMass}
                onChange={(e) => setFormMass(e.target.value)}
                className="w-full rounded border border-[#E2E8F0] px-2.5 py-2 font-mono text-xs"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[#172B3A]">Measurement Device *</label>
              <select
                aria-label="Manual entry measurement device"
                value={formDevice}
                onChange={(e) => setFormDevice(e.target.value)}
                className="w-full rounded border border-[#E2E8F0] bg-white px-2.5 py-2 text-xs"
              >
                {state.devices.map((d) => (
                  <option key={d.deviceId} value={d.deviceId}>
                    {d.deviceId} ({d.model})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[#172B3A]">Operator ID *</label>
              <input
                type="text"
                value={formOperator}
                onChange={(e) => setFormOperator(e.target.value)}
                className="w-full rounded border border-[#E2E8F0] px-2.5 py-2 font-mono text-xs"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[#172B3A]">Measurement Location *</label>
              <input
                type="text"
                value={formLocation}
                onChange={(e) => setFormLocation(e.target.value)}
                className="w-full rounded border border-[#E2E8F0] px-2.5 py-2 text-xs"
              />
            </div>
            <div>
              <label htmlFor="manual-pb-select" className="mb-1 block text-xs font-medium text-[#172B3A]">
                Personal Belongings Included *
              </label>
              <select
                id="manual-pb-select"
                value={formPersonalBelongings}
                onChange={(e) => setFormPersonalBelongings(e.target.value as '' | InclusionStatus)}
                className="w-full rounded border border-[#E2E8F0] bg-white px-2.5 py-2 text-xs"
              >
                <option value="">-- Select status --</option>
                <option value="Yes">Yes (Included)</option>
                <option value="No">No (Excluded)</option>
                <option value="Unknown">Unknown (Not Verified)</option>
              </select>
            </div>
            <div>
              <label htmlFor="manual-hb-select" className="mb-1 block text-xs font-medium text-[#172B3A]">
                Hand Baggage Included *
              </label>
              <select
                id="manual-hb-select"
                value={formHandBaggage}
                onChange={(e) => setFormHandBaggage(e.target.value as '' | InclusionStatus)}
                className="w-full rounded border border-[#E2E8F0] bg-white px-2.5 py-2 text-xs"
              >
                <option value="">-- Select status --</option>
                <option value="Yes">Yes (Included)</option>
                <option value="No">No (Excluded)</option>
                <option value="Unknown">Unknown (Not Verified)</option>
              </select>
            </div>
            {(formPersonalBelongings === 'No' ||
              formPersonalBelongings === 'Unknown' ||
              formHandBaggage === 'No' ||
              formHandBaggage === 'Unknown') && (
              <div className="flex items-start gap-2 rounded border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 sm:col-span-3 lg:col-span-4">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#D98B20]" />
                <span>
                  Records with <strong>No</strong> or <strong>Unknown</strong> personal-belongings / hand-baggage status are flagged and excluded from formal survey-eligible averages and sample sufficiency unless explicitly accepted in QA review. Unknown is never treated as Yes.
                </span>
              </div>
            )}
            <div className="rounded-md border border-[#E2E8F0] bg-[#F5F7FA] p-3.5 sm:col-span-3 lg:col-span-4">
              <div className="mb-2.5 text-xs font-semibold text-[#10243A]">
                Weighing-Unit &amp; Sampling Design Metadata
              </div>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <div>
                  <label htmlFor="manual-unit-type" className="mb-1 block text-[11px] font-medium text-[#172B3A]">
                    Weighing Unit Type
                  </label>
                  <select
                    id="manual-unit-type"
                    value={formWeighingUnit}
                    onChange={(e) => {
                      const next = e.target.value as WeighingUnitType;
                      setFormWeighingUnit(next);
                      if (next === 'adult_with_infant_pair' && formPairedInfantCount === '0') {
                        setFormPairedInfantCount('1');
                      }
                      if (next === 'legacy_unverified_infant') {
                        setFormCategory('Infant');
                      }
                    }}
                    className="w-full rounded border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs"
                  >
                    <option value="individual">Individual Passenger</option>
                    <option value="adult_with_infant_pair">Adult + Accompanying Infant (Paired)</option>
                    <option value="legacy_unverified_infant">Legacy Standalone Infant (Review Required)</option>
                  </select>
                </div>

                {formWeighingUnit === 'adult_with_infant_pair' && (
                  <div>
                    <label htmlFor="manual-paired-infants" className="mb-1 block text-[11px] font-medium text-[#172B3A]">
                      Accompanying Infant Count
                    </label>
                    <input
                      id="manual-paired-infants"
                      type="number"
                      min={1}
                      max={4}
                      value={formPairedInfantCount}
                      onChange={(e) => setFormPairedInfantCount(e.target.value)}
                      className="w-full rounded border border-[#E2E8F0] bg-white px-2.5 py-1.5 font-mono text-xs"
                    />
                  </div>
                )}

                <div>
                  <label htmlFor="manual-sel-method" className="mb-1 block text-[11px] font-medium text-[#172B3A]">
                    Selection Method
                  </label>
                  <select
                    id="manual-sel-method"
                    value={formSelectionMethod}
                    onChange={(e) => setFormSelectionMethod(e.target.value as SamplingSelectionMethod)}
                    className="w-full rounded border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs"
                  >
                    <option value="simple_random">Simple Random</option>
                    <option value="systematic_interval">Systematic Interval</option>
                    <option value="stratified">Stratified</option>
                    <option value="all_passengers">All Passengers (Census)</option>
                    <option value="convenience">Convenience (Non-probability)</option>
                    <option value="unknown">Unknown</option>
                  </select>
                </div>

                <div>
                  <label htmlFor="manual-sel-prob" className="mb-1 block text-[11px] font-medium text-[#172B3A]">
                    Selection Probability (0–1)
                  </label>
                  <input
                    id="manual-sel-prob"
                    type="number"
                    step="0.01"
                    min="0.01"
                    max="1"
                    value={formSelectionProbability}
                    onChange={(e) => setFormSelectionProbability(e.target.value)}
                    placeholder="Optional (e.g. 0.25)"
                    className="w-full rounded border border-[#E2E8F0] bg-white px-2.5 py-1.5 font-mono text-xs"
                  />
                </div>

                <div>
                  <label htmlFor="manual-stratum" className="mb-1 block text-[11px] font-medium text-[#172B3A]">
                    Sampling Stratum
                  </label>
                  <input
                    id="manual-stratum"
                    type="text"
                    value={formSamplingStratum}
                    onChange={(e) => setFormSamplingStratum(e.target.value)}
                    placeholder="e.g. Long-haul Autumn Outbound"
                    className="w-full rounded border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs"
                  />
                </div>

                <div>
                  <label htmlFor="manual-sel-outcome" className="mb-1 block text-[11px] font-medium text-[#172B3A]">
                    Sampling Outcome
                  </label>
                  <select
                    id="manual-sel-outcome"
                    value={formSelectionOutcome}
                    onChange={(e) =>
                      setFormSelectionOutcome(
                        e.target.value as 'selected' | 'declined' | 'unavailable' | 'not_selected' | 'unknown'
                      )
                    }
                    className="w-full rounded border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs"
                  >
                    <option value="selected">Selected &amp; Measured</option>
                    <option value="declined">Declined</option>
                    <option value="unavailable">Unavailable</option>
                    <option value="not_selected">Not Selected</option>
                    <option value="unknown">Unknown</option>
                  </select>
                </div>

                <label className="flex cursor-pointer items-center gap-2 self-end pb-1.5 text-xs text-[#172B3A]">
                  <input
                    type="checkbox"
                    checked={formOccupiesOwnSeat}
                    onChange={(e) => setFormOccupiesOwnSeat(e.target.checked)}
                    className="h-4 w-4 accent-[#2463A6]"
                  />
                  <span>Occupies own seat</span>
                </label>

                <label className="flex cursor-pointer items-center gap-2 self-end pb-1.5 text-xs text-[#172B3A]">
                  <input
                    type="checkbox"
                    checked={formSamplingEligible}
                    onChange={(e) => setFormSamplingEligible(e.target.checked)}
                    className="h-4 w-4 accent-[#2463A6]"
                  />
                  <span>Sampling-frame eligible</span>
                </label>
              </div>
              {formWeighingUnit === 'legacy_unverified_infant' && (
                <p className="mt-2 text-[11px] font-medium text-[#C74646]">
                  Legacy standalone infant entries are flagged for method review and excluded from adult sample sufficiency counts.
                </p>
              )}
            </div>

            <div className="sm:col-span-3 lg:col-span-4">
              <label className="mb-1 block text-xs font-medium text-[#172B3A]">Notes</label>
              <input
                type="text"
                value={formNotes}
                onChange={(e) => setFormNotes(e.target.value)}
                placeholder="Optional collection notes (no passenger names or PII)..."
                className="w-full rounded border border-[#E2E8F0] px-2.5 py-2 text-xs"
              />
            </div>
          </div>

          <div className="mt-5 flex justify-end">
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 rounded-md bg-[#2463A6] px-4 py-2 text-xs font-semibold text-white hover:bg-[#10243A]"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Save Passenger Measurement</span>
            </button>
          </div>
        </form>
      )}

      {/* TAB 3: CSV IMPORT WORKFLOW */}
      {tab === 'csv' && (
        <div className="space-y-5 rounded-lg border border-[#E2E8F0] bg-white p-6">
          <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#E2E8F0] pb-4">
            <div>
              <h2 className="text-base font-semibold text-[#172B3A]">
                CSV Measurement Import &amp; Pre-Save Validation
              </h2>
              <p className="text-xs text-[#64748B]">
                Upload CSV, map columns, inspect validation warnings/errors (missing inclusion fields become Unknown, never Yes), exclude invalid rows, and import valid observations.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  downloadTextFile('definite-weight-csv-template.csv', generatePassengerCsvTemplate())
                }
                className="inline-flex items-center gap-1.5 rounded border border-[#E2E8F0] bg-[#F5F7FA] px-3 py-1.5 text-xs font-medium text-[#172B3A] hover:bg-[#EAF2FA]"
              >
                <Download className="h-3.5 w-3.5 text-[#2463A6]" />
                <span>Download CSV Template</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  const sampleCsv = [
                    'Measurement ID,Date,Time,Flight Number,Origin Airport,Destination Airport,Direction,Season,Passenger Category,Measured Mass (kg),Unit,Personal Belongings Included,Hand Baggage Included,Device ID',
                    'PM-IMP-101,2026-11-19,19:40,BW772,MUC,BKK,Outbound,Autumn,Male,87.2,kg,Yes,Yes,DW-SC-01',
                    'PM-IMP-102,2026-11-19,19:42,BW772,MUC,BKK,Outbound,Autumn,Female,68.9,kg,Yes,Yes,DW-SC-01',
                    'PM-IMP-103,2026-11-19,19:44,,MUC,BKK,Outbound,Autumn,Male,-5,kg,Yes,Yes,DW-SC-01',
                    'PM-IMP-104,2026-11-19,19:46,BW772,MUC,BKK,Outbound,Autumn,Female,71.4,kg,,,DW-SC-01',
                  ].join('\n');
                  loadCsvRawText(sampleCsv, 'demo-sample-batch.csv');
                }}
                className="inline-flex items-center gap-1.5 rounded border border-[#E2E8F0] bg-white px-3 py-1.5 text-xs font-medium text-[#2463A6] hover:bg-[#EAF2FA]"
              >
                Load Sample CSV Batch
              </button>
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="csv-target-survey" className="mb-1 block text-xs font-medium text-[#172B3A]">
                Target Survey Project
              </label>
              <select
                id="csv-target-survey"
                value={csvSurveyId}
                onChange={(e) => {
                  setCsvSurveyId(e.target.value);
                  if (csvRows.length > 0) runCsvValidation(csvRows, csvMapping, e.target.value);
                }}
                className="w-full rounded border border-[#E2E8F0] bg-white px-3 py-2 text-xs"
              >
                {state.surveys.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.referenceId} · {s.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="csv-file-input" className="mb-1 block text-xs font-medium text-[#172B3A]">
                Select CSV File
              </label>
              <input
                id="csv-file-input"
                type="file"
                accept=".csv,text/csv"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) handleCsvFileUpload(file);
                }}
                className="w-full rounded border border-[#E2E8F0] bg-[#F5F7FA] px-3 py-1.5 text-xs"
              />
            </div>
          </div>

          {csvError && (
            <div className="rounded border border-red-200 bg-red-50 px-3 py-2 text-xs text-[#C74646]">
              {csvError}
            </div>
          )}

          {csvHeaders.length > 0 && (
            <>
              <div>
                <h3 className="mb-2 text-xs font-semibold text-[#172B3A]">
                  Column Mapping ({csvFileName} · {csvRows.length} rows)
                </h3>
                <div className="grid gap-2 sm:grid-cols-3 lg:grid-cols-4">
                  {csvHeaders.map((h, idx) => (
                    <div key={idx} className="rounded border border-[#E2E8F0] bg-[#F5F7FA] p-2">
                      <div className="truncate text-[11px] font-medium text-[#172B3A]">{h}</div>
                      <select
                        aria-label={`Map column ${h}`}
                        value={csvMapping[idx] || 'ignore'}
                        onChange={(e) => {
                          const next = { ...csvMapping, [idx]: e.target.value as CsvTargetField };
                          setCsvMapping(next);
                          runCsvValidation(csvRows, next, csvSurveyId);
                        }}
                        className="mt-1 w-full rounded border border-[#E2E8F0] bg-white px-1.5 py-1 text-[11px]"
                      >
                        {CSV_FIELD_LABELS.map((opt) => (
                          <option key={opt.field} value={opt.field}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  ))}
                </div>
              </div>

              <div>
                {csvProgress && csvProgress.processed < csvProgress.total && (
                  <div className="mb-3 rounded border border-blue-200 bg-[#EAF2FA] p-3 text-xs text-[#10243A]">
                    <div className="flex items-center justify-between font-medium">
                      <span>
                        Chunked CSV validation in progress ({csvProgress.processed.toLocaleString()} /{' '}
                        {csvProgress.total.toLocaleString()} rows)
                      </span>
                      <span className="font-mono">{csvProgress.pct}%</span>
                    </div>
                    <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-white">
                      <div
                        className="h-full bg-[#2463A6] transition-all"
                        style={{ width: `${csvProgress.pct}%` }}
                      />
                    </div>
                  </div>
                )}

                <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-[#172B3A]">
                    Validation Preview:{' '}
                    <span className="text-[#16845B]">
                      {csvValidated.filter((r) => !r.excluded && r.errors.length === 0).length} valid ready
                    </span>{' '}
                    ·{' '}
                    <span className="text-[#C74646]">
                      {csvValidated.filter((r) => r.errors.length > 0).length} quarantined
                    </span>
                    {csvDuplicateCount > 0 && (
                      <span className="text-[#D98B20]"> ({csvDuplicateCount} duplicates)</span>
                    )}
                  </span>
                  <button
                    type="button"
                    onClick={handleImportValidCsv}
                    disabled={Boolean(csvProgress && csvProgress.processed < csvProgress.total)}
                    className="rounded-md bg-[#16845B] px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
                  >
                    Import Valid Records
                  </button>
                </div>

                {csvValidated.length > 250 && (
                  <p className="mb-2 text-[11px] text-[#64748B]">
                    Showing first 250 of {csvValidated.length.toLocaleString()} validated rows in preview; all non-quarantined valid rows will be imported.
                  </p>
                )}

                <div className="overflow-x-auto rounded border border-[#E2E8F0]">
                  <table className="w-full min-w-[820px] border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-[#E2E8F0] bg-[#F5F7FA] text-[11px] font-semibold text-[#64748B]">
                        <th className="px-3 py-2">Row</th>
                        <th className="px-3 py-2">ID</th>
                        <th className="px-3 py-2">Flight · Route</th>
                        <th className="px-3 py-2">Category</th>
                        <th className="px-3 py-2 text-right">Mass (kg)</th>
                        <th className="px-3 py-2">PB / HB</th>
                        <th className="px-3 py-2">Validation Issues</th>
                        <th className="px-3 py-2 text-right">Include</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E2E8F0]">
                      {csvValidated.slice(0, 250).map((row) => (
                        <tr key={row.rowIndex} className={row.excluded ? 'bg-red-50/40' : ''}>
                          <td className="px-3 py-2 font-mono">{row.rowIndex}</td>
                          <td className="px-3 py-2 font-mono">{row.parsed.id}</td>
                          <td className="px-3 py-2 font-mono">
                            {row.parsed.flightNumber || '—'} · {row.parsed.routeCode || '—'}
                          </td>
                          <td className="px-3 py-2">{row.parsed.passengerCategory}</td>
                          <td className="px-3 py-2 text-right font-mono">
                            {row.parsed.measuredMassKg && Number.isFinite(row.parsed.measuredMassKg)
                              ? row.parsed.measuredMassKg.toFixed(1)
                              : '—'}
                          </td>
                          <td className="px-3 py-2">
                            <div className="flex gap-1">
                              <InclusionBadge status={row.parsed.personalBelongingsIncluded ?? 'Unknown'} />
                              <InclusionBadge status={row.parsed.handBaggageIncluded ?? 'Unknown'} />
                            </div>
                          </td>
                          <td className="px-3 py-2">
                            {row.errors.length === 0 && row.warnings.length === 0 ? (
                              <StatusLabel status="Valid" />
                            ) : (
                              <div className="space-y-0.5 text-[11px]">
                                {row.errors.map((e, i) => (
                                  <div key={i} className="text-[#C74646]">
                                    Error: {e}
                                  </div>
                                ))}
                                {row.warnings.map((w, i) => (
                                  <div key={i} className="text-[#D98B20]">
                                    Warning: {w}
                                  </div>
                                ))}
                              </div>
                            )}
                          </td>
                          <td className="px-3 py-2 text-right">
                            <input
                              type="checkbox"
                              aria-label={`Include CSV row ${row.rowIndex}`}
                              disabled={row.errors.length > 0}
                              checked={!row.excluded && row.errors.length === 0}
                              onChange={(e) => {
                                const include = e.target.checked;
                                setCsvValidated((prev) =>
                                  prev.map((r) =>
                                    r.rowIndex === row.rowIndex
                                      ? { ...r, excluded: !include }
                                      : r
                                  )
                                );
                              }}
                              className="h-4 w-4 accent-[#2463A6]"
                            />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {/* TAB 4: CHECKED BAGGAGE SEPARATE COLLECTION */}
      {tab === 'baggage' && (
        <div className="grid gap-6 lg:grid-cols-12">
          <form
            onSubmit={handleBaggageSubmit}
            className="rounded-lg border border-[#E2E8F0] bg-white p-5 lg:col-span-5"
          >
            <h2 className="text-base font-semibold text-[#172B3A]">
              Add Checked Baggage Record
            </h2>
            <p className="mt-0.5 text-xs text-[#64748B]">
              Checked baggage is captured separately and never combined with passenger mass.
            </p>
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-medium text-[#172B3A]">Survey</label>
                <select
                  value={bagSurveyId}
                  onChange={(e) => setBagSurveyId(e.target.value)}
                  className="w-full rounded border border-[#E2E8F0] bg-white px-2.5 py-2 text-xs"
                >
                  {state.surveys.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.referenceId} · {s.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[#172B3A]">Baggage ID</label>
                <input
                  type="text"
                  value={bagId}
                  onChange={(e) => setBagId(e.target.value)}
                  className="w-full rounded border border-[#E2E8F0] px-2.5 py-2 font-mono text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[#172B3A]">Date</label>
                <input
                  type="date"
                  value={bagDate}
                  onChange={(e) => setBagDate(e.target.value)}
                  className="w-full rounded border border-[#E2E8F0] px-2.5 py-2 text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[#172B3A]">Flight</label>
                <input
                  type="text"
                  value={bagFlight}
                  onChange={(e) => setBagFlight(e.target.value)}
                  className="w-full rounded border border-[#E2E8F0] px-2.5 py-2 font-mono text-xs uppercase"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[#172B3A]">Origin / Dest</label>
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    maxLength={3}
                    value={bagOrigin}
                    onChange={(e) => setBagOrigin(e.target.value.toUpperCase())}
                    className="w-1/2 rounded border border-[#E2E8F0] px-2 py-2 font-mono text-xs uppercase"
                  />
                  <input
                    type="text"
                    maxLength={3}
                    value={bagDest}
                    onChange={(e) => setBagDest(e.target.value.toUpperCase())}
                    className="w-1/2 rounded border border-[#E2E8F0] px-2 py-2 font-mono text-xs uppercase"
                  />
                </div>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[#172B3A]">Location Type</label>
                <select
                  value={bagLocType}
                  onChange={(e) => setBagLocType(e.target.value as 'Departure' | 'Arrival')}
                  className="w-full rounded border border-[#E2E8F0] bg-white px-2.5 py-2 text-xs"
                >
                  <option value="Departure">Departure</option>
                  <option value="Arrival">Arrival</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[#172B3A]">Weight (kg)</label>
                <input
                  type="number"
                  step="0.1"
                  value={bagWeight}
                  onChange={(e) => setBagWeight(e.target.value)}
                  className="w-full rounded border border-[#E2E8F0] px-2.5 py-2 font-mono text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[#172B3A]">Bags / Pax</label>
                <input
                  type="number"
                  min={1}
                  value={bagCountPerPax}
                  onChange={(e) => setBagCountPerPax(e.target.value)}
                  className="w-full rounded border border-[#E2E8F0] px-2.5 py-2 font-mono text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[#172B3A]">Device</label>
                <select
                  value={bagDevice}
                  onChange={(e) => setBagDevice(e.target.value)}
                  className="w-full rounded border border-[#E2E8F0] bg-white px-2.5 py-2 text-xs"
                >
                  {state.devices.map((d) => (
                    <option key={d.deviceId} value={d.deviceId}>
                      {d.deviceId}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <button
              type="submit"
              className="mt-4 w-full rounded-md bg-[#2463A6] px-4 py-2 text-xs font-semibold text-white hover:bg-[#10243A]"
            >
              Save Checked Baggage Record
            </button>
          </form>

          <div className="overflow-x-auto rounded-lg border border-[#E2E8F0] bg-white lg:col-span-7">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-[#E2E8F0] bg-[#F5F7FA] text-[11px] font-semibold text-[#64748B]">
                  <th className="px-3 py-2.5">Baggage ID</th>
                  <th className="px-3 py-2.5">Flight · Route</th>
                  <th className="px-3 py-2.5">Date</th>
                  <th className="px-3 py-2.5">Location</th>
                  <th className="px-3 py-2.5 text-right">Weight (kg)</th>
                  <th className="px-3 py-2.5">Device</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0] tabular-nums">
                {state.baggageMeasurements.slice(0, 35).map((b) => (
                  <tr key={b.id}>
                    <td className="px-3 py-2 font-mono font-medium">{b.baggageId}</td>
                    <td className="px-3 py-2">
                      <span className="font-mono font-semibold">{b.flightNumber}</span> · {b.routeCode}
                    </td>
                    <td className="px-3 py-2 font-mono text-[#64748B]">{b.date}</td>
                    <td className="px-3 py-2">{b.locationType}</td>
                    <td className="px-3 py-2 text-right font-mono font-semibold">
                      {b.weightKg.toFixed(1)}
                    </td>
                    <td className="px-3 py-2 font-mono text-[#64748B]">{b.deviceId}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* RECORD INSPECTOR & AUDIT-PRESERVING EDITOR MODAL */}
      {selectedRecord && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="inspector-title"
        >
          <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-lg border border-[#E2E8F0] bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-[#E2E8F0] px-5 py-3.5">
              <div>
                <h3 id="inspector-title" className="text-base font-semibold text-[#172B3A]">
                  Record Inspector · {selectedRecord.id}
                </h3>
                <p className="text-xs text-[#64748B]">
                  Original measured mass ({Number.isFinite(selectedRecord.originalMassKg) ? selectedRecord.originalMassKg.toFixed(1) : '—'} kg) is permanently preserved.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedRecord(null)}
                aria-label="Close record inspector"
                className="rounded p-1 text-[#64748B] hover:bg-[#F5F7FA]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={saveEditRecord} className="space-y-4 px-5 py-4 text-xs">
              {/* Eligibility Evaluation Panel */}
              {selectedEligibility && (
                <div className="rounded-md border border-[#E2E8F0] bg-[#F5F7FA] p-3.5 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 font-semibold text-[#10243A]">
                      <ShieldCheck className="h-4 w-4 text-[#2463A6]" />
                      <span>Central Eligibility Assessment</span>
                    </div>
                    <div className="flex flex-wrap gap-1.5 text-[11px]">
                      <span
                        className={`rounded border px-2 py-0.5 font-semibold ${
                          selectedEligibility.descriptiveEligible
                            ? 'border-emerald-200 bg-emerald-50 text-[#16845B]'
                            : 'border-red-200 bg-red-50 text-[#C74646]'
                        }`}
                      >
                        Descriptive: {selectedEligibility.descriptiveEligible ? 'Yes' : 'No'}
                      </span>
                      <span
                        className={`rounded border px-2 py-0.5 font-semibold ${
                          selectedEligibility.surveyEligible
                            ? 'border-emerald-200 bg-emerald-50 text-[#16845B]'
                            : 'border-red-200 bg-red-50 text-[#C74646]'
                        }`}
                      >
                        Survey-Eligible: {selectedEligibility.surveyEligible ? 'Yes' : 'No'}
                      </span>
                      <span
                        className={`rounded border px-2 py-0.5 font-semibold ${
                          selectedEligibility.allAdultEligible
                            ? 'border-emerald-200 bg-emerald-50 text-[#16845B]'
                            : 'border-[#E2E8F0] bg-white text-[#64748B]'
                        }`}
                      >
                        All-Adult: {selectedEligibility.allAdultEligible ? 'Yes' : 'No'}
                      </span>
                    </div>
                  </div>
                  <p className="text-[11px] text-[#172B3A]">{selectedEligibility.explanation}</p>
                  {selectedEligibility.blockingIssues.length > 0 && (
                    <div className="rounded border border-red-200 bg-red-50 p-2 text-[11px] text-[#C74646]">
                      <div className="font-semibold">Blocking Conditions:</div>
                      <ul className="mt-1 list-disc pl-4 space-y-0.5">
                        {selectedEligibility.blockingIssues.map((b, idx) => (
                          <li key={idx}>{b}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {selectedEligibility.warningIssues.length > 0 && (
                    <div className="rounded border border-amber-200 bg-amber-50 p-2 text-[11px] text-amber-900">
                      <div className="font-semibold">Warnings / Exceptions:</div>
                      <ul className="mt-1 list-disc pl-4 space-y-0.5">
                        {selectedEligibility.warningIssues.map((w, idx) => (
                          <li key={idx}>{w}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {selectedEligibility.equipmentCompliance && (
                    <div
                      className={`rounded border p-2 text-[11px] ${
                        selectedEligibility.equipmentCompliance.compliant
                          ? 'border-emerald-200 bg-emerald-50 text-[#16845B]'
                          : 'border-red-200 bg-red-50 text-[#C74646]'
                      }`}
                    >
                      <div className="font-semibold">
                        Weighing Equipment Compliance ({selectedEligibility.equipmentCompliance.deviceId} at{' '}
                        {selectedEligibility.equipmentCompliance.referenceLoadKg.toFixed(1)} kg):{' '}
                        {selectedEligibility.equipmentCompliance.compliant ? 'Compliant' : 'Non-Compliant — Raw Record Preserved'}
                      </div>
                      <div className="mt-0.5 opacity-90">
                        Allowed tolerance at load: ±{selectedEligibility.equipmentCompliance.allowedToleranceAtRefLoadKg.toFixed(3)} kg · Ref date: {selectedEligibility.equipmentCompliance.referenceDateUsed}
                      </div>
                      {selectedEligibility.equipmentCompliance.findings.length > 0 && (
                        <ul className="mt-1 list-disc pl-4 space-y-0.5">
                          {selectedEligibility.equipmentCompliance.findings.map((f, idx) => (
                            <li key={idx}>{f}</li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}
                </div>
              )}

              <div className="grid grid-cols-3 gap-3 rounded border border-[#E2E8F0] bg-[#F5F7FA] p-3">
                <div>
                  <span className="text-[#64748B]">Original Mass (Immutable):</span>
                  <div className="font-mono text-sm font-bold text-[#10243A]">
                    {Number.isFinite(selectedRecord.originalMassKg)
                      ? selectedRecord.originalMassKg.toFixed(1)
                      : '—'}{' '}
                    kg
                  </div>
                </div>
                <div>
                  <span className="text-[#64748B]">Current Mass:</span>
                  <div className="font-mono text-sm font-bold text-[#2463A6]">
                    {Number.isFinite(selectedRecord.measuredMassKg)
                      ? selectedRecord.measuredMassKg.toFixed(1)
                      : '—'}{' '}
                    {selectedRecord.unit}
                  </div>
                </div>
                <div>
                  <span className="text-[#64748B]">Inclusion Source:</span>
                  <div className="font-mono text-xs font-semibold text-[#172B3A]">
                    {selectedRecord.inclusionSource || 'explicit'}
                  </div>
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-3">
                <div>
                  <label htmlFor="edit-mass" className="mb-1 block font-medium text-[#172B3A]">
                    Corrected Mass (kg)
                  </label>
                  <input
                    id="edit-mass"
                    type="number"
                    step="0.1"
                    disabled={!permissions.canEditMeasurements}
                    value={editMass}
                    onChange={(e) => setEditMass(e.target.value)}
                    className="w-full rounded border border-[#E2E8F0] px-2.5 py-1.5 font-mono"
                  />
                </div>
                <div>
                  <label htmlFor="edit-flight" className="mb-1 block font-medium text-[#172B3A]">
                    Flight Number
                  </label>
                  <input
                    id="edit-flight"
                    type="text"
                    disabled={!permissions.canEditMeasurements}
                    value={editFlight}
                    onChange={(e) => setEditFlight(e.target.value)}
                    className="w-full rounded border border-[#E2E8F0] px-2.5 py-1.5 font-mono uppercase"
                  />
                </div>
                <div>
                  <label htmlFor="edit-cat" className="mb-1 block font-medium text-[#172B3A]">
                    Category
                  </label>
                  <select
                    id="edit-cat"
                    disabled={!permissions.canEditMeasurements}
                    value={editCategory}
                    onChange={(e) => setEditCategory(e.target.value as PassengerCategory)}
                    className="w-full rounded border border-[#E2E8F0] bg-white px-2 py-1.5"
                  >
                    <option value="Adult (All)">Adult (All)</option>
                    <option value="Male">Male</option>
                    <option value="Female">Female</option>
                    <option value="Child">Child</option>
                    <option value="Infant">Infant</option>
                  </select>
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="edit-pb" className="mb-1 block font-medium text-[#172B3A]">
                    Personal Belongings Included
                  </label>
                  <select
                    id="edit-pb"
                    disabled={!permissions.canEditMeasurements}
                    value={editPersonalBelongings}
                    onChange={(e) => setEditPersonalBelongings(e.target.value as InclusionStatus)}
                    className="w-full rounded border border-[#E2E8F0] bg-white px-2 py-1.5"
                  >
                    <option value="Yes">Yes</option>
                    <option value="No">No</option>
                    <option value="Unknown">Unknown</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="edit-hb" className="mb-1 block font-medium text-[#172B3A]">
                    Hand Baggage Included
                  </label>
                  <select
                    id="edit-hb"
                    disabled={!permissions.canEditMeasurements}
                    value={editHandBaggage}
                    onChange={(e) => setEditHandBaggage(e.target.value as InclusionStatus)}
                    className="w-full rounded border border-[#E2E8F0] bg-white px-2 py-1.5"
                  >
                    <option value="Yes">Yes</option>
                    <option value="No">No</option>
                    <option value="Unknown">Unknown</option>
                  </select>
                </div>
              </div>

              <div className="grid gap-3 rounded border border-[#E2E8F0] bg-[#F5F7FA] p-3 sm:grid-cols-3">
                <div>
                  <label htmlFor="edit-unit-type" className="mb-1 block font-medium text-[#172B3A]">
                    Weighing Unit Type
                  </label>
                  <select
                    id="edit-unit-type"
                    disabled={!permissions.canEditMeasurements}
                    value={editWeighingUnit}
                    onChange={(e) => setEditWeighingUnit(e.target.value as WeighingUnitType)}
                    className="w-full rounded border border-[#E2E8F0] bg-white px-2 py-1.5"
                  >
                    <option value="individual">Individual</option>
                    <option value="adult_with_infant_pair">Adult + Infant Pair</option>
                    <option value="legacy_unverified_infant">Legacy Infant (Review)</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="edit-paired-count" className="mb-1 block font-medium text-[#172B3A]">
                    Paired Infants
                  </label>
                  <input
                    id="edit-paired-count"
                    type="number"
                    min={0}
                    disabled={!permissions.canEditMeasurements || editWeighingUnit !== 'adult_with_infant_pair'}
                    value={editPairedInfantCount}
                    onChange={(e) => setEditPairedInfantCount(e.target.value)}
                    className="w-full rounded border border-[#E2E8F0] bg-white px-2 py-1.5 font-mono"
                  />
                </div>
                <div>
                  <label htmlFor="edit-sel-method" className="mb-1 block font-medium text-[#172B3A]">
                    Selection Method
                  </label>
                  <select
                    id="edit-sel-method"
                    disabled={!permissions.canEditMeasurements}
                    value={editSelectionMethod}
                    onChange={(e) => setEditSelectionMethod(e.target.value as SamplingSelectionMethod)}
                    className="w-full rounded border border-[#E2E8F0] bg-white px-2 py-1.5"
                  >
                    <option value="simple_random">Simple Random</option>
                    <option value="systematic_interval">Systematic Interval</option>
                    <option value="stratified">Stratified</option>
                    <option value="all_passengers">All Passengers</option>
                    <option value="convenience">Convenience</option>
                    <option value="unknown">Unknown</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="edit-sel-prob" className="mb-1 block font-medium text-[#172B3A]">
                    Selection Prob. (0–1)
                  </label>
                  <input
                    id="edit-sel-prob"
                    type="number"
                    step="0.01"
                    min="0.01"
                    max="1"
                    disabled={!permissions.canEditMeasurements}
                    value={editSelectionProbability}
                    onChange={(e) => setEditSelectionProbability(e.target.value)}
                    className="w-full rounded border border-[#E2E8F0] bg-white px-2 py-1.5 font-mono"
                  />
                </div>
                <div>
                  <label htmlFor="edit-stratum" className="mb-1 block font-medium text-[#172B3A]">
                    Sampling Stratum
                  </label>
                  <input
                    id="edit-stratum"
                    type="text"
                    disabled={!permissions.canEditMeasurements}
                    value={editSamplingStratum}
                    onChange={(e) => setEditSamplingStratum(e.target.value)}
                    className="w-full rounded border border-[#E2E8F0] bg-white px-2 py-1.5"
                  />
                </div>
                <div>
                  <label htmlFor="edit-sel-outcome" className="mb-1 block font-medium text-[#172B3A]">
                    Sampling Outcome
                  </label>
                  <select
                    id="edit-sel-outcome"
                    disabled={!permissions.canEditMeasurements}
                    value={editSelectionOutcome}
                    onChange={(e) =>
                      setEditSelectionOutcome(
                        e.target.value as 'selected' | 'declined' | 'unavailable' | 'not_selected' | 'unknown'
                      )
                    }
                    className="w-full rounded border border-[#E2E8F0] bg-white px-2 py-1.5"
                  >
                    <option value="selected">Selected</option>
                    <option value="declined">Declined</option>
                    <option value="unavailable">Unavailable</option>
                    <option value="not_selected">Not Selected</option>
                    <option value="unknown">Unknown</option>
                  </select>
                </div>
                <label className="flex items-center gap-2 text-[#172B3A]">
                  <input
                    type="checkbox"
                    disabled={!permissions.canEditMeasurements}
                    checked={editOccupiesOwnSeat}
                    onChange={(e) => setEditOccupiesOwnSeat(e.target.checked)}
                    className="h-3.5 w-3.5 accent-[#2463A6]"
                  />
                  <span>Occupies own seat</span>
                </label>
                <label className="flex items-center gap-2 text-[#172B3A]">
                  <input
                    type="checkbox"
                    disabled={!permissions.canEditMeasurements}
                    checked={editSamplingEligible}
                    onChange={(e) => setEditSamplingEligible(e.target.checked)}
                    className="h-3.5 w-3.5 accent-[#2463A6]"
                  />
                  <span>Sampling-frame eligible</span>
                </label>
              </div>

              <div>
                <label htmlFor="edit-notes" className="mb-1 block font-medium text-[#172B3A]">
                  Notes
                </label>
                <input
                  id="edit-notes"
                  type="text"
                  disabled={!permissions.canEditMeasurements}
                  value={editNotes}
                  onChange={(e) => setEditNotes(e.target.value)}
                  className="w-full rounded border border-[#E2E8F0] px-2.5 py-1.5"
                />
              </div>

              <div>
                <label htmlFor="edit-reason" className="mb-1 block font-medium text-[#172B3A]">
                  Correction Reason (Required for Audit Trail)
                </label>
                <input
                  id="edit-reason"
                  type="text"
                  disabled={!permissions.canEditMeasurements}
                  value={editReason}
                  onChange={(e) => setEditReason(e.target.value)}
                  placeholder="e.g. Converted raw lb reading to kg / verified gate inclusion manifest"
                  className="w-full rounded border border-[#E2E8F0] px-2.5 py-1.5"
                />
              </div>

              {/* Correction Audit History */}
              <div className="border-t border-[#E2E8F0] pt-3">
                <div className="mb-2 flex items-center gap-1.5 font-semibold text-[#172B3A]">
                  <History className="h-3.5 w-3.5 text-[#2463A6]" />
                  <span>Record Correction History ({selectedRecord.correctionHistory.length})</span>
                </div>
                {selectedRecord.correctionHistory.length === 0 ? (
                  <p className="text-[#64748B]">No prior edits recorded on this measurement.</p>
                ) : (
                  <div className="max-h-32 space-y-1.5 overflow-y-auto">
                    {selectedRecord.correctionHistory.map((c) => (
                      <div key={c.id} className="rounded border border-[#E2E8F0] bg-[#F5F7FA] p-2">
                        <div className="flex justify-between font-mono text-[11px] text-[#64748B]">
                          <span>{c.field}: {c.previousValue} → {c.newValue}</span>
                          <span>{new Date(c.timestamp).toLocaleString('en-GB')}</span>
                        </div>
                        <div className="mt-0.5 text-[11px] text-[#172B3A]">
                          {c.userName}: {c.reason}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="flex items-center justify-between border-t border-[#E2E8F0] pt-3">
                {permissions.canEditMeasurements && (
                  <button
                    type="button"
                    onClick={() => {
                      toggleExcludeMeasurement(
                        selectedRecord.id,
                        editReason || 'Excluded during QA inspection'
                      );
                      setSelectedRecord(null);
                    }}
                    className="rounded border border-red-200 px-3 py-1.5 font-medium text-[#C74646] hover:bg-red-50"
                  >
                    {selectedRecord.isExcluded ? 'Restore Record' : 'Exclude from Analysis'}
                  </button>
                )}
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setSelectedRecord(null)}
                    className="rounded border border-[#E2E8F0] bg-white px-3.5 py-1.5 font-medium text-[#172B3A]"
                  >
                    Close
                  </button>
                  {permissions.canEditMeasurements && (
                    <button
                      type="submit"
                      className="rounded bg-[#2463A6] px-4 py-1.5 font-semibold text-white hover:bg-[#10243A]"
                    >
                      Save Correction
                    </button>
                  )}
                </div>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
