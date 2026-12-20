import type {
  Direction,
  InclusionStatus,
  MeasurementDevice,
  PassengerCategory,
  PassengerMeasurement,
  Season,
} from '../types/domain';

export interface ParsedCsv {
  headers: string[];
  rows: string[][];
}

export type CsvTargetField =
  | 'ignore'
  | 'id'
  | 'date'
  | 'time'
  | 'flightNumber'
  | 'originAirport'
  | 'destinationAirport'
  | 'direction'
  | 'season'
  | 'aircraftType'
  | 'passengerCategory'
  | 'measuredMassKg'
  | 'unit'
  | 'personalBelongingsIncluded'
  | 'handBaggageIncluded'
  | 'deviceId'
  | 'operatorId'
  | 'measurementLocation'
  | 'notes';

export const CSV_FIELD_LABELS: { field: CsvTargetField; label: string; required?: boolean }[] = [
  { field: 'ignore', label: 'Ignore Column' },
  { field: 'id', label: 'Measurement ID (optional, auto-generated if blank)' },
  { field: 'date', label: 'Date (YYYY-MM-DD)', required: true },
  { field: 'time', label: 'Time (HH:MM)' },
  { field: 'flightNumber', label: 'Flight Number', required: true },
  { field: 'originAirport', label: 'Origin Airport (IATA)', required: true },
  { field: 'destinationAirport', label: 'Destination Airport (IATA)', required: true },
  { field: 'direction', label: 'Direction (Outbound / Inbound)' },
  { field: 'season', label: 'Season (Winter / Spring / Summer / Autumn)' },
  { field: 'aircraftType', label: 'Aircraft Type' },
  { field: 'passengerCategory', label: 'Passenger Category', required: true },
  { field: 'measuredMassKg', label: 'Measured Passenger Mass', required: true },
  { field: 'unit', label: 'Mass Unit (kg / lb)' },
  { field: 'personalBelongingsIncluded', label: 'Personal Belongings Included (Yes/No/Unknown)' },
  { field: 'handBaggageIncluded', label: 'Hand Baggage Included (Yes/No/Unknown)' },
  { field: 'deviceId', label: 'Measurement Device ID', required: true },
  { field: 'operatorId', label: 'Operator ID' },
  { field: 'measurementLocation', label: 'Measurement Location' },
  { field: 'notes', label: 'Notes' },
];

