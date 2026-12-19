import React, { useState } from 'react';
import { AlertTriangle, CheckCircle2, Cpu, ScanLine, Scale } from 'lucide-react';
import type { SmartStation } from '../../types/domain';
import { StationStatusBadge } from './StationStatusBadge';
import { TelemetryPulseDot, type TelemetryPulseTone } from './TelemetryPulseDot';

interface PhysicalStationTwinProps {
  station: SmartStation;
  liveWeightKg: number;
  cornerLoadsKg: [number, number, number, number];
  kioskMessage: string;
  kioskSubMessage?: string;
  bagOverhang?: boolean;
  overload?: boolean;
  flightLabel?: string;
  samplingPrompt?: string;
}

export const PhysicalStationTwin: React.FC<PhysicalStationTwinProps> = ({
  station,
  liveWeightKg,
  cornerLoadsKg,
  kioskMessage,
  kioskSubMessage,
  bagOverhang = false,
  overload = false,
  flightLabel,
  samplingPrompt,
}) => {
  const [viewMode, setViewMode] = useState<'twin' | 'concept'>('twin');

  const ledRailColor =
    station.connectivityStatus === 'Offline' || station.operationalStatus === 'OFFLINE'
      ? '#64748B'
      : station.operationalStatus === 'ERROR' || bagOverhang || overload
      ? '#DC2626'
      : station.operationalStatus === 'MEASURING'
      ? '#D98B20'
      : station.operationalStatus === 'SYNCHRONISING'
      ? '#2463A6'
      : '#0EA5E9';

  const cellTotal = cornerLoadsKg.reduce((a, b) => a + b, 0) || 1;
  const isOffline =
    station.connectivityStatus === 'Offline' || station.operationalStatus === 'OFFLINE';
  const hasDeckFault = !station.sensorConnected || bagOverhang || overload;
  const consoleTone: TelemetryPulseTone = isOffline
    ? 'offline'
    : hasDeckFault || station.operationalStatus === 'ERROR'
    ? 'fault'
    : station.operationalStatus === 'MEASURING'
    ? 'measuring'
    : station.operationalStatus === 'SYNCHRONISING'
    ? 'syncing'
    : station.simulated
    ? 'simulator'
    : 'live';
  const loadCellTone: TelemetryPulseTone = !station.sensorConnected
    ? 'fault'
    : bagOverhang || overload
    ? 'fault'
    : isOffline
    ? 'offline'
    : station.operationalStatus === 'MEASURING'
    ? 'measuring'
    : liveWeightKg >= station.stabilityConfig.minLoadKg
    ? 'live'
    : 'simulator';
  const railPulseClass =
    !isOffline &&
    (hasDeckFault ||
      station.operationalStatus === 'ERROR' ||
      station.operationalStatus === 'MEASURING' ||
      station.operationalStatus === 'SYNCHRONISING')
      ? 'motion-safe:animate-pulse'
      : '';

  return (
    <div className="rounded-lg border border-[#E2E8F0] bg-white">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E8F0] px-5 py-3.5">
        <div>
          <div className="flex items-center gap-2.5">
            <h3 className="font-display text-sm font-bold text-[#172B3A]">
              Physical Station Digital Twin · {station.stationId}
            </h3>
            <StationStatusBadge status={station.operationalStatus} />
          </div>
          <p className="mt-0.5 text-xs text-[#64748B]">
            1200 mm × 1000 mm integrated deck with mechanically isolated BCBP console ·{' '}
            <span className="font-medium text-[#475569]">Provisional targets (not certified)</span>
          </p>
        </div>

        <div className="inline-flex rounded-md border border-[#E2E8F0] bg-[#F5F7FA] p-0.5 text-xs">
          <button
            type="button"
            onClick={() => setViewMode('twin')}
            className={`rounded px-2.5 py-1 font-medium transition-colors ${
              viewMode === 'twin'
                ? 'bg-white text-[#172B3A] shadow-xs'
                : 'text-[#64748B] hover:text-[#172B3A]'
            }`}
          >
            Interactive Twin
          </button>
          <button
            type="button"
            onClick={() => setViewMode('concept')}
            className={`rounded px-2.5 py-1 font-medium transition-colors ${
              viewMode === 'concept'
                ? 'bg-white text-[#172B3A] shadow-xs'
                : 'text-[#64748B] hover:text-[#172B3A]'
            }`}
          >
            Hardware Concept
          </button>
        </div>
      </div>

      {viewMode === 'concept' ? (
        <div className="p-5">
          <div className="overflow-hidden rounded-md border border-[#E2E8F0] bg-[#0B1726]">
            <img
              src="/src/assets/images/smart_station_hardware_1797262788729.jpg"
              alt="Definite Weight Smart Measurement Station airport gate concept render showing 1200mm x 1000mm non-slip weighing platform and isolated BCBP touchscreen console"
              className="max-h-[340px] w-full object-cover"
            />
          </div>
          <p className="mt-2.5 text-xs text-[#64748B]">
            Conceptual hardware layout illustrating non-slip low-profile deck (passenger + carry-on luggage),
            perimeter LED alignment rails, and mechanically isolated upright 2D BCBP scanner & kiosk display.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-5 p-5 xl:grid-cols-12">
          {/* Left: Isolated Kiosk Console & Touchscreen */}
          <div className="xl:col-span-5">
            <div className="flex h-full flex-col justify-between rounded-lg border border-[#1E293B] bg-[#0B1726] p-4 text-white">
              <div>
                <div className="flex items-center justify-between border-b border-white/10 pb-2.5">
                  <div className="flex items-center gap-2 text-xs font-semibold tracking-wide text-slate-300">
                    <ScanLine className="h-4 w-4 text-sky-400" />
                    <span>UPRIGHT KIOSK CONSOLE</span>
                  </div>
                  <div className="flex items-center gap-2 font-mono text-[11px] text-slate-300">
                    <TelemetryPulseDot tone={consoleTone} />
                    <span>{station.simulated ? 'SIMULATOR' : 'HARDWARE'}</span>
                  </div>
                </div>

                {/* Live Passenger Touchscreen */}
                <div className="mt-3 rounded-md border border-sky-400/25 bg-[#10243A] p-4">
                  <div className="flex items-center justify-between text-[11px] text-sky-300">
                    <span>DEFINITE WEIGHT GATE UNIT</span>
                    <span className="font-mono">{flightLabel || 'STANDBY'}</span>
                  </div>
                  <div className="mt-2.5 min-h-[54px] font-display text-sm font-semibold leading-snug text-white">
                    {kioskMessage}
                  </div>
                  {kioskSubMessage && (
                    <div className="mt-1.5 text-xs text-slate-300">{kioskSubMessage}</div>
                  )}
                  {samplingPrompt && (
                    <div className="mt-2.5 rounded border border-white/10 bg-[#0B1726]/80 px-2.5 py-1.5 text-[11px] text-sky-200">
                      {samplingPrompt}
                    </div>
                  )}
                  <div className="mt-3 flex items-end justify-between border-t border-white/10 pt-2.5">
                    <div>
                      <div className="text-[10px] uppercase tracking-wider text-slate-400">
                        Combined Mass (Pax + Carry-On)
                      </div>
                      <div className="font-mono text-2xl font-bold tabular-nums text-white">
                        {liveWeightKg.toFixed(1)} <span className="text-sm font-normal text-slate-300">kg</span>
                      </div>
                    </div>
                    <div className="text-right font-mono text-[11px] text-slate-400">
                      <div>Zero: {station.zeroOffsetKg >= 0 ? '+' : ''}{station.zeroOffsetKg.toFixed(2)} kg</div>
                      <div>Cap: {station.stabilityConfig.overloadKg} kg (prov.)</div>
                    </div>
                  </div>
                </div>
              </div>

              {/* Optical 2D BCBP Imager Window */}
              <div className="mt-3 flex items-center justify-between rounded border border-white/10 bg-[#0F2034] px-3 py-2 text-xs">
                <div className="flex items-center gap-2">
                  <TelemetryPulseDot
                    tone={station.scannerConnected ? (isOffline ? 'offline' : 'live') : 'fault'}
                  />
                  <span className="text-slate-200">2D BCBP Optical Imager</span>
                </div>
                <span className="font-mono text-[11px] text-slate-400">
                  {station.scannerConnected ? 'READY · PII STRIP' : 'FAULT'}
                </span>
              </div>
            </div>
          </div>

          {/* Right: 1200mm x 1000mm 4-Point Load-Cell Platform */}
          <div className="xl:col-span-7">
            <div className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-4">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-[#172B3A]">
                  <Scale className="h-4 w-4 text-[#2463A6]" />
                  <span>Weighing Deck Top-Down Schematic (1200 mm × 1000 mm)</span>
                </div>
                <span className="font-mono text-[11px] text-[#64748B]">
                  Mechanically isolated from kiosk
                </span>
              </div>

              {/* Deck Box with LED border */}
              <div
                className="relative rounded-lg border-4 bg-[#1E293B] p-4 text-white transition-colors"
                style={{
                  borderColor: ledRailColor,
                  boxShadow: isOffline ? 'none' : `0 0 0 1px ${ledRailColor}40, 0 0 18px ${ledRailColor}30`,
                }}
              >
                <div
                  aria-hidden="true"
                  className={`pointer-events-none absolute -top-1 left-4 right-4 h-1 rounded-full ${railPulseClass}`}
                  style={{ backgroundColor: ledRailColor }}
                />
                <div className="grid grid-cols-2 gap-3">
                  {[
                    { label: 'LC1 · Front-Left', val: cornerLoadsKg[0] },
                    { label: 'LC2 · Front-Right', val: cornerLoadsKg[1] },
                    { label: 'LC3 · Rear-Left', val: cornerLoadsKg[2] },
                    { label: 'LC4 · Rear-Right', val: cornerLoadsKg[3] },
                  ].map((cell) => {
                    const share = liveWeightKg > 0 ? Math.round((cell.val / cellTotal) * 100) : 0;
                    return (
                      <div
                        key={cell.label}
                        className="rounded border border-white/10 bg-[#0F172A]/90 px-3 py-2.5"
                      >
                        <div className="flex items-center justify-between text-[10px] uppercase tracking-wider text-slate-400">
                          <span>{cell.label}</span>
                          <TelemetryPulseDot tone={loadCellTone} />
                        </div>
                        <div className="mt-1 flex items-baseline justify-between font-mono">
                          <span className="text-sm font-semibold tabular-nums text-white">
                            {cell.val.toFixed(1)} kg
                          </span>
                          <span className="text-[11px] tabular-nums text-sky-300">{share}%</span>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Footprints + Carry-On zone indicator */}
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded border border-dashed border-sky-400/40 bg-sky-950/30 px-3 py-2 text-xs">
                  <div className="flex items-center gap-2">
                    {bagOverhang || overload || !station.sensorConnected ? (
                      <AlertTriangle className="h-4 w-4 text-rose-400" />
                    ) : (
                      <CheckCircle2 className="h-4 w-4 text-sky-300" />
                    )}
                    <span>
                      {!station.sensorConnected
                        ? 'Load-cell bridge disconnected'
                        : overload
                        ? `OVERLOAD: Exceeds ${station.stabilityConfig.overloadKg} kg limit`
                        : bagOverhang
                        ? 'PERIMETER OVERHANG: Carry-on wheel/edge off deck'
                        : liveWeightKg >= station.stabilityConfig.minLoadKg
                        ? 'Deck occupied · Passenger + carry-on inside boundary'
                        : 'Deck empty · Standby anti-slip surface ready'}
                    </span>
                  </div>
                  <span className="font-mono text-[11px] text-slate-300">
                    0.1 kg res · ±0.2 kg (prov.)
                  </span>
                </div>
              </div>

              {/* Provisional Technical Spec Bar */}
              <div className="mt-3 grid grid-cols-2 gap-2 text-[11px] sm:grid-cols-4">
                <div className="rounded border border-[#E2E8F0] bg-white px-2.5 py-1.5">
                  <div className="text-[#64748B]">Deck Size</div>
                  <div className="font-mono font-semibold text-[#172B3A]">1200 × 1000 mm</div>
                </div>
                <div className="rounded border border-[#E2E8F0] bg-white px-2.5 py-1.5">
                  <div className="text-[#64748B]">Capacity (Prov.)</div>
                  <div className="font-mono font-semibold text-[#172B3A]">
                    {station.stabilityConfig.overloadKg} kg max
                  </div>
                </div>
                <div className="rounded border border-[#E2E8F0] bg-white px-2.5 py-1.5">
                  <div className="text-[#64748B]">Stability Window</div>
                  <div className="font-mono font-semibold text-[#172B3A]">
                    {(station.stabilityConfig.windowMs / 1000).toFixed(1)} s @{' '}
                    {station.stabilityConfig.samplingRateHz} Hz
                  </div>
                </div>
                <div className="rounded border border-[#E2E8F0] bg-white px-2.5 py-1.5">
                  <div className="text-[#64748B]">Edge Controller</div>
                  <div className="flex items-center gap-1 font-mono font-semibold text-[#172B3A]">
                    <Cpu className="h-3 w-3 text-[#2463A6]" />
                    <span>{station.hardwareVersion}</span>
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
