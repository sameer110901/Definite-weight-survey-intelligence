import React, { useMemo, useState } from 'react';
import { BarChart3, Plane, Plus, Sliders } from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';
import {
  analyzePassengerMeasurements,
  compareByDirection,
  compareBySeason,
  compareSurveyCohorts,
  computeStatisticsFromValues,
} from '../../engine/statistics';
import type { Direction, Flight, Season, StationSamplingMethod } from '../../types/domain';
import { StationStatusBadge } from './StationStatusBadge';

export const FlightIntelligencePanel: React.FC = () => {
  const {
    state,
    eligibilityBySurvey,
    updateSmartStation,
    addFlight,
    permissions,
  } = useAppStore();

  const [selectedFlightId, setSelectedFlightId] = useState<string>(
    state.flights[0]?.id || ''
  );

  // Add flight form state
  const [showAddFlight, setShowAddFlight] = useState(false);
  const [newFlightNumber, setNewFlightNumber] = useState('BW776');
  const [newSurveyId, setNewSurveyId] = useState(state.activeSurveyId || state.surveys[0]?.id || '');
  const [newOrigin, setNewOrigin] = useState('MUC');
  const [newDest, setNewDest] = useState('BKK');
  const [newDirection, setNewDirection] = useState<Direction>('Outbound');
  const [newFlightDate, setNewFlightDate] = useState('2026-11-20');
  const [newSeason, setNewSeason] = useState<Season>('Autumn');
  const [newAircraft, setNewAircraft] = useState('A350-900');
  const [newSeats, setNewSeats] = useState(293);
  const [newRegistration, setNewRegistration] = useState('D-AIXG');

  const selectedFlight =
    state.flights.find((f) => f.id === selectedFlightId) || state.flights[0];

  const assignedStations = useMemo(
    () =>
      selectedFlight
        ? state.smartStations.filter((s) => s.currentFlightId === selectedFlight.id)
        : [],
    [state.smartStations, selectedFlight]
  );

  const flightSurvey = useMemo(
    () => state.surveys.find((s) => s.id === selectedFlight?.surveyId),
    [state.surveys, selectedFlight]
  );

  // Filter measurements strictly belonging to selectedFlight's survey and flightNumber/flightId
  const flightMeasurements = useMemo(() => {
    if (!selectedFlight) return [];
    return state.passengerMeasurements.filter(
      (m) =>
        m.surveyId === selectedFlight.surveyId &&
        (m.flightId === selectedFlight.id ||
          m.flightNumber.trim().toUpperCase() === selectedFlight.flightNumber.trim().toUpperCase())
    );
  }, [state.passengerMeasurements, selectedFlight]);

  const flightEligibilityMap = selectedFlight
    ? eligibilityBySurvey[selectedFlight.surveyId]
    : undefined;

  // Reuse existing statistical engine (never duplicate statistics!)
  const flightAdultStats = useMemo(
    () =>
      analyzePassengerMeasurements(flightMeasurements, 95, 5, {
        eligibilityMap: flightEligibilityMap,
        population: 'all_adults',
        basis: 'survey',
      }),
    [flightMeasurements, flightEligibilityMap]
  );

  const surveyFlightsComparison = useMemo(() => {
    if (!selectedFlight) return [];
    const sameSurveyFlights = state.flights.filter(
      (f) => f.surveyId === selectedFlight.surveyId
    );
    return sameSurveyFlights.map((f) => {
      const rows = state.passengerMeasurements.filter(
        (m) =>
          m.surveyId === f.surveyId &&
          (m.flightId === f.id ||
            m.flightNumber.trim().toUpperCase() === f.flightNumber.trim().toUpperCase())
      );
      const stats = analyzePassengerMeasurements(rows, 95, 5, {
        eligibilityMap: eligibilityBySurvey[f.surveyId],
        population: 'all_adults',
        basis: 'survey',
      });
      const smartCount = rows.filter(
        (r) => r.captureSource === 'smart-station-simulated' || r.captureSource === 'smart-station-hardware'
      ).length;
      return { flight: f, stats, totalRows: rows.length, smartCount };
    });
  }, [state.flights, state.passengerMeasurements, selectedFlight, eligibilityBySurvey]);

  // Directional & seasonal summaries strictly within the selected flight's survey (no cross-survey pooling)
  const sameSurveyAllPax = useMemo(
    () =>
      selectedFlight
        ? state.passengerMeasurements.filter((m) => m.surveyId === selectedFlight.surveyId)
        : [],
    [state.passengerMeasurements, selectedFlight]
  );

  const directionalStats = useMemo(
    () =>
      compareByDirection(sameSurveyAllPax, 95, {
        eligibilityMap: flightEligibilityMap,
        population: 'all_adults',
        basis: 'survey',
      }),
    [sameSurveyAllPax, flightEligibilityMap]
  );

  const seasonalStats = useMemo(
    () =>
      compareBySeason(sameSurveyAllPax, 95, {
        eligibilityMap: flightEligibilityMap,
        population: 'all_adults',
        basis: 'survey',
      }),
    [sameSurveyAllPax, flightEligibilityMap]
  );

  const cohortRows = useMemo(
    () =>
      compareSurveyCohorts(
        state.surveys,
        state.passengerMeasurements,
        state.samplingPlans,
        state.settings.methodology,
        {
          eligibilityBySurvey,
          population: 'all_adults',
          basis: 'survey',
          selectedSurveyIds: selectedFlight ? [selectedFlight.surveyId] : undefined,
        }
      ),
    [state.surveys, state.passengerMeasurements, state.samplingPlans, state.settings.methodology, eligibilityBySurvey, selectedFlight]
  );

  const samplingSummaryForFlight = useMemo(() => {
    if (!selectedFlight) return null;
    const events = state.stationSamplingEvents.filter((e) => e.flightId === selectedFlight.id);
    if (events.length === 0) return null;
    return events.reduce(
      (acc, e) => ({
        eligibleCount: acc.eligibleCount + e.eligibleCount,
        selectedCount: acc.selectedCount + e.selectedCount,
        measuredCount: acc.measuredCount + e.measuredCount,
        declinedCount: acc.declinedCount + e.declinedCount,
        unavailableCount: acc.unavailableCount + e.unavailableCount,
        notSelectedCount: acc.notSelectedCount + e.notSelectedCount,
      }),
      {
        eligibleCount: 0,
        selectedCount: 0,
        measuredCount: 0,
        declinedCount: 0,
        unavailableCount: 0,
        notSelectedCount: 0,
      }
    );
  }, [state.stationSamplingEvents, selectedFlight]);

  const handleAddFlight = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newFlightNumber.trim() || !newSurveyId) return;
    const cleanNum = newFlightNumber.trim().toUpperCase();
    const airline = cleanNum.slice(0, 2);
    const orig = newOrigin.trim().toUpperCase();
    const dest = newDest.trim().toUpperCase();
    const id = `FLT-${cleanNum}-${Date.now().toString().slice(-4)}`;
    const flight: Flight = {
      id,
      surveyId: newSurveyId,
      airline,
      flightNumber: cleanNum,
      routeCode: newDirection === 'Outbound' ? `${orig}-${dest}` : `${dest}-${orig}`,
      originAirport: orig,
      destinationAirport: dest,
      direction: newDirection,
      date: newFlightDate,
      flightDate: newFlightDate,
      season: newSeason,
      aircraftType: newAircraft,
      actualAircraftType: newAircraft,
      aircraftRegistration: newRegistration.trim().toUpperCase(),
      seatingCapacity: newSeats,
      aircraftDataSource: 'Operator Flight Dispatch Entry (Verified)',
      aircraftDataVerifiedAt: new Date().toISOString(),
      plannedPax: Math.round(newSeats * 0.85),
    };
    addFlight(flight);
    setSelectedFlightId(id);
    setShowAddFlight(false);
  };

  // Distribution histogram max bar count
  const maxBinCount = Math.max(
    1,
    ...(flightAdultStats.histogramBins.map((b) => b.count) || [1])
  );
  // Keep computeStatisticsFromValues imported cleanly
  void computeStatisticsFromValues;

  return (
    <div className="space-y-5">
      {/* Section 3: Flight Configuration & Station Binding */}
      <div className="rounded-lg border border-[#E2E8F0] bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E8F0] pb-3.5">
          <div>
            <div className="flex items-center gap-2">
              <Sliders className="h-4 w-4 text-[#2463A6]" />
              <h3 className="font-display text-sm font-bold text-[#172B3A]">
                Flight Configuration & Station Survey Binding
              </h3>
            </div>
            <p className="mt-0.5 text-xs text-[#64748B]">
              Bind each Smart Station to a specific survey and flight. Aircraft types come strictly from verified flight records, never inferred from BCBP strings.
            </p>
          </div>
          {permissions.canManageSurveys && (
            <button
              type="button"
              onClick={() => setShowAddFlight((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-md bg-[#10243A] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#0B1726]"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Add Survey Flight</span>
            </button>
          )}
        </div>

        {showAddFlight && (
          <form
            onSubmit={handleAddFlight}
            className="mt-4 grid grid-cols-2 gap-3 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] p-4 sm:grid-cols-5"
          >
            <div>
              <label className="mb-1 block text-[11px] font-medium text-[#475569]">Survey</label>
              <select
                value={newSurveyId}
                onChange={(e) => setNewSurveyId(e.target.value)}
                className="w-full rounded border border-[#CBD5E1] bg-white px-2 py-1.5 text-xs"
              >
                {state.surveys
                  .filter((s) => s.status !== 'Archived')
                  .map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.referenceId}
                    </option>
                  ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-[#475569]">Flight No.</label>
              <input
                type="text"
                value={newFlightNumber}
                onChange={(e) => setNewFlightNumber(e.target.value)}
                className="w-full rounded border border-[#CBD5E1] bg-white px-2 py-1.5 font-mono text-xs"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-[#475569]">Origin / Dest</label>
              <div className="flex gap-1">
                <input
                  type="text"
                  maxLength={3}
                  value={newOrigin}
                  onChange={(e) => setNewOrigin(e.target.value)}
                  className="w-1/2 rounded border border-[#CBD5E1] bg-white px-2 py-1.5 font-mono text-xs uppercase"
                />
                <input
                  type="text"
                  maxLength={3}
                  value={newDest}
                  onChange={(e) => setNewDest(e.target.value)}
                  className="w-1/2 rounded border border-[#CBD5E1] bg-white px-2 py-1.5 font-mono text-xs uppercase"
                />
              </div>
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-[#475569]">Aircraft Type / Reg</label>
              <div className="flex gap-1">
                <input
                  type="text"
                  value={newAircraft}
                  onChange={(e) => setNewAircraft(e.target.value)}
                  className="w-3/5 rounded border border-[#CBD5E1] bg-white px-2 py-1.5 text-xs"
                />
                <input
                  type="text"
                  value={newRegistration}
                  onChange={(e) => setNewRegistration(e.target.value)}
                  className="w-2/5 rounded border border-[#CBD5E1] bg-white px-2 py-1.5 font-mono text-xs"
                />
              </div>
            </div>
            <div className="flex items-end gap-2">
              <select
                value={newDirection}
                onChange={(e) => setNewDirection(e.target.value as Direction)}
                className="rounded border border-[#CBD5E1] bg-white px-2 py-1.5 text-xs"
              >
                <option value="Outbound">Outbound</option>
                <option value="Inbound">Inbound</option>
              </select>
              <button
                type="submit"
                className="rounded bg-[#2463A6] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#1D518A]"
              >
                Save
              </button>
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-[#475569]">Date</label>
              <input
                type="date"
                value={newFlightDate}
                onChange={(e) => setNewFlightDate(e.target.value)}
                className="w-full rounded border border-[#CBD5E1] bg-white px-2 py-1.5 text-xs"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-[#475569]">Season</label>
              <select
                value={newSeason}
                onChange={(e) => setNewSeason(e.target.value as Season)}
                className="w-full rounded border border-[#CBD5E1] bg-white px-2 py-1.5 text-xs"
              >
                <option value="Winter">Winter</option>
                <option value="Spring">Spring</option>
                <option value="Summer">Summer</option>
                <option value="Autumn">Autumn</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-[#475569]">Seating Capacity</label>
              <input
                type="number"
                value={newSeats}
                onChange={(e) => setNewSeats(parseInt(e.target.value, 10) || 180)}
                className="w-full rounded border border-[#CBD5E1] bg-white px-2 py-1.5 font-mono text-xs"
              />
            </div>
          </form>
        )}

        {/* Station-to-Survey & Flight Binding Table */}
        <div className="mt-4 overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-[#E2E8F0] text-[11px] font-semibold uppercase tracking-wider text-[#64748B]">
                <th className="py-2 pr-3">Station</th>
                <th className="py-2 pr-3">Status</th>
                <th className="py-2 pr-3">Assigned Survey</th>
                <th className="py-2 pr-3">Bound Flight</th>
                <th className="py-2 pr-3">Sampling Rule</th>
                <th className="py-2">Mode / Ratio</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0]">
              {state.smartStations.map((st) => {
                const surveyFlights = state.flights.filter(
                  (f) => f.surveyId === st.currentSurveyId
                );
                return (
                  <tr key={st.stationId}>
                    <td className="py-2.5 pr-3 font-medium text-[#172B3A]">
                      <div>{st.stationId}</div>
                      <div className="text-[11px] text-[#64748B]">
                        {st.airport} Gate {st.boardingGate}
                      </div>
                    </td>
                    <td className="py-2.5 pr-3">
                      <StationStatusBadge status={st.operationalStatus} />
                    </td>
                    <td className="py-2.5 pr-3">
                      <select
                        value={st.currentSurveyId}
                        onChange={(e) => {
                          const nextSurveyId = e.target.value;
                          const firstFlight = state.flights.find(
                            (f) => f.surveyId === nextSurveyId
                          );
                          updateSmartStation(st.stationId, {
                            currentSurveyId: nextSurveyId,
                            currentFlightId: firstFlight?.id || '',
                          });
                        }}
                        className="rounded border border-[#CBD5E1] bg-white px-2 py-1 text-xs"
                      >
                        {state.surveys.map((sv) => (
                          <option key={sv.id} value={sv.id}>
                            {sv.referenceId}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="py-2.5 pr-3">
                      <select
                        value={st.currentFlightId}
                        onChange={(e) =>
                          updateSmartStation(st.stationId, {
                            currentFlightId: e.target.value,
                          })
                        }
                        className="rounded border border-[#CBD5E1] bg-white px-2 py-1 font-mono text-xs"
                      >
                        <option value="">Any flight in survey</option>
                        {surveyFlights.map((fl) => (
                          <option key={fl.id} value={fl.id}>
                            {fl.flightNumber} ({fl.originAirport}-{fl.destinationAirport} · {fl.actualAircraftType || fl.aircraftType})
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="py-2.5 pr-3">
                      <select
                        value={st.samplingRule.method}
                        onChange={(e) =>
                          updateSmartStation(st.stationId, {
                            samplingRule: {
                              ...st.samplingRule,
                              method: e.target.value as StationSamplingMethod,
                            },
                          })
                        }
                        className="rounded border border-[#CBD5E1] bg-white px-2 py-1 text-xs"
                      >
                        <option value="random">Random (probability)</option>
                        <option value="interval">Interval (1 in N, random start)</option>
                        <option value="stratified">Stratified (route/flight)</option>
                      </select>
                    </td>
                    <td className="py-2.5">
                      <div className="flex items-center gap-2">
                        <select
                          value={st.samplingRule.mode}
                          onChange={(e) =>
                            updateSmartStation(st.stationId, {
                              samplingRule: {
                                ...st.samplingRule,
                                mode: e.target.value as 'SAMPLE_ONLY' | 'ALL_PASSENGERS',
                              },
                            })
                          }
                          className="rounded border border-[#CBD5E1] bg-white px-2 py-1 text-xs"
                        >
                          <option value="SAMPLE_ONLY">SAMPLE_ONLY</option>
                          <option value="ALL_PASSENGERS">ALL_PASSENGERS</option>
                        </select>
                        {st.samplingRule.method === 'interval' ? (
                          <span className="font-mono text-[11px] text-[#475569]">
                            N={st.samplingRule.intervalN} (start #{st.samplingRule.randomStartOffset})
                          </span>
                        ) : (
                          <span className="font-mono text-[11px] text-[#475569]">
                            p={(st.samplingRule.probability * 100).toFixed(0)}%
                          </span>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Section 7: Flight Intelligence */}
      {selectedFlight && (
        <div className="rounded-lg border border-[#E2E8F0] bg-white p-5">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E8F0] pb-3.5">
            <div>
              <div className="flex items-center gap-2">
                <Plane className="h-4 w-4 text-[#2463A6]" />
                <h3 className="font-display text-sm font-bold text-[#172B3A]">
                  Flight Intelligence · Combined Passenger + Carry-On Mass
                </h3>
              </div>
              <p className="mt-0.5 text-xs text-[#64748B]">
                Powered by the shared statistical engine. Represents combined passenger + carry-on mass only; separate carry-on analytics or fuel/cargo adjustments are not calculated.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <label htmlFor="flight-intel-select" className="text-xs font-medium text-[#475569]">
                Inspect Flight:
              </label>
              <select
                id="flight-intel-select"
                value={selectedFlight.id}
                onChange={(e) => setSelectedFlightId(e.target.value)}
                className="rounded-md border border-[#E2E8F0] bg-white px-2.5 py-1.5 font-mono text-xs font-semibold text-[#172B3A]"
              >
                {state.flights.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.flightNumber} · {f.originAirport}-{f.destinationAirport} ({f.direction})
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Flight Summary Metadata Bar */}
          <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-6">
            <div className="rounded border border-[#E2E8F0] bg-[#F8FAFC] p-3">
              <div className="text-[11px] text-[#64748B]">Verified Aircraft</div>
              <div className="mt-0.5 font-mono text-sm font-bold text-[#172B3A]">
                {selectedFlight.actualAircraftType || selectedFlight.aircraftType}
              </div>
              <div className="text-[10px] text-[#64748B]">
                {selectedFlight.aircraftRegistration || 'Reg N/A'} · {selectedFlight.seatingCapacity || flightSurvey?.seatingCapacity} seats
              </div>
            </div>
            <div className="rounded border border-[#E2E8F0] bg-[#F8FAFC] p-3">
              <div className="text-[11px] text-[#64748B]">Survey & Route</div>
              <div className="mt-0.5 font-mono text-sm font-bold text-[#172B3A]">
                {selectedFlight.routeCode}
              </div>
              <div className="text-[10px] text-[#64748B]">
                {flightSurvey?.referenceId} · {selectedFlight.direction}
              </div>
            </div>
            <div className="rounded border border-[#E2E8F0] bg-[#F8FAFC] p-3">
              <div className="text-[11px] text-[#64748B]">Survey-Eligible Adults (n)</div>
              <div className="mt-0.5 font-mono text-sm font-bold tabular-nums text-[#172B3A]">
                {flightAdultStats.n}
              </div>
              <div className="text-[10px] text-[#64748B]">
                {flightMeasurements.length} total flight rows
              </div>
            </div>
            <div className="rounded border border-[#E2E8F0] bg-[#F8FAFC] p-3">
              <div className="text-[11px] text-[#64748B]">Combined Mean (Pax + Carry-On)</div>
              <div className="mt-0.5 font-mono text-sm font-bold tabular-nums text-[#172B3A]">
                {flightAdultStats.mean !== null ? `${flightAdultStats.mean.toFixed(2)} kg` : 'Insufficient n'}
              </div>
              <div className="text-[10px] text-[#64748B]">
                SD: {flightAdultStats.stdDev !== null ? `${flightAdultStats.stdDev.toFixed(2)} kg` : 'N/A'}
              </div>
            </div>
            <div className="rounded border border-[#E2E8F0] bg-[#F8FAFC] p-3">
              <div className="text-[11px] text-[#64748B]">95% Confidence Interval</div>
              <div className="mt-0.5 font-mono text-sm font-bold tabular-nums text-[#172B3A]">
                {flightAdultStats.confidenceInterval.lowerBound !== null &&
                flightAdultStats.confidenceInterval.upperBound !== null
                  ? `${flightAdultStats.confidenceInterval.lowerBound.toFixed(1)}–${flightAdultStats.confidenceInterval.upperBound.toFixed(1)} kg`
                  : 'Need n ≥ 2'}
              </div>
              <div className="text-[10px] text-[#64748B]">
                Assigned stations: {assignedStations.length}
              </div>
            </div>
            <div className="rounded border border-[#E2E8F0] bg-[#F8FAFC] p-3">
              <div className="text-[11px] text-[#64748B]">Sampling Progress</div>
              <div className="mt-0.5 font-mono text-sm font-bold tabular-nums text-[#172B3A]">
                {samplingSummaryForFlight
                  ? `${samplingSummaryForFlight.measuredCount}/${samplingSummaryForFlight.selectedCount} measured`
                  : 'No station log yet'}
              </div>
              <div className="text-[10px] text-[#64748B]">
                {samplingSummaryForFlight
                  ? `Declined: ${samplingSummaryForFlight.declinedCount} · Not sel: ${samplingSummaryForFlight.notSelectedCount}`
                  : 'Non-replacement logged'}
              </div>
            </div>
          </div>

          {/* Distribution + Within-Survey Flight Comparison */}
          <div className="mt-5 grid grid-cols-1 gap-5 lg:grid-cols-12">
            <div className="rounded-md border border-[#E2E8F0] p-4 lg:col-span-5">
              <div className="mb-3 flex items-center gap-2 text-xs font-semibold text-[#172B3A]">
                <BarChart3 className="h-4 w-4 text-[#2463A6]" />
                <span>Combined Mass Distribution ({selectedFlight.flightNumber})</span>
              </div>
              {flightAdultStats.histogramBins.length === 0 ? (
                <div className="py-8 text-center text-xs text-[#64748B]">
                  No survey-eligible adult measurements recorded on {selectedFlight.flightNumber} yet.
                </div>
              ) : (
                <div className="space-y-1.5">
                  {flightAdultStats.histogramBins.map((bin) => (
                    <div key={bin.label} className="flex items-center gap-2 text-[11px]">
                      <span className="w-16 shrink-0 font-mono text-[#64748B]">{bin.label}</span>
                      <div className="h-3.5 flex-1 overflow-hidden rounded bg-[#F1F5F9]">
                        <div
                          className="h-full bg-[#2463A6]"
                          style={{ width: `${(bin.count / maxBinCount) * 100}%` }}
                        />
                      </div>
                      <span className="w-8 text-right font-mono tabular-nums text-[#172B3A]">
                        {bin.count}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="rounded-md border border-[#E2E8F0] p-4 lg:col-span-7">
              <div className="mb-2 text-xs font-semibold text-[#172B3A]">
                Within-Survey Flight Comparison ({flightSurvey?.referenceId}) — No Cross-Survey Pooling
              </div>
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-[#E2E8F0] text-[11px] font-semibold uppercase tracking-wider text-[#64748B]">
                      <th className="py-1.5 pr-3">Flight</th>
                      <th className="py-1.5 pr-3">Aircraft</th>
                      <th className="py-1.5 pr-3">Direction</th>
                      <th className="py-1.5 pr-3 text-right">Eligible n</th>
                      <th className="py-1.5 pr-3 text-right">Smart Stn</th>
                      <th className="py-1.5 pr-3 text-right">Combined Mean</th>
                      <th className="py-1.5 text-right">95% CI</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E8F0]">
                    {surveyFlightsComparison.map((row) => (
                      <tr key={row.flight.id}>
                        <td className="py-2 pr-3 font-mono font-semibold text-[#172B3A]">
                          {row.flight.flightNumber}
                        </td>
                        <td className="py-2 pr-3 text-[#475569]">
                          {row.flight.actualAircraftType || row.flight.aircraftType}
                        </td>
                        <td className="py-2 pr-3 text-[#475569]">{row.flight.direction}</td>
                        <td className="py-2 pr-3 text-right font-mono tabular-nums">
                          {row.stats.n}
                        </td>
                        <td className="py-2 pr-3 text-right font-mono tabular-nums text-[#2463A6]">
                          {row.smartCount}
                        </td>
                        <td className="py-2 pr-3 text-right font-mono tabular-nums font-medium">
                          {row.stats.mean !== null ? `${row.stats.mean.toFixed(2)} kg` : '—'}
                        </td>
                        <td className="py-2 text-right font-mono tabular-nums text-[#64748B]">
                          {row.stats.confidenceInterval.lowerBound !== null &&
                          row.stats.confidenceInterval.upperBound !== null
                            ? `${row.stats.confidenceInterval.lowerBound.toFixed(1)}–${row.stats.confidenceInterval.upperBound.toFixed(1)}`
                            : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Directional & Seasonal Cohort Summary */}
              <div className="mt-4 grid grid-cols-1 gap-3 border-t border-[#E2E8F0] pt-3 sm:grid-cols-2">
                <div className="text-xs">
                  <div className="font-semibold text-[#172B3A]">Directional Comparison (Same Survey)</div>
                  <div className="mt-1 space-y-1 font-mono text-[11px] text-[#475569]">
                    <div>
                      Outbound: n={directionalStats.Outbound.n}, mean{' '}
                      {directionalStats.Outbound.mean !== null
                        ? `${directionalStats.Outbound.mean.toFixed(2)} kg`
                        : '—'}
                    </div>
                    <div>
                      Inbound: n={directionalStats.Inbound.n}, mean{' '}
                      {directionalStats.Inbound.mean !== null
                        ? `${directionalStats.Inbound.mean.toFixed(2)} kg`
                        : '—'}
                    </div>
                  </div>
                </div>
                <div className="text-xs">
                  <div className="font-semibold text-[#172B3A]">Cohort & Seasonal Summary</div>
                  <div className="mt-1 space-y-1 font-mono text-[11px] text-[#475569]">
                    {cohortRows.rows.map((cr) => (
                      <div key={cr.cohortKey}>
                        {cr.routeCode} ({cr.seasons.join('/') || '—'}): n={cr.n}, mean{' '}
                        {cr.mean !== null ? `${cr.mean.toFixed(2)} kg` : '—'}
                      </div>
                    ))}
                    {seasonalStats[selectedFlight.season]?.n > 0 && (
                      <div>
                        Season {selectedFlight.season}: n={seasonalStats[selectedFlight.season].n}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
