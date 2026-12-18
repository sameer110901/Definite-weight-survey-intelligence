import type { SanitisedBoardingPassData, StationIntegrationSettings } from '../types/domain';

const PII_FIELD_KEYS = [
  'passengerName',
  'name',
  'fullName',
  'pnr',
  'pnrCode',
  'operatingCarrierPnr',
  'ticketNumber',
  'eticket',
  'eTicketNumber',
  'frequentFlyer',
  'frequentFlyerNumber',
  'rawBarcode',
  'barcode',
  'rawString',
] as const;

export const BCBP_PRIVACY_NOTICE =
  'PII fields (passenger name, PNR, ticket number, raw barcode) stripped immediately at scan edge. Flight-linked operational records are not classified as anonymous.';

/**
 * Converts IATA BCBP 3-digit Julian day-of-year (e.g. '322' in 2026) to YYYY-MM-DD.
 * Uses referenceYear (defaults to 2026 in demo/test environments or current year).
 */
export function julianDayToIsoDate(julianStr: string, referenceYear = 2026): string | null {
  const day = parseInt(julianStr.trim(), 10);
  if (!Number.isFinite(day) || day < 1 || day > 366) return null;
  const dt = new Date(Date.UTC(referenceYear, 0, 1));
  dt.setUTCDate(day);
  if (dt.getUTCFullYear() !== referenceYear && day === 366) {
    return null;
  }
  return dt.toISOString().slice(0, 10);
}

/**
 * Normalises flight numbers such as '0772' or 'BW 772' into consistent numeric/airline components.
 */
export function normaliseFlightDesignator(airlineCode: string, flightNumber: string): {
  airline: string;
  numericPart: string;
  fullFlightNumber: string;
} {
  const cleanAirline = airlineCode.trim().toUpperCase();
  const rawNum = flightNumber.trim().toUpperCase();
  const strippedAirline = cleanAirline && rawNum.startsWith(cleanAirline)
    ? rawNum.slice(cleanAirline.length).trim()
    : rawNum;
  const numericOnly = strippedAirline.replace(/^0+/, '') || strippedAirline;
  const fullFlightNumber = cleanAirline ? `${cleanAirline}${numericOnly}` : numericOnly;
  return {
    airline: cleanAirline,
    numericPart: numericOnly,
    fullFlightNumber,
  };
}

export interface BcBpParseResult {
  ok: boolean;
  data?: SanitisedBoardingPassData;
  error?: string;
}

/**
 * Parses either an IATA Resolution 792 Type-M (M1...) BCBP barcode string or a structured
 * test JSON boarding pass payload. Discards passenger name, PNR, ticket number, and raw barcode
 * immediately in memory without storing or hashing PII.
 */