export function parseCsvText(text: string): ParsedCsv {
  const lines: string[][] = [];
  let currentRow: string[] = [];
  let currentField = '';
  let inQuotes = false;

  const normalized = text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');

  for (let i = 0; i < normalized.length; i++) {
    const ch = normalized[i];
    if (inQuotes) {
      if (ch === '"') {
        if (normalized[i + 1] === '"') {
          currentField += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        currentField += ch;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        currentRow.push(currentField.trim());
        currentField = '';
      } else if (ch === '\n') {
        currentRow.push(currentField.trim());
        if (currentRow.some((cell) => cell !== '')) {
          lines.push(currentRow);
        }
        currentRow = [];
        currentField = '';
      } else {
        currentField += ch;
      }
    }
  }

  if (currentField.length > 0 || currentRow.length > 0) {
    currentRow.push(currentField.trim());
    if (currentRow.some((cell) => cell !== '')) {
      lines.push(currentRow);
    }
  }

  if (lines.length === 0) {
    return { headers: [], rows: [] };
  }

  const headers = lines[0];
  const rows = lines.slice(1).map((r) => {
    const padded = [...r];
    while (padded.length < headers.length) padded.push('');
    return padded;
  });

  return { headers, rows };
}

export function autoMapCsvColumns(headers: string[]): Record<number, CsvTargetField> {
  const mapping: Record<number, CsvTargetField> = {};
  headers.forEach((h, idx) => {
    const key = h.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (key.includes('measurementid') || key === 'id') mapping[idx] = 'id';
    else if (key === 'date' || key.includes('flightdate')) mapping[idx] = 'date';
    else if (key === 'time' || key.includes('time')) mapping[idx] = 'time';
    else if (key.includes('flight')) mapping[idx] = 'flightNumber';
    else if (key.includes('origin') || key === 'from' || key === 'dep') mapping[idx] = 'originAirport';
    else if (key.includes('dest') || key === 'to' || key === 'arr') mapping[idx] = 'destinationAirport';
    else if (key.includes('dir')) mapping[idx] = 'direction';
    else if (key.includes('season')) mapping[idx] = 'season';
    else if (key.includes('aircraft')) mapping[idx] = 'aircraftType';
    else if (key.includes('category') || key.includes('paxtype') || key.includes('gender')) mapping[idx] = 'passengerCategory';
    else if (key.includes('mass') || key.includes('weight')) mapping[idx] = 'measuredMassKg';
    else if (key === 'unit' || key === 'units') mapping[idx] = 'unit';
    else if (key.includes('personal')) mapping[idx] = 'personalBelongingsIncluded';
    else if (key.includes('hand')) mapping[idx] = 'handBaggageIncluded';
    else if (key.includes('device') || key.includes('scale')) mapping[idx] = 'deviceId';
    else if (key.includes('operator')) mapping[idx] = 'operatorId';
    else if (key.includes('location') || key.includes('gate')) mapping[idx] = 'measurementLocation';
    else if (key.includes('note') || key.includes('comment')) mapping[idx] = 'notes';
    else mapping[idx] = 'ignore';
  });
  return mapping;
}

export interface CsvValidatedRow {
  rowIndex: number;
  raw: Record<string, string>;
  errors: string[];
  warnings: string[];
  excluded: boolean;
  parsed: Partial<PassengerMeasurement>;
}

function normalizeCategory(val: string): PassengerCategory | null {
  const lower = val.trim().toLowerCase();
  if (!lower) return null;
  if (lower === 'm' || lower === 'male') return 'Male';
  if (lower === 'f' || lower === 'female') return 'Female';
  if (lower === 'adult' || lower === 'adult (all)' || lower === 'all' || lower === 'all-adult') {
    return 'Adult (All)';
  }
  if (lower === 'child' || lower === 'chd') return 'Child';
  if (lower === 'infant' || lower === 'inf') return 'Infant';
  if (lower === 'other') return 'Other';
  return null;
}

export function normalizeInclusionStatus(val: string): {
  status: InclusionStatus;
  reason: 'affirmative' | 'negative' | 'missing' | 'unrecognised';
} {
  const lower = val.trim().toLowerCase();
  if (!lower) {
    return { status: 'Unknown', reason: 'missing' };
  }
  if (lower === 'yes' || lower === 'true' || lower === '1' || lower === 'y') {
    return { status: 'Yes', reason: 'affirmative' };
  }
  if (lower === 'no' || lower === 'false' || lower === '0' || lower === 'n') {
    return { status: 'No', reason: 'negative' };
  }
  return { status: 'Unknown', reason: 'unrecognised' };
}

function normalizeDirection(val: string): { direction: Direction; missing: boolean } {
  const lower = val.trim().toLowerCase();
  if (!lower) return { direction: 'Outbound', missing: true };
  if (lower === 'inbound' || lower === 'in' || lower === 'arrival') {
    return { direction: 'Inbound', missing: false };
  }
  return { direction: 'Outbound', missing: false };
}

function normalizeSeason(val: string, dateStr: string): Season {
  const lower = val.trim().toLowerCase();
  if (lower === 'winter') return 'Winter';
  if (lower === 'spring') return 'Spring';
  if (lower === 'summer') return 'Summer';
  if (lower === 'autumn' || lower === 'fall') return 'Autumn';
  const m = parseInt(dateStr.split('-')[1] || '0', 10);
  if (m === 12 || m === 1 || m === 2) return 'Winter';
  if (m >= 3 && m <= 5) return 'Spring';
  if (m >= 6 && m <= 8) return 'Summer';
  return 'Autumn';
}

export function validateCsvImportRows(
  rows: string[][],
  mapping: Record<number, CsvTargetField>,
  surveyId: string,
  existingIds: Set<string>,
  defaultAircraftType: string,
  registeredDeviceIds: Set<string>,
  devices?: MeasurementDevice[]
): CsvValidatedRow[] {
  const batchIds = new Set<string>();
  const deviceMap = new Map((devices || []).map((d) => [d.deviceId, d]));

  return rows.map((cells, idx) => {
    const raw: Record<string, string> = {};
    Object.entries(mapping).forEach(([colIdxStr, field]) => {
      if (field !== 'ignore') {
        raw[field] = cells[Number(colIdxStr)] ?? '';
      }
    });

    const errors: string[] = [];
    const warnings: string[] = [];

    const id = raw.id?.trim() || `CSV-${surveyId.slice(-4)}-${String(idx + 1).padStart(4, '0')}`;
    if (existingIds.has(id) || batchIds.has(id)) {
      errors.push(`Duplicate measurement ID '${id}'.`);
    }
    batchIds.add(id);

    const date = raw.date?.trim() || '';
    if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      errors.push('Missing or invalid Date (expected YYYY-MM-DD).');
    }

    const flightNumber = raw.flightNumber?.trim().toUpperCase() || '';
    if (!flightNumber) {
      errors.push('Missing mandatory Flight Number.');
    }

    const origin = raw.originAirport?.trim().toUpperCase() || '';
    const dest = raw.destinationAirport?.trim().toUpperCase() || '';
    if (!origin || !dest || origin.length !== 3 || dest.length !== 3) {
      errors.push('Origin and Destination must be 3-letter IATA codes.');
    }

    const cat = normalizeCategory(raw.passengerCategory || '');
    if (!cat) {
      errors.push(
        `Missing or unrecognised Passenger Category ('${raw.passengerCategory || ''}'). Use Adult (All), Male, Female, Child, or Infant.`
      );
    }

    // Unit validation: do not blindly coerce unknown units to kg
    const rawUnitStr = (raw.unit ?? '').trim().toLowerCase();
    let unitNormalized: 'kg' | 'lb' = 'kg';
    if (rawUnitStr === '' || rawUnitStr === 'kg' || rawUnitStr === 'kgs' || rawUnitStr === 'kilogram' || rawUnitStr === 'kilograms') {
      unitNormalized = 'kg';
      if (raw.unit !== undefined && rawUnitStr === '') {
        warnings.push("Mass unit column is blank; assumed 'kg' based on template header.");
      }
    } else if (rawUnitStr === 'lb' || rawUnitStr === 'lbs' || rawUnitStr === 'pound' || rawUnitStr === 'pounds') {
      unitNormalized = 'lb';
    } else {
      errors.push(`Unrecognised mass unit '${raw.unit}'. Expected 'kg' or 'lb'.`);
    }

    const rawMass = parseFloat(raw.measuredMassKg || '');
    if (Number.isNaN(rawMass) || !Number.isFinite(rawMass) || rawMass <= 0) {
      errors.push('Invalid or non-positive passenger mass value.');
    }
    const massKg =
      unitNormalized === 'lb' && Number.isFinite(rawMass)
        ? Number((rawMass * 0.45359237).toFixed(2))
        : rawMass;
    if (Number.isFinite(massKg) && massKg > 0 && (massKg < 2 || massKg > 220)) {
      warnings.push(
        `Converted mass (${massKg.toFixed(1)} kg) is outside typical passenger bounds and will require QA review.`
      );
    }

    const deviceId = raw.deviceId?.trim() || '';
    let calibrationStatus: 'Verified' | 'Expired' | 'Missing' | 'Unverified' = 'Unverified';
    if (!deviceId) {
      errors.push('Missing mandatory Measurement Device ID.');
    } else if (!registeredDeviceIds.has(deviceId)) {
      warnings.push(
        `Device '${deviceId}' is not currently registered in device inventory (cannot be survey-eligible until verified).`
      );
      calibrationStatus = 'Unverified';
    } else {
      const dev = deviceMap.get(deviceId);
      if (dev) {
        if (!dev.calibrationCertRef?.trim()) {
          warnings.push(`Device '${deviceId}' has no calibration certificate reference.`);
          calibrationStatus = 'Missing';
        } else if (dev.calibrationExpiryDate && date && date > dev.calibrationExpiryDate) {
          warnings.push(
            `Device '${deviceId}' calibration expired (${dev.calibrationExpiryDate}) prior to measurement date.`
          );
          calibrationStatus = 'Expired';
        } else {
          calibrationStatus = 'Verified';
        }
      } else {
        calibrationStatus = 'Verified';
      }
    }

    // Three-state personal belongings & hand baggage normalization (NEVER default to Yes)
    const pbRes = normalizeInclusionStatus(raw.personalBelongingsIncluded || '');
    const hbRes = normalizeInclusionStatus(raw.handBaggageIncluded || '');

    if (pbRes.reason === 'missing') {
      warnings.push(
        "Personal belongings inclusion missing; recorded as 'Unknown' (cannot be treated as 'Yes')."
      );
    } else if (pbRes.reason === 'unrecognised') {
      warnings.push(
        `Unrecognised personal belongings value '${raw.personalBelongingsIncluded}'; recorded as 'Unknown'.`
      );
    } else if (pbRes.status === 'No') {
      warnings.push(
        "Personal belongings inclusion is 'No'; record fails full carry-on inclusion protocol unless accepted by reviewer."
      );
    }

    if (hbRes.reason === 'missing') {
      warnings.push(
        "Hand baggage inclusion missing; recorded as 'Unknown' (cannot be treated as 'Yes')."
      );
    } else if (hbRes.reason === 'unrecognised') {
      warnings.push(
        `Unrecognised hand baggage value '${raw.handBaggageIncluded}'; recorded as 'Unknown'.`
      );
    } else if (hbRes.status === 'No') {
      warnings.push(
        "Hand baggage inclusion is 'No'; record fails full carry-on inclusion protocol unless accepted by reviewer."
      );
    }

    const dirRes = normalizeDirection(raw.direction || '');
    if (dirRes.missing) {
      warnings.push("Direction column empty; defaulted to 'Outbound'. Verify against flight manifest.");
    }
    const season = normalizeSeason(raw.season || '', date);

    const parsed: Partial<PassengerMeasurement> = {
      id,
      surveyId,
      date,
      time: raw.time?.trim() || '12:00',
      flightNumber,
      originAirport: origin,
      destinationAirport: dest,
      routeCode: origin && dest ? `${origin}-${dest}` : '',
      direction: dirRes.direction,
      season,
      aircraftType: raw.aircraftType?.trim() || defaultAircraftType,
      passengerCategory: cat || 'Adult (All)',
      measuredMassKg: Number.isFinite(massKg) ? massKg : 0,
      originalMassKg: Number.isFinite(massKg) ? massKg : 0,
      unit: 'kg',
      rawImportUnit: raw.unit?.trim() || 'kg',
      personalBelongingsIncluded: pbRes.status,
      handBaggageIncluded: hbRes.status,
      inclusionSource: 'csv',
      deviceId,
      operatorId: raw.operatorId?.trim() || 'OP-CSV',
      measurementLocation: raw.measurementLocation?.trim() || 'Boarding Gate',
      calibrationStatus,
      notes: raw.notes?.trim() || 'Imported via CSV',
      qualityStatus: errors.length > 0 ? 'Flagged' : warnings.length > 0 ? 'Warning' : 'Valid',
      isFlagged: errors.length > 0 || warnings.length > 0,
      isExcluded: false,
      correctionHistory: [],
    };

    return {
      rowIndex: idx + 1,
      raw,
      errors,
      warnings,
      excluded: errors.length > 0,
      parsed,
    };
  });
}

