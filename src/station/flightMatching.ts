import type {
  Flight,
  SanitisedBoardingPassData,
  SmartStation,
  Survey,
} from '../types/domain';
import { normaliseFlightDesignator } from './bcbpParser';

export interface FlightMatchResult {
  matched: boolean;
  flight?: Flight;
  survey?: Survey;
  resolvedAircraftType?: string;
  aircraftDataSource?: string;
  errorCode?:
    | 'UNMATCHED_FLIGHT'
    | 'UNMATCHED_SURVEY'
    | 'CROSS_SURVEY_ISOLATION'
    | 'FLIGHT_MISMATCH_AT_GATE'
    | 'SURVEY_ARCHIVED'
    | 'DATE_MISMATCH';
  reason: string;
}

/**
 * Matches sanitised BCBP flight identifiers against configured Survey Flights.
 * Enforces strict station-to-survey isolation so measurements from one survey can
 * never silently leak into an unrelated survey. Never infers aircraft type from BCBP.
 */
export function matchBoardingPassToFlight(
  scan: SanitisedBoardingPassData,
  station: SmartStation,
  flights: Flight[],
  surveys: Survey[],
  options: { requireExactDate?: boolean } = {}
): FlightMatchResult {
  const scanNorm = normaliseFlightDesignator(scan.airlineCode, scan.flightNumber);

  // Find candidate flights matching flight number + route origin/destination
  const candidates = flights.filter((f) => {
    const fNorm = normaliseFlightDesignator(f.airline, f.flightNumber);
    const flightNumMatch =
      fNorm.fullFlightNumber === scanNorm.fullFlightNumber ||
      f.flightNumber.trim().toUpperCase() === scan.flightNumber.trim().toUpperCase();
    const routeMatch =
      f.originAirport.trim().toUpperCase() === scan.origin.trim().toUpperCase() &&
      f.destinationAirport.trim().toUpperCase() === scan.destination.trim().toUpperCase();
    return flightNumMatch && routeMatch;
  });

  if (candidates.length === 0) {
    return {
      matched: false,
      errorCode: 'UNMATCHED_FLIGHT',
      reason: `Flight ${scan.flightNumber} (${scan.origin}-${scan.destination}) does not match any active flight in the survey registry.`,
    };
  }

  // Prefer flight matching station's assigned flight or survey
  let matchedFlight =
    candidates.find((f) => f.id === station.currentFlightId) ||
    candidates.find((f) => f.surveyId === station.currentSurveyId) ||
    candidates[0];

  if (options.requireExactDate && matchedFlight.flightDate !== scan.flightDate) {
    const dateMatch = candidates.find((f) => f.flightDate === scan.flightDate);
    if (!dateMatch) {
      return {
        matched: false,
        errorCode: 'DATE_MISMATCH',
        reason: `Boarding pass date (${scan.flightDate}) does not match scheduled flight date (${matchedFlight.flightDate}) for ${matchedFlight.flightNumber}.`,
      };
    }
    matchedFlight = dateMatch;
  }

  // Enforce station-to-survey isolation
  if (station.currentSurveyId && matchedFlight.surveyId !== station.currentSurveyId) {
    return {
      matched: false,
      errorCode: 'CROSS_SURVEY_ISOLATION',
      reason: `Flight ${matchedFlight.flightNumber} belongs to survey '${matchedFlight.surveyId}', not station-assigned survey '${station.currentSurveyId}'. Cross-survey pooling is blocked.`,
    };
  }

  // Enforce station gate flight lock when a specific flight is configured on the station
  if (station.currentFlightId && matchedFlight.id !== station.currentFlightId) {
    const assignedFlight = flights.find((f) => f.id === station.currentFlightId);
    return {
      matched: false,
      errorCode: 'FLIGHT_MISMATCH_AT_GATE',
      reason: `Station ${station.stationId} is bound to flight ${assignedFlight?.flightNumber || station.currentFlightId}, not ${matchedFlight.flightNumber}.`,
    };
  }

  const matchedSurvey = surveys.find((s) => s.id === matchedFlight.surveyId);
  if (!matchedSurvey) {
    return {
      matched: false,
      errorCode: 'UNMATCHED_SURVEY',
      reason: `Survey '${matchedFlight.surveyId}' for flight ${matchedFlight.flightNumber} was not found.`,
    };
  }

  if (matchedSurvey.status === 'Archived') {
    return {
      matched: false,
      errorCode: 'SURVEY_ARCHIVED',
      reason: `Survey '${matchedSurvey.referenceId}' is Archived and cannot accept new Smart Station captures.`,
    };
  }

  const resolvedAircraftType =
    matchedFlight.actualAircraftType || matchedFlight.aircraftType || matchedSurvey.aircraftType;
  const aircraftDataSource =
    matchedFlight.aircraftDataSource || 'Flight Schedule Registry (Externally Verified)';

  return {
    matched: true,
    flight: matchedFlight,
    survey: matchedSurvey,
    resolvedAircraftType,
    aircraftDataSource,
    reason: `Matched ${matchedFlight.flightNumber} (${matchedFlight.routeCode}, ${matchedFlight.direction}) to survey ${matchedSurvey.referenceId}. Aircraft type '${resolvedAircraftType}' sourced from ${aircraftDataSource}.`,
  };
}