export function parseAndSanitiseBoardingPass(
  rawInput: string,
  referenceYear = 2026
): BcBpParseResult {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    return { ok: false, error: 'Boarding pass input is empty.' };
  }

  // Case 1: Structured Test JSON payload
  if (trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed) as Record<string, unknown>;
      const airlineCode = String(parsed.airlineCode || parsed.carrier || '').trim().toUpperCase();
      const rawFlightNo = String(parsed.flightNumber || '').trim().toUpperCase();
      const flightDate = String(parsed.flightDate || parsed.date || '').trim();
      const origin = String(parsed.origin || parsed.originAirport || '').trim().toUpperCase();
      const destination = String(
        parsed.destination || parsed.destinationAirport || ''
      )
        .trim()
        .toUpperCase();

      if (!airlineCode || !rawFlightNo || !origin || !destination) {
        return {
          ok: false,
          error: 'Test JSON boarding pass must contain airlineCode, flightNumber, origin, and destination.',
        };
      }
      if (!/^[A-Z0-9]{2,3}$/.test(airlineCode) || !/^[A-Z]{3}$/.test(origin) || !/^[A-Z]{3}$/.test(destination)) {
        return {
          ok: false,
          error: 'Invalid IATA airline (2-3 chars) or airport codes (3 letters) in JSON payload.',
        };
      }
      if (flightDate && !/^\d{4}-\d{2}-\d{2}$/.test(flightDate)) {
        return {
          ok: false,
          error: 'Invalid flightDate in JSON payload; expected YYYY-MM-DD.',
        };
      }

      const discarded: string[] = ['rawBarcode'];
      for (const k of PII_FIELD_KEYS) {
        if (k in parsed && parsed[k] !== undefined && parsed[k] !== null && String(parsed[k]).trim() !== '') {
          discarded.push(k);
        }
      }

      const norm = normaliseFlightDesignator(airlineCode, rawFlightNo);
      const seatRaw = parsed.seat ? String(parsed.seat).trim().toUpperCase() : undefined;
      const cabinRaw = parsed.cabinClass ? String(parsed.cabinClass).trim().toUpperCase() : undefined;

      return {
        ok: true,
        data: {
          format: 'TEST_JSON',
          airlineCode: norm.airline,
          flightNumber: norm.fullFlightNumber,
          flightDate: flightDate || `${referenceYear}-11-18`,
          origin,
          destination,
          seat: seatRaw || undefined,
          cabinClass: cabinRaw || undefined,
          discardedFields: Array.from(new Set(discarded)),
          privacyNote: BCBP_PRIVACY_NOTICE,
        },
      };
    } catch {
      return { ok: false, error: 'Malformed JSON boarding pass payload.' };
    }
  }

  // Case 2: Standard IATA Resolution 792 Type-M BCBP string
  // Fixed mandatory element layout (minimum 60 chars for leg 1):
  // [0]     Format code ('M')
  // [1]     Number of legs ('1'..'4')
  // [2..21] Passenger name (20 chars) -> IMMEDIATELY DISCARDED
  // [22]    Electronic ticket indicator
  // [23..29] Operating carrier PNR code (7 chars) -> IMMEDIATELY DISCARDED
  // [30..32] From City Airport Code (3 chars)
  // [33..35] To City Airport Code (3 chars)
  // [36..38] Operating Carrier Designator (3 chars, padded)
  // [39..43] Flight Number (5 chars, padded)
  // [44..46] Date of Flight (Julian day 3 chars)
  // [47]    Compartment Code / Cabin Class (1 char)
  // [48..51] Seat Number (4 chars)
  // [52..56] Check-in Sequence Number (5 chars)
  // [57]    Passenger Status (1 char)
  if (!trimmed.startsWith('M')) {
    return {
      ok: false,
      error: 'Unsupported barcode format. Expected IATA BCBP Type-M ("M1...") or structured test JSON.',
    };
  }
  if (trimmed.length < 58) {
    return {
      ok: false,
      error: `IATA BCBP string too short (${trimmed.length} chars; minimum 58 required for mandatory leg fields).`,
    };
  }

  const legs = parseInt(trimmed[1], 10);
  if (!Number.isFinite(legs) || legs < 1 || legs > 4) {
    return { ok: false, error: 'Invalid IATA BCBP leg count indicator.' };
  }

  const origin = trimmed.slice(30, 33).trim().toUpperCase();
  const destination = trimmed.slice(33, 36).trim().toUpperCase();
  const airlineCode = trimmed.slice(36, 39).trim().toUpperCase();
  const rawFlightNum = trimmed.slice(39, 44).trim().toUpperCase();
  const julianDay = trimmed.slice(44, 47).trim();
  const compartment = trimmed.slice(47, 48).trim().toUpperCase();
  const seat = trimmed.slice(48, 52).trim().toUpperCase();

  if (!/^[A-Z]{3}$/.test(origin) || !/^[A-Z]{3}$/.test(destination)) {
    return {
      ok: false,
      error: `Invalid BCBP airport codes (${origin || '---'} -> ${destination || '---'}).`,
    };
  }
  if (!/^[A-Z0-9]{2,3}$/.test(airlineCode) || !rawFlightNum) {
    return {
      ok: false,
      error: 'Missing or invalid operating carrier / flight number in BCBP payload.',
    };
  }

  const flightDate = julianDayToIsoDate(julianDay, referenceYear);
  if (!flightDate) {
    return {
      ok: false,
      error: `Invalid Julian flight date '${julianDay}' in BCBP payload.`,
    };
  }

  const norm = normaliseFlightDesignator(airlineCode, rawFlightNum);
  const discardedFields = ['passengerName', 'operatingCarrierPnr', 'checkInSequence', 'rawBarcode'];
  if (trimmed.length > 60) {
    discardedFields.push('optionalConditionalTicketFields');
  }

  return {
    ok: true,
    data: {
      format: 'IATA_BCBP_M1',
      airlineCode: norm.airline,
      flightNumber: norm.fullFlightNumber,
      flightDate,
      origin,
      destination,
      seat: seat || undefined,
      cabinClass: compartment || undefined,
      discardedFields,
      privacyNote: BCBP_PRIVACY_NOTICE,
    },
  };
}

export interface BoardingPassScannerAdapter {
  mode: 'SIMULATOR' | 'REAL_HARDWARE';
  scanRawPayload(rawInput: string, referenceYear?: number): Promise<BcBpParseResult>;
  getDriverStatus(): { connected: boolean; detail: string };
}

export class SimulatedBoardingPassScannerAdapter implements BoardingPassScannerAdapter {
  mode = 'SIMULATOR' as const;
  private connected: boolean;

  constructor(connected = true) {
    this.connected = connected;
  }

  getDriverStatus() {
    return {
      connected: this.connected,
      detail: this.connected
        ? 'Simulated 2D optical BCBP imager ready (Edge PII stripping active)'
        : 'Simulated BCBP scanner fault: imager disconnected',
    };
  }

  async scanRawPayload(rawInput: string, referenceYear = 2026): Promise<BcBpParseResult> {
    if (!this.connected) {
      return { ok: false, error: '2D BCBP scanner is disconnected.' };
    }
    return parseAndSanitiseBoardingPass(rawInput, referenceYear);
  }
}

export class HardwareScannerAdapterStub implements BoardingPassScannerAdapter {
  mode = 'REAL_HARDWARE' as const;
  private settings: StationIntegrationSettings;

  constructor(settings: StationIntegrationSettings) {
    this.settings = settings;
  }

  getDriverStatus() {
    if (!this.settings.scannerDriverConfigured) {
      return {
        connected: false,
        detail: 'Hardware scanner driver is not configured (WebSerial / HID / local bridge unavailable).',
      };
    }
    return {
      connected: false,
      detail: 'Hardware scanner endpoint awaiting physical device bridge connection.',
    };
  }

  async scanRawPayload(): Promise<BcBpParseResult> {
    return {
      ok: false,
      error:
        'Real hardware BCBP scanner cannot capture live scans in browser environment without configured local driver bridge.',
    };
  }
}
