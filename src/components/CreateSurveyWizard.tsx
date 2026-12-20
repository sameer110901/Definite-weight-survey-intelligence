import React, { useState } from 'react';
import { AlertTriangle, CheckCircle2, Plus, Trash2, X } from 'lucide-react';
import { useAppStore } from '../store/useAppStore';
import type {
  AircraftCategory,
  Direction,
  MeasurementDevice,
  MeasurementMethodType,
  Season,
  Survey,
  SurveyRoute,
  SurveyType,
} from '../types/domain';

interface CreateSurveyWizardProps {
  open: boolean;
  editingSurvey?: Survey | null;
  onClose: () => void;
  onComplete?: (survey: Survey) => void;
}

const STEPS = [
  '1. Survey Information',
  '2. Operational Scope',
  '3. Passenger Categories',
  '4. Measurement Method',
  '5. Review & Create',
];

export const CreateSurveyWizard: React.FC<CreateSurveyWizardProps> = ({
  open,
  editingSurvey,
  onClose,
  onComplete,
}) => {
  const { state, currentUser, createSurvey, updateSurvey } = useAppStore();
  const [step, setStep] = useState(0);
  const [errorMsg, setErrorMsg] = useState('');

  // Step 1
  const [name, setName] = useState(editingSurvey?.name || '');
  const [organisation, setOrganisation] = useState(
    editingSurvey?.organisation || state.organisation.name
  );
  const [referenceId, setReferenceId] = useState(
    editingSurvey?.referenceId || `DW-2026-${String(state.surveys.length + 1).padStart(3, '0')}`
  );
  const [description, setDescription] = useState(editingSurvey?.description || '');
  const [owner, setOwner] = useState(editingSurvey?.owner || currentUser.name);
  const [department, setDepartment] = useState(
    editingSurvey?.department || currentUser.department
  );
  const [startDate, setStartDate] = useState(editingSurvey?.startDate || '2026-12-01');
  const [endDate, setEndDate] = useState(editingSurvey?.endDate || '2027-02-28');
  const [surveyType, setSurveyType] = useState<SurveyType>(
    editingSurvey?.surveyType || 'Passenger Weight Survey'
  );

  // Step 2
  const [aircraftType, setAircraftType] = useState(editingSurvey?.aircraftType || 'A350-900');
  const [aircraftCategory, setAircraftCategory] = useState<AircraftCategory>(
    editingSurvey
      ? editingSurvey.aircraftCategory || 'unknown'
      : 'aeroplane'
  );
  const [seatingCapacity, setSeatingCapacity] = useState(editingSurvey?.seatingCapacity || 293);
  const [cabinConfiguration, setCabinConfiguration] = useState(
    editingSurvey?.cabinConfiguration || '3-Class (48J / 21PE / 224Y)'
  );
  const [flightCategory, setFlightCategory] = useState<Survey['flightCategory']>(
    editingSurvey?.flightCategory || 'Long-Haul'
  );
  const [operatingSeason, setOperatingSeason] = useState<Season>(
    editingSurvey?.operatingSeason || 'Winter'
  );

  const [routes, setRoutes] = useState<Omit<SurveyRoute, 'id' | 'surveyId'>[]>(
    editingSurvey?.routes.map((r) => ({
      originAirport: r.originAirport,
      destinationAirport: r.destinationAirport,
      routeCode: r.routeCode,
      directionScope: r.directionScope,
      flightCategory: r.flightCategory,
      season: r.season,
      plannedFlights: r.plannedFlights,
      targetPassengers: r.targetPassengers,
    })) || [
      {
        originAirport: 'MUC',
        destinationAirport: 'BKK',
        routeCode: 'MUC-BKK',
        directionScope: 'Both',
        flightCategory: 'Long-Haul',
        season: 'Winter',
        plannedFlights: 16,
        targetPassengers: 2000,
      },
    ]
  );

  // Step 3
  const [includeAllAdult, setIncludeAllAdult] = useState(
    editingSurvey?.categoryConfig.includeAllAdult ?? true
  );
  const [includeMale, setIncludeMale] = useState(
    editingSurvey?.categoryConfig.includeMale ?? true
  );
  const [includeFemale, setIncludeFemale] = useState(
    editingSurvey?.categoryConfig.includeFemale ?? true
  );
  const [includeChildren, setIncludeChildren] = useState(
    editingSurvey?.categoryConfig.includeChildren ?? true
  );
  const [includeOther, setIncludeOther] = useState(
    editingSurvey?.categoryConfig.includeOther ?? false
  );
  const [requireGenderCollection, setRequireGenderCollection] = useState(
    editingSurvey?.categoryConfig.requireGenderCollection ?? false
  );

  // Step 4
  const [primaryMethod, setPrimaryMethod] = useState<MeasurementMethodType>(
    editingSurvey?.primaryMethod || 'Calibrated static weighing scale'
  );
  const [deviceId, setDeviceId] = useState(editingSurvey?.deviceIds[0] || 'DW-SC-NEW-01');
  const [manufacturer, setManufacturer] = useState('Seca');
  const [model, setModel] = useState('877 Class III');
  const [unit, setUnit] = useState<'kg' | 'lb'>('kg');
  const [maxCapacityKg, setMaxCapacityKg] = useState(200);
  const [resolutionKg, setResolutionKg] = useState(0.1);
  const [accuracySpecKg, setAccuracySpecKg] = useState(0.15);
  const [calibrationDate, setCalibrationDate] = useState('2026-10-01');
  const [calibrationCertRef, setCalibrationCertRef] = useState('CAL-2026-NEW-101');
  const [calibrationExpiryDate, setCalibrationExpiryDate] = useState('2027-10-01');

  if (!open) return null;

  const deviceWarnings: string[] = [];
  if (primaryMethod === 'Validated dynamic weighing system') {
    deviceWarnings.push(
      'Dynamic weighing mat notice: A dynamic weighing mat must not automatically be considered equivalent to an approved static weighing scale.'
    );
  }
  if (resolutionKg > state.settings.qualityThresholds.requiredResolutionKg) {
    deviceWarnings.push(
      `Device resolution (${resolutionKg} kg) exceeds configured threshold (${state.settings.qualityThresholds.requiredResolutionKg} kg).`
    );
  }
  if (accuracySpecKg > state.settings.qualityThresholds.requiredAccuracyKg) {
    deviceWarnings.push(
      `Device accuracy tolerance (±${accuracySpecKg} kg) exceeds configured limit (±${state.settings.qualityThresholds.requiredAccuracyKg} kg).`
    );
  }
  if (!calibrationCertRef.trim()) {
    deviceWarnings.push('Calibration certificate reference is missing.');
  }
  if (calibrationExpiryDate && startDate && calibrationExpiryDate < startDate) {
    deviceWarnings.push('Calibration expiry date falls before the survey start date.');
  }

  const handleAircraftPresetChange = (typeCode: string) => {
    setAircraftType(typeCode);
    const found = state.aircraftFleet.find((a) => a.typeCode === typeCode);
    if (found) {
      setSeatingCapacity(found.seatingCapacity);
      setCabinConfiguration(found.cabinConfiguration);
    }
  };

  const addRouteRow = () => {
    setRoutes((prev) => [
      ...prev,
      {
        originAirport: 'MUC',
        destinationAirport: '',
        routeCode: '',
        directionScope: 'Both',
        flightCategory,
        season: operatingSeason,
        plannedFlights: 8,
        targetPassengers: 1000,
      },
    ]);
  };

  const updateRouteRow = (idx: number, patch: Partial<Omit<SurveyRoute, 'id' | 'surveyId'>>) => {
    setRoutes((prev) =>
      prev.map((r, i) => {
        if (i !== idx) return r;
        const next = { ...r, ...patch };
        if (patch.originAirport !== undefined || patch.destinationAirport !== undefined) {
          const orig = (patch.originAirport ?? r.originAirport).toUpperCase().trim();
          const dest = (patch.destinationAirport ?? r.destinationAirport).toUpperCase().trim();
          next.originAirport = orig;
          next.destinationAirport = dest;
          next.routeCode = orig && dest ? `${orig}-${dest}` : '';
        }
        return next;
      })
    );
  };

  const validateStep = (targetStep: number): boolean => {
    setErrorMsg('');
    if (step === 0 && targetStep > 0) {
      if (!name.trim() || !organisation.trim() || !referenceId.trim() || !owner.trim()) {
        setErrorMsg('Please enter Survey Name, Organisation, Reference ID, and Survey Owner.');
        return false;
      }
      if (!startDate || !endDate || endDate < startDate) {
        setErrorMsg('End date must be on or after the start date.');
        return false;
      }
    }
    if (step === 1 && targetStep > 1) {
      if (routes.length === 0 || routes.some((r) => r.originAirport.length !== 3 || r.destinationAirport.length !== 3)) {
        setErrorMsg('Every configured route must have valid 3-letter IATA Origin and Destination airport codes.');
        return false;
      }
      if (seatingCapacity < 1) {
        setErrorMsg('Aircraft seating capacity must be at least 1.');
        return false;
      }
    }
    if (step === 2 && targetStep > 2) {
      if (!includeAllAdult && !includeMale && !includeFemale && !includeChildren && !includeOther) {
        setErrorMsg('Select at least one passenger category for the survey.');
        return false;
      }
    }
    if (step === 3 && targetStep > 3) {
      if (!deviceId.trim()) {
        setErrorMsg('Specify a Device ID or reference identifier for the measurement method.');
        return false;
      }
    }
    return true;
  };

  const handleConfirm = () => {
    const surveyId = editingSurvey?.id || `srv-${Date.now()}`;
    const now = new Date().toISOString();

    const mappedRoutes: SurveyRoute[] = routes.map((r, idx) => ({
      id: `rt-${surveyId}-${idx + 1}`,
      surveyId,
      originAirport: r.originAirport.toUpperCase(),
      destinationAirport: r.destinationAirport.toUpperCase(),
      routeCode: `${r.originAirport.toUpperCase()}-${r.destinationAirport.toUpperCase()}`,
      directionScope: r.directionScope,
      flightCategory: r.flightCategory,
      season: r.season,
      plannedFlights: Math.max(1, Number(r.plannedFlights) || 1),
      targetPassengers: Math.max(1, Number(r.targetPassengers) || 100),
    }));

    const surveyObj: Survey = {
      id: surveyId,
      referenceId: referenceId.trim(),
      name: name.trim(),
      organisation: organisation.trim(),
      description: description.trim() || `Operational survey for ${mappedRoutes.map((r) => r.routeCode).join(', ')}`,
      owner: owner.trim(),
      department: department.trim(),
      startDate,
      endDate,
      surveyType,
      status: editingSurvey?.status || 'Planning',
      aircraftType: aircraftType.trim(),
      aircraftCategory,
      aircraftCategoryConfirmed: aircraftCategory !== 'unknown',
      seatingCapacity: Number(seatingCapacity),
      cabinConfiguration: cabinConfiguration.trim(),
      flightCategory,
      operatingSeason,
      routes: mappedRoutes,
      categoryConfig: {
        includeAllAdult,
        includeMale,
        includeFemale,
        includeChildren,
        includeOther,
        requireGenderCollection,
        allAdultRelativeAccuracy: state.settings.methodology.defaultAllAdultRelAccuracy,
        genderRelativeAccuracy: state.settings.methodology.defaultGenderRelAccuracy,
      },
      primaryMethod,
      deviceIds: [deviceId.trim()],
      methodologyVersion: state.settings.methodology.version,
      methodologySnapshot: editingSurvey?.methodologySnapshot || { ...state.settings.methodology },
      requireVerifiedCalibration: editingSurvey?.requireVerifiedCalibration ?? true,
      createdAt: editingSurvey?.createdAt || now,
      updatedAt: now,
    };

    const newDevice: MeasurementDevice = {
      id: `dev-${Date.now()}`,
      deviceId: deviceId.trim(),
      methodType: primaryMethod,
      manufacturer: manufacturer.trim(),
      model: model.trim(),
      unit,
      maxCapacityKg: Number(maxCapacityKg),
      resolutionKg: Number(resolutionKg),
      accuracySpecKg: Number(accuracySpecKg),
      calibrationDate,
      calibrationCertRef: calibrationCertRef.trim(),
      calibrationExpiryDate,
      location: mappedRoutes[0]?.originAirport || 'MUC',
      statusNote: deviceWarnings.length > 0 ? deviceWarnings[0] : undefined,
    };

    if (editingSurvey) {
      updateSurvey(surveyObj);
    } else {
      createSurvey(surveyObj, [newDevice]);
    }
    onComplete?.(surveyObj);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="wizard-modal-title"
    >
      <div className="flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-lg border border-[#E2E8F0] bg-white shadow-xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[#E2E8F0] bg-[#10243A] px-6 py-4 text-white">
          <div>
            <h2 id="wizard-modal-title" className="text-base font-semibold">
              {editingSurvey ? 'Edit Survey Project' : 'Create New Survey Project'}
            </h2>
            <p className="text-xs text-slate-300">
              Configure operational scope, passenger categories, and weighing equipment
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close survey wizard"
            className="rounded p-1 text-slate-300 hover:bg-white/10 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Stepper */}
        <div className="border-b border-[#E2E8F0] bg-[#F5F7FA] px-6 py-3">
          <div className="flex flex-wrap items-center gap-2">
            {STEPS.map((label, idx) => {
              const active = idx === step;
              const done = idx < step;
              return (
                <button
                  key={label}
                  type="button"
                  onClick={() => {
                    if (idx < step || validateStep(idx)) setStep(idx);
                  }}
                  className={`rounded px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-[#2463A6] text-white'
                      : done
                      ? 'bg-[#EAF2FA] text-[#2463A6]'
                      : 'text-[#64748B] hover:bg-white'
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-6 py-5">
          {errorMsg && (
            <div className="mb-4 rounded-md border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-[#C74646]">
              {errorMsg}
            </div>
          )}

          {step === 0 && (
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label htmlFor="wiz-name" className="mb-1 block text-xs font-medium text-[#172B3A]">
                  Survey Name *
                </label>
                <input
                  id="wiz-name"
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g., MUC–BKK Winter Widebody Passenger Survey"
                  className="w-full rounded-md border border-[#E2E8F0] px-3 py-2 text-sm focus-visible:outline-2 focus-visible:outline-[#2463A6]"
                />
              </div>
              <div>
                <label htmlFor="wiz-org" className="mb-1 block text-xs font-medium text-[#172B3A]">
                  Airline / Organisation *
                </label>
                <input
                  id="wiz-org"
                  type="text"
                  value={organisation}
                  onChange={(e) => setOrganisation(e.target.value)}
                  className="w-full rounded-md border border-[#E2E8F0] px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label htmlFor="wiz-ref" className="mb-1 block text-xs font-medium text-[#172B3A]">
                  Survey Reference ID *
                </label>
                <input
                  id="wiz-ref"
                  type="text"
                  value={referenceId}
                  onChange={(e) => setReferenceId(e.target.value)}
                  className="w-full rounded-md border border-[#E2E8F0] px-3 py-2 font-mono text-sm"
                />
              </div>
              <div>
                <label htmlFor="wiz-owner" className="mb-1 block text-xs font-medium text-[#172B3A]">
                  Survey Owner *
                </label>
                <input
                  id="wiz-owner"
                  type="text"
                  value={owner}
                  onChange={(e) => setOwner(e.target.value)}
                  className="w-full rounded-md border border-[#E2E8F0] px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label htmlFor="wiz-dept" className="mb-1 block text-xs font-medium text-[#172B3A]">
                  Responsible Department
                </label>
                <input
                  id="wiz-dept"
                  type="text"
                  value={department}
                  onChange={(e) => setDepartment(e.target.value)}
                  className="w-full rounded-md border border-[#E2E8F0] px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label htmlFor="wiz-start" className="mb-1 block text-xs font-medium text-[#172B3A]">
                  Survey Start Date *
                </label>
                <input
                  id="wiz-start"
                  type="date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  className="w-full rounded-md border border-[#E2E8F0] px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label htmlFor="wiz-end" className="mb-1 block text-xs font-medium text-[#172B3A]">
                  Survey End Date *
                </label>
                <input
                  id="wiz-end"
                  type="date"
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  className="w-full rounded-md border border-[#E2E8F0] px-3 py-2 text-sm"
                />
              </div>
              <div className="sm:col-span-2">
                <label htmlFor="wiz-type" className="mb-1 block text-xs font-medium text-[#172B3A]">
                  Survey Type *
                </label>
                <select
                  id="wiz-type"
                  value={surveyType}
                  onChange={(e) => setSurveyType(e.target.value as SurveyType)}
                  className="w-full rounded-md border border-[#E2E8F0] bg-white px-3 py-2 text-sm"
                >
                  <option value="Passenger Weight Survey">Passenger Weight Survey</option>
                  <option value="Checked Baggage Survey">Checked Baggage Survey</option>
                  <option value="Combined Passenger and Baggage Survey">
                    Combined Passenger and Baggage Survey
                  </option>
                </select>
              </div>
              <div className="sm:col-span-2">
                <label htmlFor="wiz-desc" className="mb-1 block text-xs font-medium text-[#172B3A]">
                  Survey Description
                </label>
                <textarea
                  id="wiz-desc"
                  rows={2}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Describe survey scope, target fleet, and operational purpose..."
                  className="w-full rounded-md border border-[#E2E8F0] px-3 py-2 text-sm"
                />
              </div>
            </div>
          )}

          {step === 1 && (
            <div className="space-y-5">
              <div className="grid gap-4 sm:grid-cols-3">
                <div>
                  <label htmlFor="wiz-ac" className="mb-1 block text-xs font-medium text-[#172B3A]">
                    Aircraft Type
                  </label>
                  <select
                    id="wiz-ac"
                    value={aircraftType}
                    onChange={(e) => handleAircraftPresetChange(e.target.value)}
                    className="w-full rounded-md border border-[#E2E8F0] bg-white px-3 py-2 text-sm"
                  >
                    {state.aircraftFleet.map((a) => (
                      <option key={a.id} value={a.typeCode}>
                        {a.typeCode} ({a.category})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="wiz-seats" className="mb-1 block text-xs font-medium text-[#172B3A]">
                    Seating Capacity
                  </label>
                  <input
                    id="wiz-seats"
                    type="number"
                    min={1}
                    value={seatingCapacity}
                    onChange={(e) => setSeatingCapacity(Number(e.target.value))}
                    className="w-full rounded-md border border-[#E2E8F0] px-3 py-2 font-mono text-sm"
                  />
                </div>
                <div>
                  <label htmlFor="wiz-season" className="mb-1 block text-xs font-medium text-[#172B3A]">
                    Operating Season
                  </label>
                  <select
                    id="wiz-season"
                    value={operatingSeason}
                    onChange={(e) => setOperatingSeason(e.target.value as Season)}
                    className="w-full rounded-md border border-[#E2E8F0] bg-white px-3 py-2 text-sm"
                  >
                    <option value="Winter">Winter</option>
                    <option value="Spring">Spring</option>
                    <option value="Summer">Summer</option>
                    <option value="Autumn">Autumn</option>
                  </select>
                </div>
                <div className="sm:col-span-2">
                  <label htmlFor="wiz-cabin" className="mb-1 block text-xs font-medium text-[#172B3A]">
                    Cabin Configuration
                  </label>
                  <input
                    id="wiz-cabin"
                    type="text"
                    value={cabinConfiguration}
                    onChange={(e) => setCabinConfiguration(e.target.value)}
                    className="w-full rounded-md border border-[#E2E8F0] px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label htmlFor="wiz-ac-cat" className="mb-1 block text-xs font-medium text-[#172B3A]">
                    Aircraft Category *
                  </label>
                  <select
                    id="wiz-ac-cat"
                    value={aircraftCategory}
                    onChange={(e) => setAircraftCategory(e.target.value as AircraftCategory)}
                    className="w-full rounded-md border border-[#E2E8F0] bg-white px-3 py-2 text-sm"
                  >
                    <option value="aeroplane">Aeroplane (EASA CAT.POL.MAB.100(e))</option>
                    <option value="helicopter">Helicopter (Requires Source Validation)</option>
                    <option value="other">Other Aircraft Category (Not Supported)</option>
                    <option value="unknown">Unknown / Unverified (Requires Confirmation)</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="wiz-fcat" className="mb-1 block text-xs font-medium text-[#172B3A]">
                    Flight Category
                  </label>
                  <select
                    id="wiz-fcat"
                    value={flightCategory}
                    onChange={(e) => setFlightCategory(e.target.value as Survey['flightCategory'])}
                    className="w-full rounded-md border border-[#E2E8F0] bg-white px-3 py-2 text-sm"
                  >
                    <option value="Long-Haul">Long-Haul</option>
                    <option value="Medium-Haul">Medium-Haul</option>
                    <option value="Short-Haul">Short-Haul</option>
                    <option value="Regional">Regional</option>
                  </select>
                </div>
              </div>

              {aircraftCategory !== 'aeroplane' && (
                <div className="rounded-md border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900">
                  <strong>UNVERIFIED / Source Validation Required:</strong>{' '}
                  {aircraftCategory === 'unknown'
                    ? 'Confirm the aircraft category before applying aeroplane CAT.POL.MAB.100(e) rules. General descriptive statistics remain available, while aeroplane standard-mass thresholds and revised mass proposals are blocked.'
                    : `Aircraft category '${aircraftCategory}' does not apply aeroplane CAT.POL.MAB.100(e) thresholds automatically. Descriptive statistics remain available while aircraft-specific standard-mass proposals are blocked until validated against the applicable regulatory source.`}
                </div>
              )}

              <div>
                <div className="mb-2 flex items-center justify-between">
                  <div>
                    <h3 className="text-sm font-semibold text-[#172B3A]">
                      Configured Routes & Flight Groups
                    </h3>
                    <p className="text-xs text-[#64748B]">
                      Different routes or markets are not assumed statistically interchangeable.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={addRouteRow}
                    className="inline-flex items-center gap-1 rounded border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs font-medium text-[#2463A6] hover:bg-[#EAF2FA]"
                  >
                    <Plus className="h-3.5 w-3.5" /> Add Route
                  </button>
                </div>

                <div className="space-y-2.5">
                  {routes.map((r, idx) => (
                    <div
                      key={idx}
                      className="grid grid-cols-2 gap-2.5 rounded-md border border-[#E2E8F0] bg-[#F5F7FA] p-3 sm:grid-cols-6"
                    >
                      <div>
                        <label className="mb-1 block text-[11px] text-[#64748B]">Origin</label>
                        <input
                          type="text"
                          maxLength={3}
                          value={r.originAirport}
                          onChange={(e) => updateRouteRow(idx, { originAirport: e.target.value })}
                          placeholder="MUC"
                          className="w-full rounded border border-[#E2E8F0] bg-white px-2 py-1.5 font-mono text-xs uppercase"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] text-[#64748B]">Destination</label>
                        <input
                          type="text"
                          maxLength={3}
                          value={r.destinationAirport}
                          onChange={(e) => updateRouteRow(idx, { destinationAirport: e.target.value })}
                          placeholder="BKK"
                          className="w-full rounded border border-[#E2E8F0] bg-white px-2 py-1.5 font-mono text-xs uppercase"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] text-[#64748B]">Direction</label>
                        <select
                          value={r.directionScope}
                          onChange={(e) =>
                            updateRouteRow(idx, { directionScope: e.target.value as 'Both' | Direction })
                          }
                          className="w-full rounded border border-[#E2E8F0] bg-white px-2 py-1.5 text-xs"
                        >
                          <option value="Both">Both</option>
                          <option value="Outbound">Outbound</option>
                          <option value="Inbound">Inbound</option>
                        </select>
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] text-[#64748B]">Planned Flights</label>
                        <input
                          type="number"
                          min={1}
                          value={r.plannedFlights}
                          onChange={(e) =>
                            updateRouteRow(idx, { plannedFlights: Number(e.target.value) })
                          }
                          className="w-full rounded border border-[#E2E8F0] bg-white px-2 py-1.5 font-mono text-xs"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] text-[#64748B]">Target Pax</label>
                        <input
                          type="number"
                          min={1}
                          value={r.targetPassengers}
                          onChange={(e) =>
                            updateRouteRow(idx, { targetPassengers: Number(e.target.value) })
                          }
                          className="w-full rounded border border-[#E2E8F0] bg-white px-2 py-1.5 font-mono text-xs"
                        />
                      </div>
                      <div className="flex items-end justify-end">
                        <button
                          type="button"
                          disabled={routes.length <= 1}
                          onClick={() => setRoutes((prev) => prev.filter((_, i) => i !== idx))}
                          aria-label={`Remove route ${r.routeCode || idx + 1}`}
                          className="rounded border border-[#E2E8F0] bg-white p-1.5 text-[#64748B] hover:text-[#C74646] disabled:opacity-40"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {step === 2 && (
            <div className="space-y-4">
              <div className="rounded-md border border-[#E2E8F0] bg-[#EAF2FA] p-3.5 text-xs text-[#172B3A]">
                <strong>EASA CAT.POL.MAB.100(e) Passenger Categories:</strong> Surveys may estimate an all-adult standard mass (1% target relative accuracy) or separate male and female standard masses (2% target relative accuracy per category). Gender collection is optional when designing an all-adult survey.
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                {[
                  { label: 'All-adult passenger sample', checked: includeAllAdult, set: setIncludeAllAdult },
                  { label: 'Male passenger sample', checked: includeMale, set: setIncludeMale },
                  { label: 'Female passenger sample', checked: includeFemale, set: setIncludeFemale },
                  { label: 'Children (2–12 yrs)', checked: includeChildren, set: setIncludeChildren },
                  { label: 'Other operational categories', checked: includeOther, set: setIncludeOther },
                ].map((opt) => (
                  <label
                    key={opt.label}
                    className="flex cursor-pointer items-center gap-2.5 rounded-md border border-[#E2E8F0] p-3 hover:bg-[#F5F7FA]"
                  >
                    <input
                      type="checkbox"
                      checked={opt.checked}
                      onChange={(e) => opt.set(e.target.checked)}
                      className="h-4 w-4 accent-[#2463A6]"
                    />
                    <span className="text-sm text-[#172B3A]">{opt.label}</span>
                  </label>
                ))}
              </div>

              <label className="flex cursor-pointer items-start gap-2.5 rounded-md border border-[#E2E8F0] bg-[#F5F7FA] p-3.5">
                <input
                  type="checkbox"
                  checked={requireGenderCollection}
                  onChange={(e) => setRequireGenderCollection(e.target.checked)}
                  className="mt-0.5 h-4 w-4 accent-[#2463A6]"
                />
                <span className="text-xs text-[#172B3A]">
                  <strong>Require Male/Female category tagging on each measurement record</strong>
                  <span className="mt-0.5 block text-[#64748B]">
                    Enable only when the survey is designed to establish separate Male and Female averages. Leaving this unchecked allows anonymous all-adult recording without forcing gender entry.
                  </span>
                </span>
              </label>
            </div>
          )}

          {step === 3 && (
            <div className="space-y-4">
              <div>
                <label htmlFor="wiz-method" className="mb-1 block text-xs font-medium text-[#172B3A]">
                  Measurement Method *
                </label>
                <select
                  id="wiz-method"
                  value={primaryMethod}
                  onChange={(e) => setPrimaryMethod(e.target.value as MeasurementMethodType)}
                  className="w-full rounded-md border border-[#E2E8F0] bg-white px-3 py-2 text-sm"
                >
                  <option value="Calibrated static weighing scale">Calibrated static weighing scale</option>
                  <option value="Validated dynamic weighing system">Validated dynamic weighing system</option>
                  <option value="Approved external measurement dataset">Approved external measurement dataset</option>
                  <option value="Manual data entry">Manual data entry</option>
                </select>
              </div>

              {deviceWarnings.length > 0 && (
                <div className="space-y-1.5 rounded-md border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                  {deviceWarnings.map((w, i) => (
                    <div key={i} className="flex items-start gap-2">
                      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#D98B20]" />
                      <span>{w}</span>
                    </div>
                  ))}
                </div>
              )}

              <div className="grid gap-3 sm:grid-cols-3">
                <div>
                  <label htmlFor="wiz-dev-id" className="mb-1 block text-xs font-medium text-[#172B3A]">
                    Device ID *
                  </label>
                  <input
                    id="wiz-dev-id"
                    type="text"
                    value={deviceId}
                    onChange={(e) => setDeviceId(e.target.value)}
                    className="w-full rounded-md border border-[#E2E8F0] px-3 py-2 font-mono text-xs"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-[#172B3A]">Manufacturer</label>
                  <input
                    type="text"
                    value={manufacturer}
                    onChange={(e) => setManufacturer(e.target.value)}
                    className="w-full rounded-md border border-[#E2E8F0] px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-[#172B3A]">Model</label>
                  <input
                    type="text"
                    value={model}
                    onChange={(e) => setModel(e.target.value)}
                    className="w-full rounded-md border border-[#E2E8F0] px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-[#172B3A]">Measurement Unit</label>
                  <select
                    value={unit}
                    onChange={(e) => setUnit(e.target.value as 'kg' | 'lb')}
                    className="w-full rounded-md border border-[#E2E8F0] bg-white px-3 py-2 text-xs"
                  >
                    <option value="kg">Kilograms (kg)</option>
                    <option value="lb">Pounds (lb)</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-[#172B3A]">Max Capacity (kg)</label>
                  <input
                    type="number"
                    value={maxCapacityKg}
                    onChange={(e) => setMaxCapacityKg(Number(e.target.value))}
                    className="w-full rounded-md border border-[#E2E8F0] px-3 py-2 font-mono text-xs"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-[#172B3A]">Resolution (kg)</label>
                  <input
                    type="number"
                    step="0.05"
                    value={resolutionKg}
                    onChange={(e) => setResolutionKg(Number(e.target.value))}
                    className="w-full rounded-md border border-[#E2E8F0] px-3 py-2 font-mono text-xs"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-[#172B3A]">Accuracy (± kg)</label>
                  <input
                    type="number"
                    step="0.05"
                    value={accuracySpecKg}
                    onChange={(e) => setAccuracySpecKg(Number(e.target.value))}
                    className="w-full rounded-md border border-[#E2E8F0] px-3 py-2 font-mono text-xs"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-[#172B3A]">Calibration Date</label>
                  <input
                    type="date"
                    value={calibrationDate}
                    onChange={(e) => setCalibrationDate(e.target.value)}
                    className="w-full rounded-md border border-[#E2E8F0] px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-[#172B3A]">Calibration Cert Ref</label>
                  <input
                    type="text"
                    value={calibrationCertRef}
                    onChange={(e) => setCalibrationCertRef(e.target.value)}
                    className="w-full rounded-md border border-[#E2E8F0] px-3 py-2 font-mono text-xs"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-[#172B3A]">Calibration Expiry</label>
                  <input
                    type="date"
                    value={calibrationExpiryDate}
                    onChange={(e) => setCalibrationExpiryDate(e.target.value)}
                    className="w-full rounded-md border border-[#E2E8F0] px-3 py-2 text-xs"
                  />
                </div>
              </div>
            </div>
          )}

          {step === 4 && (
            <div className="space-y-4 text-sm">
              <div className="flex items-center gap-2 text-[#16845B]">
                <CheckCircle2 className="h-4 w-4" />
                <span className="font-semibold">Review Survey Configuration Summary</span>
              </div>

              <div className="grid gap-3 rounded-md border border-[#E2E8F0] bg-[#F5F7FA] p-4 sm:grid-cols-2">
                <div>
                  <div className="text-[11px] text-[#64748B]">Survey Name</div>
                  <div className="font-semibold text-[#172B3A]">{name}</div>
                </div>
                <div>
                  <div className="text-[11px] text-[#64748B]">Reference ID & Type</div>
                  <div className="font-mono text-xs text-[#172B3A]">
                    {referenceId} · {surveyType}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-[#64748B]">Organisation & Owner</div>
                  <div className="text-xs text-[#172B3A]">
                    {organisation} · {owner}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-[#64748B]">Survey Window</div>
                  <div className="font-mono text-xs text-[#172B3A]">
                    {startDate} to {endDate}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-[#64748B]">Aircraft &amp; Season</div>
                  <div className="text-xs text-[#172B3A]">
                    {aircraftType} ({aircraftCategory}, {seatingCapacity} seats) · {operatingSeason}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-[#64748B]">Routes Configured</div>
                  <div className="font-mono text-xs text-[#172B3A]">
                    {routes.map((r) => `${r.originAirport}-${r.destinationAirport}`).join(', ')}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-[#64748B]">Measurement Method</div>
                  <div className="text-xs text-[#172B3A]">
                    {primaryMethod} ({deviceId})
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-[#64748B]">Gender Tagging Required</div>
                  <div className="text-xs text-[#172B3A]">
                    {requireGenderCollection ? 'Yes (Male/Female required)' : 'Optional / All-Adult'}
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-[#E2E8F0] bg-[#F5F7FA] px-6 py-3.5">
          <button
            type="button"
            onClick={() => (step > 0 ? setStep(step - 1) : onClose())}
            className="rounded-md border border-[#E2E8F0] bg-white px-4 py-2 text-xs font-medium text-[#172B3A] hover:bg-slate-50"
          >
            {step > 0 ? 'Previous' : 'Cancel'}
          </button>
          {step < STEPS.length - 1 ? (
            <button
              type="button"
              onClick={() => {
                if (validateStep(step + 1)) setStep(step + 1);
              }}
              className="rounded-md bg-[#2463A6] px-4 py-2 text-xs font-semibold text-white hover:bg-[#10243A]"
            >
              Continue
            </button>
          ) : (
            <button
              type="button"
              onClick={handleConfirm}
              className="rounded-md bg-[#16845B] px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-800"
            >
              {editingSurvey ? 'Save Survey Changes' : 'Confirm & Create Survey'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