export interface CsvChunkProgress {
  processed: number;
  total: number;
  pct: number;
}

export interface CsvChunkedValidationSummary {
  validatedRows: CsvValidatedRow[];
  validRows: CsvValidatedRow[];
  quarantinedRows: CsvValidatedRow[];
  duplicateCount: number;
  warningCount: number;
}

/**
 * Validates CSV rows asynchronously in non-blocking chunks while tracking exact
 * duplicate counts and isolating invalid/quarantined rows from valid rows.
 */
export async function parseMeasurementCsvChunked(params: {
  rows: string[][];
  mapping: Record<number, CsvTargetField>;
  surveyId: string;
  existingIds: Set<string>;
  defaultAircraftType: string;
  registeredDeviceIds: Set<string>;
  devices?: MeasurementDevice[];
  chunkSize?: number;
  onProgress?: (progress: CsvChunkProgress) => void;
}): Promise<CsvChunkedValidationSummary> {
  const {
    rows,
    mapping,
    surveyId,
    existingIds,
    defaultAircraftType,
    registeredDeviceIds,
    devices,
    chunkSize = 500,
    onProgress,
  } = params;

  const validatedRows: CsvValidatedRow[] = [];
  const seenBatchIds = new Set<string>();
  const deviceMap = new Map((devices || []).map((d) => [d.deviceId, d]));
  const total = rows.length;

  for (let start = 0; start < total; start += chunkSize) {
    const slice = rows.slice(start, start + chunkSize);
    const chunkValidated = validateCsvImportRows(
      slice,
      mapping,
      surveyId,
      existingIds,
      defaultAircraftType,
      registeredDeviceIds,
      devices
    );

    for (let offset = 0; offset < chunkValidated.length; offset++) {
      const globalIdx = start + offset;
      const item = chunkValidated[offset];
      const fallbackId = `CSV-${surveyId.slice(-4)}-${String(globalIdx + 1).padStart(4, '0')}`;
      const effectiveId =
        item.raw.id?.trim() || fallbackId;
      const updatedErrors = [...item.errors];
      if (!item.raw.id?.trim()) {
        item.parsed.id = fallbackId;
      }
      // Deduplicate across chunks using seenBatchIds (intra-chunk already checked above; catch cross-chunk)
      if (!existingIds.has(effectiveId) && seenBatchIds.has(effectiveId)) {
        const dupMsg = `Duplicate measurement ID '${effectiveId}'.`;
        if (!updatedErrors.includes(dupMsg)) {
          updatedErrors.push(dupMsg);
        }
      }
      seenBatchIds.add(effectiveId);

      // Refresh qualityStatus/exclusion cleanly if cross-chunk duplicate detected
      const excluded = updatedErrors.length > 0;
      const dev = item.parsed.deviceId ? deviceMap.get(item.parsed.deviceId) : undefined;
      void dev;
      validatedRows.push({
        ...item,
        rowIndex: globalIdx + 1,
        errors: updatedErrors,
        excluded,
        parsed: {
          ...item.parsed,
          qualityStatus: updatedErrors.length > 0 ? 'Flagged' : item.warnings.length > 0 ? 'Warning' : 'Valid',
          isFlagged: updatedErrors.length > 0 || item.warnings.length > 0,
        },
      });
    }

    const processed = Math.min(total, start + slice.length);
    onProgress?.({
      processed,
      total,
      pct: total === 0 ? 100 : Math.round((processed / total) * 100),
    });

    if (processed < total) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
  }

  if (total === 0) {
    onProgress?.({ processed: 0, total: 0, pct: 100 });
  }

  const validRows = validatedRows.filter((r) => !r.excluded && r.errors.length === 0);
  const quarantinedRows = validatedRows.filter((r) => r.errors.length > 0);
  const duplicateCount = quarantinedRows.filter((r) =>
    r.errors.some((e) => e.toLowerCase().includes('duplicate'))
  ).length;
  const warningCount = validatedRows.filter((r) => r.warnings.length > 0).length;

  return {
    validatedRows,
    validRows,
    quarantinedRows,
    duplicateCount,
    warningCount,
  };
}

export function generatePassengerCsvTemplate(): string {
  const headers = [
    'Measurement ID',
    'Date',
    'Time',
    'Flight Number',
    'Origin Airport',
    'Destination Airport',
    'Direction',
    'Season',
    'Aircraft Type',
    'Passenger Category',
    'Measured Mass (kg)',
    'Unit',
    'Personal Belongings Included',
    'Hand Baggage Included',
    'Device ID',
    'Operator ID',
    'Measurement Location',
    'Notes',
  ];
  const sampleRows = [
    ['PM-SAMPLE-001', '2026-11-12', '19:45', 'BW772', 'MUC', 'BKK', 'Outbound', 'Autumn', 'A350-900', 'Male', '86.4', 'kg', 'Yes', 'Yes', 'DW-SC-01', 'OP-104', 'Gate H24 Jetbridge', 'Demo template row'],
    ['PM-SAMPLE-002', '2026-11-12', '19:47', 'BW772', 'MUC', 'BKK', 'Outbound', 'Autumn', 'A350-900', 'Female', '69.8', 'kg', 'Yes', 'Yes', 'DW-SC-01', 'OP-104', 'Gate H24 Jetbridge', 'Demo template row'],
  ];
  return [headers.join(','), ...sampleRows.map((r) => r.join(','))].join('\n');
}

function escapeCsvCell(val: string | number | boolean | undefined): string {
  const str = val === undefined || val === null ? '' : String(val);
  if (str.includes(',') || str.includes('"') || str.includes('\n')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function exportMeasurementsToCsv(
  measurements: PassengerMeasurement[],
  excelCompatible = false
): string {
  const headers = [
    'Measurement ID',
    'Survey ID',
    'Date',
    'Time',
    'Flight Number',
    'Origin',
    'Destination',
    'Route',
    'Direction',
    'Season',
    'Aircraft Type',
    'Passenger Category',
    'Measured Mass (kg)',
    'Original Mass (kg)',
    'Unit',
    'Personal Belongings Included',
    'Hand Baggage Included',
    'Inclusion Source',
    'Device ID',
    'Calibration Status',
    'Quality Status',
    'Excluded',
    'Notes',
  ];
  const lines = [
    headers.map(escapeCsvCell).join(','),
    ...measurements.map((m) =>
      [
        m.id,
        m.surveyId,
        m.date,
        m.time,
        m.flightNumber,
        m.originAirport,
        m.destinationAirport,
        m.routeCode,
        m.direction,
        m.season,
        m.aircraftType,
        m.passengerCategory,
        m.measuredMassKg,
        m.originalMassKg,
        m.unit,
        m.personalBelongingsIncluded,
        m.handBaggageIncluded,
        m.inclusionSource || 'explicit',
        m.deviceId,
        m.calibrationStatus,
        m.qualityStatus,
        m.isExcluded ? 'Yes' : 'No',
        m.notes,
      ]
        .map(escapeCsvCell)
        .join(',')
    ),
  ];
  const body = lines.join('\n');
  return excelCompatible ? '\uFEFF' + body : body;
}
